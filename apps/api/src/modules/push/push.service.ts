import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';

import { devices, pushCampaigns, pushDeliveries, pushTokens } from '../../platform/db/schema/index.js';
import type { Transaction } from '../../platform/db/client.js';
import type { AppServices } from '../../platform/http/context.js';
import { AppError, ErrorCode, badRequest, conflict, notFound } from '../../platform/http/errors.js';
import { enqueueJob } from '../../platform/jobs/runner.js';
import { ENTITLED_STATES } from '../billing/billing.service.js';
import { ACTIVITY_SQL, sqlList } from '../admin/admin-series.js';
import { AdminAction, recordAdminAudit, type AdminActor } from '../admin/admin-audit.service.js';
import { offsetOf, type Paginated, type PaginationQuery } from '../admin/admin.schemas.js';
import { PUSH_SEND_CAMPAIGN_JOB } from './push.jobs.js';
import { dispatchPush } from './push-dispatch.js';
import { isAllowedPushEndpoint } from './web-push-client.js';
import type { Audience, CampaignBody } from './push.schemas.js';

export interface TokenRegistration {
  token: string;
  installId: string;
  platform: 'android' | 'ios' | 'web';
  /** Web Push: chaves da inscrição do navegador (`token` é o endpoint). */
  keys?: { p256dh: string; auth: string } | undefined;
  appVersionCode?: number;
  locale?: string;
  notificationsEnabled?: boolean;
  userId: string | null;
  deviceId: string | null;
}

/**
 * Tem assinatura em vigor — escrito duas vezes porque um lado parte do
 * aparelho (`push_tokens.user_id`) e o outro do próprio usuário.
 */
const entitledByToken = (): SQL => sql`EXISTS (
  SELECT 1 FROM workspace_members wm
  JOIN subscriptions s ON s.workspace_id = wm.workspace_id
  WHERE wm.user_id = t.user_id AND wm.status = 'active' AND s.state IN ${sqlList(ENTITLED_STATES)}
)`;

const entitledByUser = (): SQL => sql`EXISTS (
  SELECT 1 FROM workspace_members wm
  JOIN subscriptions s ON s.workspace_id = wm.workspace_id
  WHERE wm.user_id = u.id AND wm.status = 'active' AND s.state IN ${sqlList(ENTITLED_STATES)}
)`;

/** Descrição legível do público, gravada na campanha para o histórico. */
export function describeAudience(audience: Audience, activeWithinDays: number): string {
  const base = (() => {
    switch (audience.type) {
      case 'all':
        return 'Todos os aparelhos';
      case 'signed_in':
        return 'Aparelhos com conta';
      case 'anonymous':
        return 'Aparelhos sem conta';
      case 'subscription':
        return audience.entitled ? 'Usuários com assinatura ativa' : 'Usuários sem assinatura ativa';
      case 'signed_in_free':
        return 'Aparelhos com conta e sem assinatura';
      case 'inactive':
        return `Usuários sem atividade há ${audience.days} dias`;
      case 'app_version':
        return `Aparelhos com app até a versão ${audience.maxVersionCode}`;
      case 'users':
        return audience.emails.length === 1 ? `Usuário ${audience.emails[0]}` : `${audience.emails.length} usuários específicos`;
      case 'workspace':
        return 'Membros de uma empresa';
    }
  })();
  return `${base} · vistos nos últimos ${activeWithinDays} dias`;
}

/**
 * Push notifications: registro de tokens, campanhas e o funil de entrega.
 *
 * O envio roda num job (uma campanha pode ter milhares de tokens); o painel
 * só marca a campanha como `queued`. O job resolve o público na hora,
 * grava uma linha por token em `push_deliveries` e envia com concorrência
 * limitada. Tokens que o FCM diz não existirem mais são revogados.
 */
export class PushService {
  constructor(private readonly services: AppServices) {}

  private get db() {
    return this.services.db;
  }

  // -------------------------------------------------------------------------
  // App: tokens e eventos
  // -------------------------------------------------------------------------

  async registerToken(input: TokenRegistration): Promise<void> {
    if (input.platform === 'web' && (!input.keys || !isAllowedPushEndpoint(input.token))) {
      throw badRequest(ErrorCode.VALIDATION_FAILED, 'Inscrição de push do navegador inválida.');
    }
    const webPushKeys = input.platform === 'web' ? (input.keys ?? null) : null;
    await this.db.transaction(async (tx) => {
      // Um aparelho tem um token válido por vez: os anteriores da mesma
      // instalação saem de circulação para a campanha não chegar em dobro.
      await tx
        .update(pushTokens)
        .set({ revokedAt: new Date(), revokeReason: 'replaced' })
        .where(and(eq(pushTokens.installId, input.installId), sql`${pushTokens.token} <> ${input.token}`, isNull(pushTokens.revokedAt)));

      await tx
        .insert(pushTokens)
        .values({
          token: input.token,
          installId: input.installId,
          userId: input.userId,
          deviceId: input.deviceId,
          platform: input.platform,
          appVersionCode: input.appVersionCode ?? null,
          locale: input.locale ?? null,
          notificationsEnabled: input.notificationsEnabled ?? null,
          webPushKeys,
          lastSeenAt: new Date(),
        })
        .onConflictDoUpdate({
          target: pushTokens.token,
          set: {
            installId: input.installId,
            // Sem sessão, mantém o dono anterior: o token continua sendo do
            // mesmo aparelho, que provavelmente só está deslogado.
            userId: input.userId ?? sql`${pushTokens.userId}`,
            deviceId: input.deviceId ?? sql`${pushTokens.deviceId}`,
            platform: input.platform,
            appVersionCode: input.appVersionCode ?? null,
            locale: input.locale ?? null,
            notificationsEnabled: input.notificationsEnabled ?? null,
            webPushKeys,
            lastSeenAt: new Date(),
            revokedAt: null,
            revokeReason: null,
          },
        });

      // O registro do aparelho (`devices`) só era atualizado no login, e a
      // sessão do app hoje dura semanas: o painel e os chamados mostravam a
      // versão da época do login (ex.: "app 47" em quem já usava a 52). O app
      // registra o token a cada abertura, então a versão real chega por aqui.
      if (input.deviceId && input.appVersionCode && input.platform !== 'web') {
        await tx
          .update(devices)
          .set({
            appVersionCode: input.appVersionCode,
            // No Android o versionName é o próprio número da versão.
            appVersionName: String(input.appVersionCode),
            lastSeenAt: new Date(),
          })
          .where(eq(devices.id, input.deviceId));
      }
    });
  }

  /** A pessoa desligou os avisos neste navegador/aparelho. Só o dono da instalação revoga. */
  async revokeToken(token: string, installId: string): Promise<void> {
    await this.db
      .update(pushTokens)
      .set({ revokedAt: new Date(), revokeReason: 'user' })
      .where(and(eq(pushTokens.token, token), eq(pushTokens.installId, installId), isNull(pushTokens.revokedAt)));
  }

  async recordEvent(input: { campaignId: string; installId: string; event: 'delivered' | 'opened' }): Promise<boolean> {
    const now = new Date();
    const result = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ token: pushDeliveries.token, status: pushDeliveries.status })
        .from(pushDeliveries)
        .where(and(eq(pushDeliveries.campaignId, input.campaignId), eq(pushDeliveries.installId, input.installId)))
        .limit(5);
      const row = rows.find((item) => item.status !== 'failed');
      if (!row) return false;

      if (input.event === 'delivered') {
        if (row.status === 'delivered' || row.status === 'opened') return false;
        await tx
          .update(pushDeliveries)
          .set({ status: 'delivered', deliveredAt: now })
          .where(and(eq(pushDeliveries.campaignId, input.campaignId), eq(pushDeliveries.token, row.token)));
        await tx
          .update(pushCampaigns)
          .set({ delivered: sql`${pushCampaigns.delivered} + 1` })
          .where(eq(pushCampaigns.id, input.campaignId));
        return true;
      }

      if (row.status === 'opened') return false;
      const wasDelivered = row.status === 'delivered';
      await tx
        .update(pushDeliveries)
        .set({ status: 'opened', openedAt: now, deliveredAt: sql`coalesce(${pushDeliveries.deliveredAt}, ${now})` })
        .where(and(eq(pushDeliveries.campaignId, input.campaignId), eq(pushDeliveries.token, row.token)));
      await tx
        .update(pushCampaigns)
        .set({
          opened: sql`${pushCampaigns.opened} + 1`,
          // Abrir implica ter recebido, mesmo que o "entregue" tenha se perdido.
          delivered: wasDelivered ? sql`${pushCampaigns.delivered}` : sql`${pushCampaigns.delivered} + 1`,
        })
        .where(eq(pushCampaigns.id, input.campaignId));
      return true;
    });
    return result;
  }

  // -------------------------------------------------------------------------
  // Público
  // -------------------------------------------------------------------------

  private audienceWhere(audience: Audience, activeWithinDays: number): SQL {
    const conditions: SQL[] = [
      sql`t.revoked_at IS NULL`,
      sql`t.last_seen_at > now() - ${`${activeWithinDays} days`}::interval`,
      sql`coalesce(t.notifications_enabled, true)`,
    ];
    switch (audience.type) {
      case 'all':
        break;
      case 'signed_in':
        conditions.push(sql`t.user_id IS NOT NULL`);
        break;
      case 'anonymous':
        conditions.push(sql`t.user_id IS NULL`);
        break;
      case 'subscription': {
        const entitled = entitledByToken();
        conditions.push(audience.entitled ? sql`t.user_id IS NOT NULL AND ${entitled}` : sql`(t.user_id IS NULL OR NOT ${entitled})`);
        break;
      }
      case 'signed_in_free':
        conditions.push(sql`t.user_id IS NOT NULL AND NOT ${entitledByToken()}`);
        break;
      case 'inactive':
        conditions.push(sql`t.user_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM (${ACTIVITY_SQL}) a
          WHERE a.user_id = t.user_id AND a.at > now() - ${`${audience.days} days`}::interval
        )`);
        break;
      case 'app_version':
        conditions.push(sql`t.app_version_code IS NOT NULL AND t.app_version_code <= ${audience.maxVersionCode}`);
        break;
      case 'users':
        // Lista parametrizada (sqlList): o driver não serializa arrays JS
        // como array do Postgres dentro de um template.
        conditions.push(sql`t.user_id IN (
          SELECT id FROM users WHERE deleted_at IS NULL
            AND lower(email) IN ${sqlList(audience.emails.map((email) => email.toLowerCase()))}
        )`);
        break;
      case 'workspace':
        conditions.push(sql`t.user_id IN (
          SELECT user_id FROM workspace_members WHERE workspace_id = ${audience.workspaceId} AND status = 'active'
        )`);
        break;
    }
    return sql.join(conditions, sql` AND `);
  }

  async previewAudience(audience: Audience, activeWithinDays: number) {
    const where = this.audienceWhere(audience, activeWithinDays);
    const rows = await this.db.execute<{ total: number; signed_in: number; installs: number; users: number }>(sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE t.user_id IS NOT NULL)::int AS signed_in,
             count(DISTINCT t.install_id)::int AS installs,
             count(DISTINCT t.user_id)::int AS users
      FROM push_tokens t WHERE ${where}
    `);
    const versions = await this.db.execute<{ version: string; count: number }>(sql`
      SELECT coalesce(t.app_version_code::text, '?') AS version, count(*)::int AS count
      FROM push_tokens t WHERE ${where} GROUP BY 1 ORDER BY count DESC LIMIT 6
    `);
    // Caixa de notificações: as mesmas contas que `deliverToInbox` alcança —
    // quem recebe o push e quem o público atinge por conta (é como a campanha
    // chega a quem usa só a web). Estimativa para o painel, não o envio.
    const byAccount = this.audienceUsers(audience);
    const inbox = await this.db.execute<{ total: number }>(sql`
      SELECT count(*)::int AS total FROM (
        SELECT DISTINCT t.user_id AS id FROM push_tokens t WHERE ${where} AND t.user_id IS NOT NULL
        ${byAccount ? sql`UNION ${byAccount}` : sql``}
      ) r
    `);
    const row = rows.rows[0];
    return {
      total: row?.total ?? 0,
      signedIn: row?.signed_in ?? 0,
      installs: row?.installs ?? 0,
      users: row?.users ?? 0,
      inboxUsers: inbox.rows[0]?.total ?? 0,
      versions: versions.rows,
      label: describeAudience(audience, activeWithinDays),
    };
  }

  // -------------------------------------------------------------------------
  // Campanhas
  // -------------------------------------------------------------------------

  async stats() {
    const rows = await this.db.execute<Record<string, string>>(sql`
      SELECT
        (SELECT count(*) FROM push_tokens WHERE revoked_at IS NULL AND last_seen_at > now() - interval '90 days') AS reachable,
        (SELECT count(*) FROM push_tokens WHERE revoked_at IS NULL AND last_seen_at > now() - interval '90 days' AND user_id IS NOT NULL) AS reachable_signed_in,
        (SELECT count(*) FROM push_tokens WHERE revoked_at IS NULL AND last_seen_at > now() - interval '90 days' AND notifications_enabled = false) AS reachable_muted,
        (SELECT count(*) FROM push_tokens WHERE created_at > now() - interval '7 days') AS new_7d,
        (SELECT count(*) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS campaigns_sent,
        (SELECT coalesce(sum(targeted), 0) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS targeted,
        (SELECT coalesce(sum(accepted), 0) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS accepted,
        (SELECT coalesce(sum(delivered), 0) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS delivered,
        (SELECT coalesce(sum(opened), 0) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS opened,
        (SELECT coalesce(sum(inbox_count), 0) FROM push_campaigns WHERE status = 'sent' AND NOT is_test) AS inbox,
        (SELECT count(*) FROM push_campaigns WHERE status IN ('queued','sending')) AS in_progress
    `);
    const r = rows.rows[0] ?? {};
    const n = (key: string) => Number(r[key] ?? 0);
    return {
      reachable: n('reachable'),
      reachableSignedIn: n('reachable_signed_in'),
      reachableMuted: n('reachable_muted'),
      new7d: n('new_7d'),
      campaignsSent: n('campaigns_sent'),
      targeted: n('targeted'),
      accepted: n('accepted'),
      delivered: n('delivered'),
      opened: n('opened'),
      inbox: n('inbox'),
      inProgress: n('in_progress'),
      fcmConfigured: this.services.fcm.configured,
      projectId: this.services.fcm.projectId,
    };
  }

  async listCampaigns(query: PaginationQuery & { status?: string; includeTests?: boolean }): Promise<Paginated<Record<string, unknown>>> {
    const conditions = [sql`true`];
    if (query.status) conditions.push(sql`c.status = ${query.status}`);
    if (!query.includeTests) conditions.push(sql`NOT c.is_test`);
    const where = sql.join(conditions, sql` AND `);
    const [rows, total] = await Promise.all([
      this.db.execute<Record<string, unknown>>(sql`
        SELECT c.* FROM push_campaigns c WHERE ${where}
        ORDER BY c.created_at DESC LIMIT ${query.pageSize} OFFSET ${offsetOf(query)}
      `),
      this.db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM push_campaigns c WHERE ${where}`),
    ]);
    return {
      items: rows.rows.map((row) => this.toView(row)),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  async getCampaign(id: string) {
    const rows = await this.db.execute<Record<string, unknown>>(sql`SELECT * FROM push_campaigns WHERE id = ${id}`);
    const row = rows.rows[0];
    if (!row) throw notFound('Campanha não encontrada.');
    const failures = await this.db.execute<{ error: string; count: number }>(sql`
      SELECT coalesce(error, 'desconhecido') AS error, count(*)::int AS count
      FROM push_deliveries WHERE campaign_id = ${id} AND status = 'failed'
      GROUP BY 1 ORDER BY count DESC LIMIT 8
    `);
    const timeline = await this.db.execute<{ hour: string; delivered: number; opened: number }>(sql`
      SELECT to_char(date_trunc('hour', coalesce(opened_at, delivered_at) AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD HH24:00') AS hour,
             count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
             count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened
      FROM push_deliveries WHERE campaign_id = ${id} AND (delivered_at IS NOT NULL OR opened_at IS NOT NULL)
      GROUP BY 1 ORDER BY 1 LIMIT 96
    `);
    return { ...this.toView(row), failures: failures.rows, timeline: timeline.rows };
  }

  async listDeliveries(campaignId: string, query: PaginationQuery & { status?: string }) {
    const conditions = [sql`d.campaign_id = ${campaignId}`];
    if (query.status) conditions.push(sql`d.status = ${query.status}`);
    const where = sql.join(conditions, sql` AND `);
    const [rows, total] = await Promise.all([
      this.db.execute<Record<string, unknown>>(sql`
        SELECT d.install_id, d.user_id, u.email, d.status, d.error, d.accepted_at, d.delivered_at, d.opened_at,
               t.platform, t.app_version_code
        FROM push_deliveries d
        LEFT JOIN users u ON u.id = d.user_id
        LEFT JOIN push_tokens t ON t.token = d.token
        WHERE ${where}
        ORDER BY coalesce(d.opened_at, d.delivered_at, d.accepted_at) DESC NULLS LAST
        LIMIT ${query.pageSize} OFFSET ${offsetOf(query)}
      `),
      this.db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM push_deliveries d WHERE ${where}`),
    ]);
    return {
      items: rows.rows.map((row) => ({
        installId: row['install_id'],
        userId: row['user_id'],
        email: row['email'],
        status: row['status'],
        error: row['error'],
        platform: row['platform'],
        appVersionCode: row['app_version_code'],
        acceptedAt: row['accepted_at'] ? new Date(row['accepted_at'] as string).toISOString() : null,
        deliveredAt: row['delivered_at'] ? new Date(row['delivered_at'] as string).toISOString() : null,
        openedAt: row['opened_at'] ? new Date(row['opened_at'] as string).toISOString() : null,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  async createCampaign(actor: AdminActor, body: CampaignBody, options: { isTest?: boolean } = {}) {
    const preview = await this.previewAudience(body.audience, body.activeWithinDays);
    return this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(pushCampaigns)
        .values({
          title: body.title,
          body: body.body,
          action: body.action,
          audience: { ...body.audience, activeWithinDays: body.activeWithinDays },
          audienceLabel: preview.label,
          status: 'draft',
          isTest: options.isTest ?? false,
          targeted: preview.total,
          createdBy: actor.adminId,
          createdByEmail: actor.email,
        })
        .returning();
      const campaign = inserted[0];
      if (!campaign) throw new Error('Falha ao criar campanha');
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.PUSH_CAMPAIGN_CREATED,
        targetType: 'push_campaign',
        targetId: campaign.id,
        metadata: { title: campaign.title, audience: campaign.audienceLabel, estimated: preview.total, isTest: campaign.isTest },
      });
      return this.toView(campaign as unknown as Record<string, unknown>);
    });
  }

  async updateCampaign(actor: AdminActor, id: string, body: CampaignBody) {
    const preview = await this.previewAudience(body.audience, body.activeWithinDays);
    return this.db.transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      if (campaign.status !== 'draft') throw conflict(ErrorCode.CONFLICT, 'Só rascunhos podem ser editados.');
      const updated = await tx
        .update(pushCampaigns)
        .set({
          title: body.title,
          body: body.body,
          action: body.action,
          audience: { ...body.audience, activeWithinDays: body.activeWithinDays },
          audienceLabel: preview.label,
          targeted: preview.total,
        })
        .where(eq(pushCampaigns.id, id))
        .returning();
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.PUSH_CAMPAIGN_UPDATED,
        targetType: 'push_campaign',
        targetId: id,
        metadata: { title: body.title, audience: preview.label, estimated: preview.total },
      });
      return this.toView(updated[0] as unknown as Record<string, unknown>);
    });
  }

  /** Coloca a campanha na fila; o job faz o envio. */
  /**
   * Põe a campanha na fila — agora ou na hora marcada.
   *
   * Agendar não precisa de job novo nem de varredura: a própria fila só pega
   * tarefas cujo `run_at` já chegou, então marcar um horário é enfileirar com
   * `runAt`. O estado `scheduled` existe para o painel mostrar o que está
   * marcado e para o cancelamento alcançar a campanha antes da hora.
   *
   * O público **não** é congelado aqui: ele é resolvido no envio, como no
   * disparo imediato. Uma campanha marcada para amanhã alcança quem entrar
   * no critério até lá — é o que se espera de "quem ainda não assina".
   */
  async send(actor: AdminActor, id: string, scheduledAt?: Date): Promise<void> {
    // Sem Firebase a campanha ainda chega aos web apps (Web Push) e à caixa de notificações.
    await this.db.transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      if (campaign.status !== 'draft') throw conflict(ErrorCode.CONFLICT, 'Esta campanha já foi enviada ou está na fila.');
      const marcada = scheduledAt && scheduledAt.getTime() > Date.now();
      await tx
        .update(pushCampaigns)
        .set({ status: marcada ? 'scheduled' : 'queued', scheduledAt: marcada ? scheduledAt : null })
        .where(eq(pushCampaigns.id, id));
      await enqueueJob(tx, {
        kind: PUSH_SEND_CAMPAIGN_JOB,
        payload: { campaignId: id },
        uniqueKey: `${PUSH_SEND_CAMPAIGN_JOB}:${id}`,
        maxAttempts: 3,
        ...(marcada ? { runAt: scheduledAt } : {}),
      });
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.PUSH_CAMPAIGN_SENT,
        targetType: 'push_campaign',
        targetId: id,
        metadata: {
          title: campaign.title,
          audience: campaign.audienceLabel,
          estimated: campaign.targeted,
          ...(marcada ? { scheduledAt: scheduledAt.toISOString() } : {}),
        },
      });
    });
  }

  /** Envio de teste: cria a campanha marcada como teste e envia na hora. */
  async sendTest(actor: AdminActor, body: CampaignBody, email: string) {
    const test: CampaignBody = { ...body, audience: { type: 'users', emails: [email] }, activeWithinDays: 365 };
    const created = await this.createCampaign(actor, test, { isTest: true });
    if ((created['targeted'] as number) === 0) {
      await this.db.delete(pushCampaigns).where(eq(pushCampaigns.id, created['id'] as string));
      throw badRequest(ErrorCode.VALIDATION_FAILED, 'Nenhum aparelho registrado para este e-mail. Abra o app com essa conta antes.');
    }
    await this.db.update(pushCampaigns).set({ status: 'queued' }).where(eq(pushCampaigns.id, created['id'] as string));
    const result = await this.deliver(created['id'] as string);
    await recordAdminAudit(this.db, {
      actor,
      action: AdminAction.PUSH_TEST_SENT,
      targetType: 'push_campaign',
      targetId: created['id'] as string,
      metadata: { email, ...result },
    });
    return { campaignId: created['id'], ...result };
  }

  async cancel(actor: AdminActor, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      if (!['queued', 'sending', 'scheduled'].includes(campaign.status)) {
        throw conflict(ErrorCode.CONFLICT, 'Só campanhas agendadas, na fila ou em envio podem ser canceladas.');
      }
      // Limpa o horário: cancelada não fica mostrando "sai amanhã às 10h".
      await tx.update(pushCampaigns).set({ status: 'cancelled', completedAt: new Date(), scheduledAt: null }).where(eq(pushCampaigns.id, id));
      await recordAdminAudit(tx, { actor, action: AdminAction.PUSH_CAMPAIGN_CANCELLED, targetType: 'push_campaign', targetId: id, metadata: { title: campaign.title } });
    });
  }

  async deleteCampaign(actor: AdminActor, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      if (campaign.status !== 'draft' && !campaign.isTest) {
        throw conflict(ErrorCode.CONFLICT, 'Campanhas enviadas ficam no histórico e não podem ser apagadas.');
      }
      await tx.delete(pushCampaigns).where(eq(pushCampaigns.id, id));
      await recordAdminAudit(tx, { actor, action: AdminAction.PUSH_CAMPAIGN_DELETED, targetType: 'push_campaign', targetId: id, metadata: { title: campaign.title } });
    });
  }

  // -------------------------------------------------------------------------
  // Envio (executado pelo job)
  // -------------------------------------------------------------------------

  async deliver(campaignId: string): Promise<{ targeted: number; accepted: number; failed: number }> {
    const rows = await this.db.select().from(pushCampaigns).where(eq(pushCampaigns.id, campaignId)).limit(1);
    const campaign = rows[0];
    if (!campaign) throw notFound('Campanha não encontrada.');
    if (campaign.status === 'cancelled') return { targeted: 0, accepted: 0, failed: 0 };
    // `scheduled` chega aqui quando a fila libera a tarefa na hora marcada.
    if (campaign.status !== 'queued' && campaign.status !== 'sending' && campaign.status !== 'scheduled') {
      throw conflict(ErrorCode.CONFLICT, `Campanha em estado ${campaign.status}; nada a enviar.`);
    }

    const spec = campaign.audience as Audience & { activeWithinDays?: number };
    const { activeWithinDays = 90, ...audience } = spec;
    const where = this.audienceWhere(audience as Audience, activeWithinDays);

    // Resolve o público e cria as linhas de entrega antes do primeiro envio:
    // se o processo cair no meio, a retomada sabe o que já foi aceito.
    await this.db.execute(sql`
      INSERT INTO push_deliveries (campaign_id, token, install_id, user_id, status)
      SELECT ${campaignId}, t.token, t.install_id, t.user_id, 'pending'
      FROM push_tokens t WHERE ${where}
      ON CONFLICT DO NOTHING
    `);
    const targetedRow = await this.db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM push_deliveries WHERE campaign_id = ${campaignId}`);
    const targeted = targetedRow.rows[0]?.total ?? 0;
    await this.db
      .update(pushCampaigns)
      .set({ status: 'sending', targeted, startedAt: campaign.startedAt ?? new Date() })
      .where(eq(pushCampaigns.id, campaignId));

    const action = campaign.action as { screen?: string | null; url?: string | null };
    const data: Record<string, string> = { type: 'campaign', campaignId };
    if (action.screen) data['screen'] = action.screen;
    if (action.url) data['url'] = action.url;
    const message = { title: campaign.title, body: campaign.body, data };
    const concurrency = this.services.env.PUSH_SEND_CONCURRENCY;
    let accepted = 0;
    let failed = 0;

    for (;;) {
      const status = await this.db.select({ status: pushCampaigns.status }).from(pushCampaigns).where(eq(pushCampaigns.id, campaignId)).limit(1);
      if (status[0]?.status === 'cancelled') break;

      const batch = await this.db
        .select({ token: pushDeliveries.token, platform: pushTokens.platform, webPushKeys: pushTokens.webPushKeys })
        .from(pushDeliveries)
        .leftJoin(pushTokens, eq(pushTokens.token, pushDeliveries.token))
        .where(and(eq(pushDeliveries.campaignId, campaignId), eq(pushDeliveries.status, 'pending')))
        .limit(concurrency * 4);
      if (batch.length === 0) break;

      for (let i = 0; i < batch.length; i += concurrency) {
        const slice = batch.slice(i, i + concurrency);
        const results = await Promise.all(
          // Web Push para navegadores, FCM para o app. 401/403 do Firebase
          // (credencial errada) sobe e interrompe: não faz sentido continuar.
          slice.map(async ({ token, platform, webPushKeys }) => ({
            token,
            result: await dispatchPush(this.services, { token, platform: platform ?? 'android', webPushKeys: webPushKeys ?? null }, message),
          })),
        );
        for (const { token, result } of results) {
          if (result.ok) {
            accepted += 1;
            await this.db
              .update(pushDeliveries)
              .set({ status: 'accepted', acceptedAt: new Date() })
              .where(and(eq(pushDeliveries.campaignId, campaignId), eq(pushDeliveries.token, token)));
          } else {
            failed += 1;
            await this.db
              .update(pushDeliveries)
              .set({ status: 'failed', error: result.reason })
              .where(and(eq(pushDeliveries.campaignId, campaignId), eq(pushDeliveries.token, token)));
          }
        }
        await this.db
          .update(pushCampaigns)
          .set({ accepted: sql`${pushCampaigns.accepted} + ${slice.filter((_, index) => results[index]?.result.ok).length}`, failed: sql`${pushCampaigns.failed} + ${slice.filter((_, index) => !results[index]?.result.ok).length}` })
          .where(eq(pushCampaigns.id, campaignId));
      }
    }

    const final = await this.db.select({ status: pushCampaigns.status }).from(pushCampaigns).where(eq(pushCampaigns.id, campaignId)).limit(1);
    if (final[0]?.status !== 'cancelled') {
      const inboxCount = await this.deliverToInbox(campaignId, audience as Audience, {
        title: campaign.title,
        body: campaign.body,
        screen: action.screen ?? null,
        url: action.url ?? null,
      });
      await this.db
        .update(pushCampaigns)
        .set({ status: 'sent', completedAt: new Date(), inboxCount })
        .where(eq(pushCampaigns.id, campaignId));
    }
    return { targeted, accepted, failed };
  }

  /**
   * Usuários que o público alcança independentemente de aparelho — é por
   * aqui que a campanha chega a quem usa só a web. Públicos definidos pelo
   * aparelho (sem conta, versão do app) não têm usuário para resolver.
   */
  private audienceUsers(audience: Audience): SQL | null {
    const active = sql`u.deleted_at IS NULL AND u.status = 'active'`;
    switch (audience.type) {
      case 'all':
      case 'signed_in':
        return sql`SELECT u.id FROM users u WHERE ${active}`;
      case 'subscription': {
        const entitled = entitledByUser();
        return sql`SELECT u.id FROM users u WHERE ${active} AND ${audience.entitled ? entitled : sql`NOT ${entitled}`}`;
      }
      case 'signed_in_free':
        return sql`SELECT u.id FROM users u WHERE ${active} AND NOT ${entitledByUser()}`;
      case 'inactive':
        return sql`SELECT u.id FROM users u WHERE ${active} AND NOT EXISTS (
          SELECT 1 FROM (${ACTIVITY_SQL}) a WHERE a.user_id = u.id AND a.at > now() - ${`${audience.days} days`}::interval
        )`;
      case 'users':
        return sql`SELECT u.id FROM users u WHERE ${active}
          AND lower(u.email) IN ${sqlList(audience.emails.map((email) => email.toLowerCase()))}`;
      case 'workspace':
        return sql`SELECT u.id FROM users u WHERE ${active} AND u.id IN (
          SELECT user_id FROM workspace_members WHERE workspace_id = ${audience.workspaceId} AND status = 'active'
        )`;
      case 'anonymous':
      case 'app_version':
        return null;
    }
  }

  /**
   * Grava a campanha na caixa de notificações: de quem recebeu o push e de
   * quem o público alcança por conta. Idempotente por campanha (o job pode
   * ser retomado).
   */
  private async deliverToInbox(
    campaignId: string,
    audience: Audience,
    message: { title: string; body: string; screen: string | null; url: string | null },
  ): Promise<number> {
    const data: Record<string, string> = { campaignId };
    if (message.screen) data['screen'] = message.screen;
    if (message.url) data['url'] = message.url;
    const byAccount = this.audienceUsers(audience);
    const recipients = byAccount
      ? sql`SELECT user_id AS id FROM push_deliveries WHERE campaign_id = ${campaignId} AND user_id IS NOT NULL
            UNION ${byAccount}`
      : sql`SELECT DISTINCT user_id AS id FROM push_deliveries WHERE campaign_id = ${campaignId} AND user_id IS NOT NULL`;
    try {
      await this.db.execute(sql`
        INSERT INTO notifications (user_id, type, title, body, data, dedupe_key)
        SELECT r.id, 'campaign', ${message.title}, ${message.body}, ${JSON.stringify(data)}::jsonb, ${`campaign:${campaignId}`}
        FROM (${recipients}) r
        ON CONFLICT DO NOTHING
      `);
      const count = await this.db.execute<{ total: number }>(
        sql`SELECT count(*)::int AS total FROM notifications WHERE dedupe_key = ${`campaign:${campaignId}`}`,
      );
      return count.rows[0]?.total ?? 0;
    } catch (error) {
      // A caixa é um canal a mais: falhar aqui não pode marcar como falha
      // uma campanha cujo push já saiu.
      this.services.logger?.warn({ err: error, campaignId }, 'campanha não gravada na caixa de notificações');
      return 0;
    }
  }

  async markFailed(campaignId: string, error: string): Promise<void> {
    await this.db
      .update(pushCampaigns)
      .set({ status: 'failed', error: error.slice(0, 1000), completedAt: new Date() })
      .where(and(eq(pushCampaigns.id, campaignId), sql`${pushCampaigns.status} IN ('queued', 'sending')`));
  }

  private async lock(tx: Transaction, id: string) {
    const rows = await tx.select().from(pushCampaigns).where(eq(pushCampaigns.id, id)).limit(1).for('update');
    const campaign = rows[0];
    if (!campaign) throw notFound('Campanha não encontrada.');
    return campaign;
  }

  private toView(row: Record<string, unknown>) {
    const date = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
    const pick = (camel: string, snake: string) => (row[camel] !== undefined ? row[camel] : row[snake]);
    return {
      id: row['id'],
      title: row['title'],
      body: row['body'],
      action: row['action'] ?? {},
      audience: row['audience'],
      audienceLabel: pick('audienceLabel', 'audience_label'),
      status: row['status'],
      isTest: pick('isTest', 'is_test'),
      targeted: pick('targeted', 'targeted'),
      accepted: row['accepted'],
      failed: row['failed'],
      delivered: row['delivered'],
      opened: row['opened'],
      inboxCount: pick('inboxCount', 'inbox_count') ?? 0,
      error: row['error'],
      createdByEmail: pick('createdByEmail', 'created_by_email'),
      scheduledAt: date(pick('scheduledAt', 'scheduled_at')),
      createdAt: date(pick('createdAt', 'created_at')),
      startedAt: date(pick('startedAt', 'started_at')),
      completedAt: date(pick('completedAt', 'completed_at')),
    };
  }
}

