import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { REPORT_TIMEZONE } from './admin-series.js';
import { AccountClosureService } from '../users/account-closure.service.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import {
  adminAccountNotes,
  adminAuditLog,
  devices,
  sessions,
  subscriptions,
  users,
  workspaces,
} from '../../platform/db/schema/index.js';
import type { Transaction } from '../../platform/db/client.js';
import type { AppServices } from '../../platform/http/context.js';
import { AppError, ErrorCode, badRequest, conflict, notFound } from '../../platform/http/errors.js';
import { AuditAction, SECURITY_USER_ACTIONS, recordAudit } from '../audit/audit.service.js';
import { ENTITLED_STATES, LIVE_STATES } from '../billing/billing.service.js';
import { AuthService, bumpPermissionVersion, revokeUserSessions } from '../auth/auth.service.js';
import { SUBSCRIPTION_CONVERSION_NAME, type OfflineConversionRow } from '../auth/signup-attribution.js';
import { googleRecurringCents } from '../billing/play-price.js';
import { AdminAction, SECURITY_ADMIN_ACTIONS, recordAdminAudit, type AdminActor } from './admin-audit.service.js';
import { sqlList } from './admin-series.js';
import { iso, offsetOf, type Paginated, type PaginationQuery } from './admin.schemas.js';

export interface UserListFilters extends PaginationQuery {
  q?: string;
  status?: 'active' | 'suspended' | 'pending_deletion';
  emailVerified?: boolean;
  /** Só contas com aparelho (ou navegador) ativo nesta plataforma. */
  platform?: 'android' | 'ios' | 'web';
  signupMethod?: 'email' | 'google';
  sort?: 'createdAt' | 'lastActivityAt' | 'name' | 'email';
  order?: 'asc' | 'desc';
}

export interface UserListItem {
  id: string;
  email: string;
  name: string;
  status: string;
  emailVerified: boolean;
  createdAt: string;
  lastActivityAt: string | null;
  workspacesCount: number;
  hasActiveSubscription: boolean;
  lockedUntil: string | null;
  /** Plataformas em que a conta tem aparelho não revogado (`devices.platform`). */
  platforms: string[];
  /** Origem do cadastro web, quando veio de campanha. Nunca o identificador do clique. */
  origin: SignupOrigin | null;
  /** Já tem produto em alguma empresa de que é proprietária (ativação). */
  activated: boolean;
  /** Como a conta foi criada: cadastro normal (e-mail e senha) ou Google. */
  signupMethod: 'email' | 'google';
  /**
   * Empresas ativas de que a conta participa, com o papel, o dono, quem
   * convidou e a assinatura que dá acesso (nula = plano gratuito). Separa quem
   * assinou (dono) de quem só usa a assinatura de outra pessoa (equipe).
   */
  memberships: UserMembership[];
}

export interface UserMembership {
  workspaceId: string;
  workspaceName: string;
  role: string;
  isOwner: boolean;
  ownerId: string;
  ownerName: string;
  invitedById: string | null;
  invitedByName: string | null;
  subscription: { state: string; provider: string } | null;
}

export interface SignupOrigin {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  hasClickId: boolean;
  consent: string | null;
}

export function signupOriginOf(raw: Record<string, string> | null | undefined): SignupOrigin | null {
  if (!raw) return null;
  return {
    // Sem UTM, a família do referenciador (chatgpt, google...) faz o papel de origem.
    source: raw.utm_source ?? raw.ref ?? null,
    medium: raw.utm_medium ?? (raw.ref ? 'referência' : null),
    campaign: raw.utm_campaign ?? null,
    content: raw.utm_content ?? null,
    hasClickId: Boolean(raw.gclid || raw.gbraid || raw.wbraid),
    consent: raw.consent ?? null,
  };
}

export interface UserDetail {
  id: string;
  email: string;
  name: string;
  status: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletionRequestedAt: string | null;
  lockedUntil: string | null;
  failedLoginAttempts: number;
  permissionVersion: number;
  lastActivityAt: string | null;
  /** Bloqueio atual pelo suporte: motivo, quando e por quem (do registro do painel). */
  suspension: { reason: string | null; at: string; by: string } | null;
  platforms: string[];
  workspaces: Array<{
    id: string;
    name: string;
    role: string;
    memberStatus: string;
    isOwner: boolean;
    joinedAt: string;
    subscriptionState: string | null;
    subscriptionProvider: string | null;
    planKey: string | null;
    deletedAt: string | null;
  }>;
  devices: Array<{
    id: string;
    installId: string;
    platform: string;
    model: string | null;
    osVersion: string | null;
    appVersionName: string | null;
    appVersionCode: number | null;
    lastSeenAt: string;
    createdAt: string;
    revokedAt: string | null;
  }>;
  sessions: Array<{
    id: string;
    deviceId: string | null;
    deviceModel: string | null;
    /** Plataforma do aparelho da sessão; nulo quando o login veio sem aparelho. */
    platform: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string;
    lastUsedAt: string;
    expiresAt: string;
  }>;
  purchasedSubscriptions: Array<{
    id: string;
    workspaceId: string;
    workspaceName: string;
    planKey: string;
    provider: string;
    state: string;
    startedAt: string | null;
    currentPeriodEnd: string | null;
  }>;
  counts: { auditEvents30d: number; analyticsEvents30d: number; loginFailures7d: number };
}

const SORT_COLUMNS: Record<NonNullable<UserListFilters['sort']>, string> = {
  createdAt: 'u.created_at',
  lastActivityAt: 'last_activity_at',
  name: 'lower(u.name)',
  email: 'lower(u.email)',
};

/**
 * Operações de suporte sobre contas.
 *
 * Tudo aqui roda no contexto de sistema (papel dono, sem workspace) porque o
 * administrador não é membro de empresa nenhuma. Cada mudança grava duas
 * trilhas: `admin_audit_log` (quem do nosso lado fez) e, quando afeta a
 * sessão ou o acesso do cliente, `audit_log` (para aparecer na linha do
 * tempo da conta que o próprio cliente poderia ver).
 */
export interface PurgeBlocker {
  reason: 'members' | 'paying_subscription' | 'play_renewing';
  workspaceId: string;
  workspaceName: string;
  message: string;
  members?: Array<{ userId: string; name: string; email: string; role: string }>;
}

export interface PurgePreview {
  workspaces: Array<{
    id: string;
    name: string;
    subscription: { provider: string; state: string; cancelsAtProvider: boolean } | null;
    members: Array<{ userId: string; name: string; email: string; role: string }>;
  }>;
  memberOf: Array<{ id: string; name: string; ownerId: string; ownerName: string }>;
  usageEvents: number;
  blockers: PurgeBlocker[];
}

export class AdminUsersService {
  constructor(private readonly services: AppServices) {}

  private get db() {
    return this.services.db;
  }

  async list(filters: UserListFilters): Promise<Paginated<UserListItem>> {
    const conditions = [sql`u.deleted_at IS NULL`];
    if (filters.q) {
      const term = `%${filters.q.toLowerCase()}%`;
      const maybeUuid = /^[0-9a-f-]{36}$/i.test(filters.q);
      conditions.push(
        maybeUuid
          ? sql`(u.id = ${filters.q}::uuid OR lower(u.email) LIKE ${term} OR lower(u.name) LIKE ${term})`
          : sql`(lower(u.email) LIKE ${term} OR lower(u.name) LIKE ${term})`,
      );
    }
    if (filters.status) conditions.push(sql`u.status = ${filters.status}`);
    if (filters.signupMethod) conditions.push(sql`u.signup_method = ${filters.signupMethod}`);
    if (filters.emailVerified === true) conditions.push(sql`u.email_verified_at IS NOT NULL`);
    if (filters.emailVerified === false) conditions.push(sql`u.email_verified_at IS NULL`);
    if (filters.platform) {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM devices d WHERE d.user_id = u.id AND d.revoked_at IS NULL AND d.platform = ${filters.platform}
      )`);
    }

    const where = sql.join(conditions, sql` AND `);
    const sortColumn = SORT_COLUMNS[filters.sort ?? 'createdAt'];
    const order = filters.order === 'asc' ? sql`ASC NULLS FIRST` : sql`DESC NULLS LAST`;

    const [rows, total] = await Promise.all([
      this.db.execute<{
        id: string;
        email: string;
        name: string;
        status: string;
        email_verified_at: string | null;
        created_at: string;
        last_activity_at: string | null;
        workspaces_count: number;
        has_subscription: boolean;
        locked_until: string | null;
        platforms: string[];
        signup_attribution: Record<string, string> | null;
        activated: boolean;
        signup_method: string;
        memberships: UserMembership[] | null;
      }>(sql`
        SELECT u.id, u.email, u.name, u.status, u.email_verified_at, u.created_at, u.locked_until, u.signup_attribution, u.signup_method,
               EXISTS (
                 SELECT 1 FROM products p JOIN workspaces w ON w.id = p.workspace_id WHERE w.owner_user_id = u.id
               ) AS activated,
               (SELECT max(s.last_used_at) FROM sessions s WHERE s.user_id = u.id) AS last_activity_at,
               (SELECT count(*)::int FROM workspace_members wm
                  WHERE wm.user_id = u.id AND wm.status <> 'removed') AS workspaces_count,
               EXISTS (
                 SELECT 1 FROM workspace_members wm
                 JOIN subscriptions sub ON sub.workspace_id = wm.workspace_id
                 WHERE wm.user_id = u.id AND wm.status = 'active'
                   AND sub.state IN ${sqlList(ENTITLED_STATES)}
               ) AS has_subscription,
               (
                 SELECT json_agg(json_build_object(
                   'workspaceId', w.id, 'workspaceName', w.name, 'role', wm.role_key,
                   'isOwner', w.owner_user_id = u.id, 'ownerId', o.id, 'ownerName', o.name,
                   'invitedById', ib.id, 'invitedByName', ib.name,
                   'subscription', CASE WHEN sub.state IS NULL THEN NULL ELSE json_build_object('state', sub.state, 'provider', sub.provider) END
                 ) ORDER BY (w.owner_user_id = u.id) DESC, w.name)
                 FROM workspace_members wm
                 JOIN workspaces w ON w.id = wm.workspace_id AND w.deleted_at IS NULL
                 JOIN users o ON o.id = w.owner_user_id
                 LEFT JOIN users ib ON ib.id = wm.invited_by
                 LEFT JOIN LATERAL (
                   SELECT s.state, s.provider FROM subscriptions s
                   WHERE s.workspace_id = w.id AND s.state IN ${sqlList(ENTITLED_STATES)}
                   ORDER BY s.created_at DESC LIMIT 1
                 ) sub ON true
                 WHERE wm.user_id = u.id AND wm.status = 'active'
               ) AS memberships,
               -- Uma conta pode usar o app e a web: a lista sai do que está
               -- registrado em devices (o navegador também é um "aparelho").
               ARRAY(
                 SELECT DISTINCT d.platform FROM devices d
                 WHERE d.user_id = u.id AND d.revoked_at IS NULL ORDER BY d.platform
               ) AS platforms
        FROM users u
        WHERE ${where}
        ORDER BY ${sql.raw(sortColumn)} ${order}, u.id
        LIMIT ${filters.pageSize} OFFSET ${offsetOf(filters)}
      `),
      this.db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM users u WHERE ${where}`),
    ]);

    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        status: row.status,
        emailVerified: row.email_verified_at !== null,
        createdAt: new Date(row.created_at).toISOString(),
        lastActivityAt: row.last_activity_at ? new Date(row.last_activity_at).toISOString() : null,
        workspacesCount: row.workspaces_count,
        hasActiveSubscription: row.has_subscription,
        lockedUntil: row.locked_until ? new Date(row.locked_until).toISOString() : null,
        platforms: row.platforms ?? [],
        origin: signupOriginOf(row.signup_attribution),
        activated: row.activated,
        signupMethod: row.signup_method === 'google' ? ('google' as const) : ('email' as const),
        memberships: row.memberships ?? [],
      })),
      page: filters.page,
      pageSize: filters.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  async get(userId: string): Promise<UserDetail> {
    const rows = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const user = rows[0];
    if (!user || user.deletedAt) throw notFound('Usuário não encontrado.');

    const [memberships, deviceRows, sessionRows, purchased, counts, activity] = await Promise.all([
      this.db.execute<{
        id: string; name: string; role: string; member_status: string; owner_user_id: string;
        joined_at: string; deleted_at: string | null; sub_state: string | null; sub_provider: string | null; plan_key: string | null;
      }>(sql`
        SELECT w.id, w.name, wm.role_key AS role, wm.status AS member_status, w.owner_user_id,
               wm.joined_at, w.deleted_at,
               s.state AS sub_state, s.provider AS sub_provider, s.plan_key
        FROM workspace_members wm
        JOIN workspaces w ON w.id = wm.workspace_id
        LEFT JOIN subscriptions s ON s.workspace_id = w.id
          AND s.state IN ${sqlList(LIVE_STATES)}
        WHERE wm.user_id = ${userId}
        ORDER BY wm.joined_at
      `),
      this.db.select().from(devices).where(eq(devices.userId, userId)).orderBy(desc(devices.lastSeenAt)),
      this.db
        .select({
          id: sessions.id,
          deviceId: sessions.deviceId,
          deviceModel: devices.model,
          platform: devices.platform,
          ipAddress: sessions.ipAddress,
          userAgent: sessions.userAgent,
          createdAt: sessions.createdAt,
          lastUsedAt: sessions.lastUsedAt,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .leftJoin(devices, eq(devices.id, sessions.deviceId))
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), sql`${sessions.expiresAt} > now()`))
        .orderBy(desc(sessions.lastUsedAt)),
      this.db
        .select({
          id: subscriptions.id,
          workspaceId: subscriptions.workspaceId,
          workspaceName: workspaces.name,
          planKey: subscriptions.planKey,
          provider: subscriptions.provider,
          state: subscriptions.state,
          startedAt: subscriptions.startedAt,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
        })
        .from(subscriptions)
        .innerJoin(workspaces, eq(workspaces.id, subscriptions.workspaceId))
        .where(eq(subscriptions.purchaserUserId, userId))
        .orderBy(desc(subscriptions.createdAt)),
      this.db.execute<{ audit: number; events: number; failures: number }>(sql`
        SELECT
          (SELECT count(*)::int FROM audit_log WHERE actor_user_id = ${userId} AND created_at > now() - interval '30 days') AS audit,
          (SELECT count(*)::int FROM analytics_events WHERE user_id = ${userId} AND occurred_at > now() - interval '30 days') AS events,
          (SELECT count(*)::int FROM audit_log WHERE actor_user_id = ${userId}
             AND action IN ('user.login_failed','user.account_locked') AND created_at > now() - interval '7 days') AS failures
      `),
      this.db.execute<{ last: string | null }>(sql`
        SELECT greatest(
          (SELECT max(last_used_at) FROM sessions WHERE user_id = ${userId}),
          (SELECT max(occurred_at) FROM analytics_events WHERE user_id = ${userId})
        ) AS last
      `),
    ]);

    const c = counts.rows[0];
    const suspension = user.status === 'suspended' ? await this.lastSuspension(userId) : null;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      status: user.status,
      emailVerified: user.emailVerifiedAt !== null,
      emailVerifiedAt: iso(user.emailVerifiedAt),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
      deletionRequestedAt: iso(user.deletionRequestedAt),
      lockedUntil: iso(user.lockedUntil),
      failedLoginAttempts: user.failedLoginAttempts,
      permissionVersion: user.permissionVersion,
      lastActivityAt: activity.rows[0]?.last ? new Date(activity.rows[0].last).toISOString() : null,
      suspension,
      platforms: [...new Set(deviceRows.filter((row) => row.revokedAt === null).map((row) => row.platform))].sort(),
      workspaces: memberships.rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        memberStatus: row.member_status,
        isOwner: row.owner_user_id === userId,
        joinedAt: new Date(row.joined_at).toISOString(),
        subscriptionState: row.sub_state,
        subscriptionProvider: row.sub_provider,
        planKey: row.plan_key,
        deletedAt: row.deleted_at ? new Date(row.deleted_at).toISOString() : null,
      })),
      devices: deviceRows.map((row) => ({
        id: row.id,
        installId: row.installId,
        platform: row.platform,
        model: row.model,
        osVersion: row.osVersion,
        appVersionName: row.appVersionName,
        appVersionCode: row.appVersionCode,
        lastSeenAt: row.lastSeenAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        revokedAt: iso(row.revokedAt),
      })),
      sessions: sessionRows.map((row) => ({
        id: row.id,
        deviceId: row.deviceId,
        deviceModel: row.deviceModel,
        platform: row.platform,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      })),
      purchasedSubscriptions: purchased.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        workspaceName: row.workspaceName,
        planKey: row.planKey,
        provider: row.provider,
        state: row.state,
        startedAt: iso(row.startedAt),
        currentPeriodEnd: iso(row.currentPeriodEnd),
      })),
      counts: {
        auditEvents30d: c?.audit ?? 0,
        analyticsEvents30d: c?.events ?? 0,
        loginFailures7d: c?.failures ?? 0,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Ações
  // -------------------------------------------------------------------------

  async update(
    actor: AdminActor,
    userId: string,
    input: { name?: string; email?: string; reason: string },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      const patch: Partial<typeof users.$inferInsert> = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};

      if (input.name !== undefined && input.name !== user.name) {
        patch.name = input.name;
        changes['name'] = { from: user.name, to: input.name };
      }
      if (input.email !== undefined && input.email !== user.email) {
        const taken = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(sql`lower(${users.email}) = ${input.email}`, isNull(users.deletedAt)))
          .limit(1);
        if (taken.length > 0) {
          throw conflict(ErrorCode.AUTH_EMAIL_IN_USE, 'Já existe uma conta com este e-mail.', {
            details: [{ field: 'email', message: 'Já existe uma conta com este e-mail.' }],
          });
        }
        patch.email = input.email;
        // Trocar o endereço invalida a confirmação anterior: o novo e-mail
        // não foi provado. O administrador pode confirmar em seguida, de
        // forma explícita e auditada, se tiver verificado por outro canal.
        patch.emailVerifiedAt = null;
        changes['email'] = { from: user.email, to: input.email };
      }
      if (Object.keys(patch).length === 0) {
        throw badRequest(ErrorCode.VALIDATION_FAILED, 'Nada para alterar.');
      }

      await tx.update(users).set(patch).where(eq(users.id, userId));
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_UPDATED,
        targetType: 'user',
        targetId: userId,
        metadata: { changes, reason: input.reason },
      });
    });
  }

  /** O último bloqueio registrado no painel (a conta pode ter sido suspensa e reativada antes). */
  private async lastSuspension(userId: string): Promise<UserDetail['suspension']> {
    const rows = await this.db
      .select({ metadata: adminAuditLog.metadata, at: adminAuditLog.createdAt, by: adminAuditLog.adminEmail })
      .from(adminAuditLog)
      .where(and(eq(adminAuditLog.action, AdminAction.USER_SUSPENDED), eq(adminAuditLog.targetType, 'user'), eq(adminAuditLog.targetId, userId)))
      .orderBy(desc(adminAuditLog.createdAt))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const reason = (row.metadata as { reason?: unknown } | null)?.reason;
    return { reason: typeof reason === 'string' ? reason : null, at: row.at.toISOString(), by: row.by };
  }

  async suspend(actor: AdminActor, userId: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      if (user.status === 'suspended') {
        throw conflict(ErrorCode.CONFLICT, 'A conta já está suspensa.');
      }
      await tx.update(users).set({ status: 'suspended' }).where(eq(users.id, userId));
      await bumpPermissionVersion(tx, userId);
      const revoked = await revokeUserSessions(tx, userId, { reason: 'permission_changed' });

      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_SUSPENDED,
        targetType: 'user',
        targetId: userId,
        metadata: { reason, revokedSessions: revoked, previousStatus: user.status },
      });
      await recordAudit(tx, {
        action: AuditAction.USER_LOGGED_OUT_ALL,
        entityType: 'user',
        entityId: userId,
        metadata: { revokedSessions: revoked, motivo: 'conta_suspensa_pelo_suporte' },
      });
    });
  }

  async reactivate(actor: AdminActor, userId: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      if (user.status !== 'suspended') {
        throw conflict(ErrorCode.CONFLICT, 'A conta não está suspensa.');
      }
      await tx
        .update(users)
        .set({ status: 'active', failedLoginAttempts: 0, lockedUntil: null })
        .where(eq(users.id, userId));
      await bumpPermissionVersion(tx, userId);
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_REACTIVATED,
        targetType: 'user',
        targetId: userId,
        metadata: { reason },
      });
    });
  }

  /** Limpa o bloqueio por tentativas de login. */
  async unlock(actor: AdminActor, userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      await tx
        .update(users)
        .set({ failedLoginAttempts: 0, lockedUntil: null })
        .where(eq(users.id, userId));
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_UNLOCKED,
        targetType: 'user',
        targetId: userId,
        metadata: { lockedUntil: iso(user.lockedUntil), attempts: user.failedLoginAttempts },
      });
    });
  }

  async verifyEmail(actor: AdminActor, userId: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      if (user.emailVerifiedAt) throw conflict(ErrorCode.CONFLICT, 'O e-mail já está confirmado.');
      await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, userId));
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_EMAIL_VERIFIED,
        targetType: 'user',
        targetId: userId,
        metadata: { reason, email: user.email },
      });
      await recordAudit(tx, {
        actorUserId: userId,
        action: AuditAction.USER_EMAIL_VERIFIED,
        entityType: 'user',
        entityId: userId,
        metadata: { origem: 'suporte' },
      });
    });
  }

  async revokeSessions(actor: AdminActor, userId: string, reason: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const revoked = await revokeUserSessions(tx, userId, { reason: 'logout_all' });
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_SESSIONS_REVOKED,
        targetType: 'user',
        targetId: userId,
        metadata: { reason, revokedSessions: revoked },
      });
      await recordAudit(tx, {
        action: AuditAction.USER_LOGGED_OUT_ALL,
        entityType: 'user',
        entityId: userId,
        metadata: { revokedSessions: revoked, motivo: 'suporte' },
      });
      return revoked;
    });
  }

  async revokeDevice(actor: AdminActor, userId: string, deviceId: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const revoked = await tx
        .update(devices)
        .set({ revokedAt: new Date() })
        .where(and(eq(devices.id, deviceId), eq(devices.userId, userId), isNull(devices.revokedAt)))
        .returning({ id: devices.id });
      if (revoked.length === 0) throw notFound('Dispositivo não encontrado ou já revogado.');

      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'device_revoked' })
        .where(and(eq(sessions.deviceId, deviceId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_DEVICE_REVOKED,
        targetType: 'user',
        targetId: userId,
        metadata: { deviceId, reason },
      });
      await recordAudit(tx, {
        action: AuditAction.DEVICE_REVOKED,
        entityType: 'device',
        entityId: deviceId,
        metadata: { userId, origem: 'suporte' },
      });
    });
  }

  /** Dispara o mesmo fluxo de "esqueci a senha" que o cliente usaria. */
  async sendPasswordReset(actor: AdminActor, userId: string): Promise<void> {
    const rows = await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    const user = rows[0];
    if (!user) throw notFound('Usuário não encontrado.');

    const auth = new AuthService(this.services);
    await auth.requestPasswordReset(user.email, { ipAddress: actor.ipAddress, userAgent: 'painel-admin' });
    await recordAdminAudit(this.db, {
      actor,
      action: AdminAction.USER_PASSWORD_RESET_SENT,
      targetType: 'user',
      targetId: userId,
    });
  }

  async cancelDeletion(actor: AdminActor, userId: string, reason: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const user = await this.lock(tx, userId);
      if (user.status !== 'pending_deletion') {
        throw conflict(ErrorCode.CONFLICT, 'A conta não está com exclusão pendente.');
      }
      await tx
        .update(users)
        .set({ status: 'active', deletionRequestedAt: null })
        .where(eq(users.id, userId));
      // Empresas fechadas junto com a conta voltam com ela.
      const restoredWorkspaces = await new AccountClosureService(this.services).restoreClosedWorkspaces(tx, userId);
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.USER_DELETION_CANCELLED,
        targetType: 'user',
        targetId: userId,
        metadata: { reason, requestedAt: iso(user.deletionRequestedAt), restoredWorkspaces },
      });
    });
  }

  /**
   * O que a exclusão definitiva levaria e o que a impede. O painel mostra isto
   * antes de pedir a confirmação; `purgeAccount` usa as mesmas travas.
   * Bloqueia: empresa da conta com outras pessoas ativas (perderiam o acesso)
   * e assinatura que está dando acesso (cliente pagante). Assinatura pendente
   * ou suspensa (fatura em aberto) não bloqueia: no Asaas ela é cancelada na
   * exclusão, para não gerar cobrança nova.
   */
  async purgePreview(userId: string): Promise<PurgePreview> {
    const [user] = await this.db.select({ id: users.id, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.deletedAt) throw notFound('Usuário não encontrado.');
    const owned = await new AccountClosureService(this.services).ownedWorkspaces(userId);
    const ownedIds = owned.map((item) => item.id);
    const people = ownedIds.length
      ? (
          await this.db.execute<{ workspace_id: string; user_id: string; name: string; email: string; role_key: string }>(sql`
            SELECT m.workspace_id, u.id AS user_id, u.name, u.email, m.role_key
            FROM workspace_members m JOIN users u ON u.id = m.user_id
            WHERE m.workspace_id IN ${sqlList(ownedIds)} AND m.status = 'active' AND m.user_id <> ${userId} AND u.deleted_at IS NULL
            ORDER BY u.name
          `)
        ).rows
      : [];
    const memberOf = (
      await this.db.execute<{ id: string; name: string; owner_id: string; owner_name: string }>(sql`
        SELECT w.id, w.name, o.id AS owner_id, o.name AS owner_name
        FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id JOIN users o ON o.id = w.owner_user_id
        WHERE m.user_id = ${userId} AND m.status = 'active' AND w.owner_user_id <> ${userId} AND w.deleted_at IS NULL
        ORDER BY w.name
      `)
    ).rows;
    const [usage] = (await this.db.execute<{ count: number }>(sql`SELECT count(*)::int AS count FROM analytics_events WHERE user_id = ${userId}`)).rows;

    const entitled = new Set<string>(ENTITLED_STATES);
    const blockers: PurgeBlocker[] = [];
    const workspacesOut = owned.map((item) => {
      const members = people.filter((row) => row.workspace_id === item.id).map((row) => ({ userId: row.user_id, name: row.name, email: row.email, role: row.role_key }));
      if (members.length > 0) {
        blockers.push({
          reason: 'members',
          workspaceId: item.id,
          workspaceName: item.name,
          message: `A empresa "${item.name}" tem outras pessoas na equipe. Excluir a conta tiraria o acesso delas. Remova esses membros (ou exclua as contas deles antes) ou transfira a propriedade.`,
          members,
        });
      }
      const sub = item.subscription;
      if (sub && entitled.has(sub.state)) {
        blockers.push({
          reason: 'paying_subscription',
          workspaceId: item.id,
          workspaceName: item.name,
          message: `A empresa "${item.name}" tem assinatura ${sub.provider === 'google_play' ? 'do Google Play' : 'do Asaas'} dando acesso (${sub.state}). Cancele a assinatura antes: excluir agora apagaria um cliente pagante.`,
        });
      } else if (sub && sub.provider === 'google_play' && sub.renews) {
        blockers.push({
          reason: 'play_renewing',
          workspaceId: item.id,
          workspaceName: item.name,
          message: `A empresa "${item.name}" tem assinatura do Google Play que ainda renova. Só a pessoa cancela, na Play Store.`,
        });
      }
      return { id: item.id, name: item.name, subscription: sub ? { provider: sub.provider, state: sub.state, cancelsAtProvider: sub.provider === 'asaas' && sub.renews } : null, members };
    });
    return {
      workspaces: workspacesOut,
      memberOf: memberOf.map((row) => ({ id: row.id, name: row.name, ownerId: row.owner_id, ownerName: row.owner_name })),
      usageEvents: usage?.count ?? 0,
      blockers,
    };
  }

  /**
   * Exclusão definitiva e imediata, sem os 30 dias de recuperação: para contas
   * de teste que poluem os números. Exige o e-mail digitado de novo e as
   * travas de `purgePreview` (recusa com 409 e a lista do que impede). As
   * empresas da conta, o estoque, as fotos e os eventos de uso saem junto; a
   * trilha do painel guarda só o id e o motivo.
   */
  async purgeAccount(actor: AdminActor, userId: string, input: { reason: string; confirmEmail: string }): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.deletedAt) throw notFound('Usuário não encontrado.');
    if (input.confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
      throw badRequest(ErrorCode.VALIDATION_FAILED, 'O e-mail digitado não confere com o da conta.');
    }
    const preview = await this.purgePreview(userId);
    if (preview.blockers.length > 0) {
      throw new AppError(409, ErrorCode.CONFLICT, 'A exclusão foi recusada: há pessoas ou assinatura dependendo desta conta.', { extra: { blockers: preview.blockers } });
    }
    if (user.status !== 'pending_deletion') {
      await new AccountClosureService(this.services).requestDeletion(userId, { closeWorkspaces: true }, { ipAddress: null, userAgent: null });
    }
    await recordAdminAudit(this.db, {
      actor,
      action: AdminAction.USER_PURGED,
      targetType: 'user',
      targetId: userId,
      metadata: { reason: input.reason, workspaces: preview.workspaces.length, usageEvents: preview.usageEvents },
    });
    const purged = await new PrivacyService(this.services).purgeAccount(userId, { reason: 'admin_test_account', removeUsage: true });
    if (!purged) throw conflict(ErrorCode.CONFLICT, 'Não foi possível excluir agora: a conta ainda é dona de uma empresa ativa.');
  }

  // -------------------------------------------------------------------------
  // Notas de suporte
  // -------------------------------------------------------------------------

  /**
   * Ativações para a importação de conversões offline no Google Ads: contas
   * com `gclid` gravado no cadastro, que aceitaram os cookies na versão que
   * menciona anúncios (`v2_accepted`, também depois de revogar não entra) e
   * cujo primeiro produto foi criado entre `since` e 6 horas atrás (o Google
   * rejeita conversão enviada cedo demais). O horário é o do produto.
   */
  async offlineActivations(since: Date): Promise<OfflineConversionRow[]> {
    const rows = await this.db.execute<{ gclid: string; first_product_at: string }>(sql`
      SELECT u.signup_attribution->>'gclid' AS gclid, fp.first_product_at
      FROM users u
      JOIN LATERAL (
        SELECT min(p.created_at) AS first_product_at
        FROM products p JOIN workspaces w ON w.id = p.workspace_id
        WHERE w.owner_user_id = u.id
      ) fp ON fp.first_product_at IS NOT NULL
      WHERE u.deleted_at IS NULL
        AND u.status = 'active'
        AND u.signup_attribution->>'gclid' IS NOT NULL
        AND u.signup_attribution->>'consent' = 'v2_accepted'
        AND fp.first_product_at >= ${since.toISOString()}::timestamptz
        AND fp.first_product_at < now() - interval '6 hours'
      ORDER BY fp.first_product_at
    `);
    return rows.rows.map((row) => ({ gclid: row.gclid, convertedAt: new Date(row.first_product_at) }));
  }

  /**
   * Assinaturas pagas de quem chegou por anúncio (gclid no cadastro e aceite
   * do aviso de cookies atual), app ou web, com o valor da primeira cobrança.
   * Mesma janela e o mesmo atraso de 6 h das ativações: o Google deduplica
   * por gclid + ação, então repetir a linha nos próximos dias não conta dobrado.
   * Reembolsadas e ainda não pagas ficam de fora.
   */
  async offlineSubscriptions(since: Date): Promise<OfflineConversionRow[]> {
    const rows = await this.db.execute<{
      gclid: string; started_at: string; provider: string; price_cents: number | null;
      raw: unknown; google_offer_id: string | null; offer_price: number | null;
    }>(sql`
      SELECT DISTINCT ON (s.id)
             u.signup_attribution->>'gclid' AS gclid, s.started_at, s.provider, s.price_cents,
             CASE WHEN s.provider = 'google_play' THEN s.raw ELSE NULL END AS raw,
             s.google_offer_id, p.google_offer_price_cents AS offer_price
      FROM subscriptions s
      JOIN workspaces w ON w.id = s.workspace_id
      JOIN users u ON u.id = COALESCE(s.purchaser_user_id, w.owner_user_id)
      LEFT JOIN plans p ON p.key = s.plan_key
      WHERE s.started_at IS NOT NULL
        AND s.state IN ('ativa', 'carencia', 'cancelada_mas_ativa', 'expirada')
        AND s.started_at >= ${since.toISOString()}::timestamptz
        AND s.started_at < now() - interval '6 hours'
        AND u.deleted_at IS NULL
        AND u.signup_attribution->>'gclid' IS NOT NULL
        AND u.signup_attribution->>'consent' = 'v2_accepted'
      ORDER BY s.id
    `);
    return rows.rows
      .map((row) => {
        let cents = row.price_cents;
        if (row.provider === 'google_play') {
          const google = googleRecurringCents(row.raw);
          cents = row.google_offer_id && row.offer_price !== null ? row.offer_price : google.cents;
        }
        return {
          gclid: row.gclid,
          convertedAt: new Date(row.started_at),
          conversionName: SUBSCRIPTION_CONVERSION_NAME,
          valueBrl: (cents ?? 0) / 100,
        };
      })
      .sort((a, b) => a.convertedAt.getTime() - b.convertedAt.getTime());
  }

  /**
   * Cadastros por método nos últimos `days` dias (fuso de Brasília) e quantas
   * vezes o botão "Continuar com o Google" foi usado na web (evento
   * `signup.google_clicked`, contado por instalação: cliques repetidos da
   * mesma pessoa contam uma vez por dia).
   */
  async signupMethods(days: number) {
    const rows = await this.db.execute<{
      email: number;
      google: number;
      google_clicks: number;
      google_onetap: number;
      google_logins: number;
      linked: number;
      activated_email: number;
      activated_google: number;
      today: number;
      today_email: number;
      today_google: number;
      yesterday: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND created_at >= (date_trunc('day', now() AT TIME ZONE ${REPORT_TIMEZONE}) AT TIME ZONE ${REPORT_TIMEZONE})) AS today,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND signup_method = 'email' AND created_at >= (date_trunc('day', now() AT TIME ZONE ${REPORT_TIMEZONE}) AT TIME ZONE ${REPORT_TIMEZONE})) AS today_email,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND signup_method = 'google' AND created_at >= (date_trunc('day', now() AT TIME ZONE ${REPORT_TIMEZONE}) AT TIME ZONE ${REPORT_TIMEZONE})) AS today_google,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND created_at >= (date_trunc('day', now() AT TIME ZONE ${REPORT_TIMEZONE}) - interval '1 day') AT TIME ZONE ${REPORT_TIMEZONE}
           AND created_at < (date_trunc('day', now() AT TIME ZONE ${REPORT_TIMEZONE}) AT TIME ZONE ${REPORT_TIMEZONE})) AS yesterday,
        (SELECT count(*)::int FROM users u WHERE u.deleted_at IS NULL AND u.signup_method = 'email' AND u.created_at > now() - make_interval(days => ${days})
           AND EXISTS (SELECT 1 FROM products p JOIN workspaces w ON w.id = p.workspace_id WHERE w.owner_user_id = u.id)) AS activated_email,
        (SELECT count(*)::int FROM users u WHERE u.deleted_at IS NULL AND u.signup_method = 'google' AND u.created_at > now() - make_interval(days => ${days})
           AND EXISTS (SELECT 1 FROM products p JOIN workspaces w ON w.id = p.workspace_id WHERE w.owner_user_id = u.id)) AS activated_google,
        (SELECT count(*)::int FROM analytics_events WHERE name = 'signup.google_onetap' AND occurred_at > now() - make_interval(days => ${days})) AS google_onetap,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND signup_method = 'email' AND created_at > now() - make_interval(days => ${days})) AS email,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND signup_method = 'google' AND created_at > now() - make_interval(days => ${days})) AS google,
        (SELECT count(DISTINCT (COALESCE(install_id, user_id::text), date_trunc('day', occurred_at)))::int FROM analytics_events
          WHERE name = 'signup.google_clicked' AND occurred_at > now() - make_interval(days => ${days})) AS google_clicks,
        (SELECT count(*)::int FROM analytics_events
          WHERE name = 'user.logged_in' AND properties->>'method' = 'google' AND occurred_at > now() - make_interval(days => ${days})) AS google_logins,
        (SELECT count(*)::int FROM audit_log a WHERE a.action = 'user.google_linked' AND a.created_at > now() - make_interval(days => ${days}) AND EXISTS (SELECT 1 FROM users u WHERE u.id::text = a.entity_id::text)) AS linked
    `);
    const row = rows.rows[0] ?? { email: 0, google: 0, google_clicks: 0, google_onetap: 0, google_logins: 0, linked: 0, activated_email: 0, activated_google: 0, today: 0, today_email: 0, today_google: 0, yesterday: 0 };
    return {
      days,
      email: row.email,
      google: row.google,
      googleClicks: row.google_clicks,
      googleOneTap: row.google_onetap,
      googleLogins: row.google_logins,
      linked: row.linked,
      activatedEmail: row.activated_email,
      activatedGoogle: row.activated_google,
      // Dia de hoje e de ontem no fuso de Brasília (00:00 a 23:59), todas as contas novas.
      today: row.today,
      todayEmail: row.today_email,
      todayGoogle: row.today_google,
      yesterday: row.yesterday,
    };
  }

  async listNotes(target: { userId?: string; workspaceId?: string }) {
    const rows = await this.db
      .select()
      .from(adminAccountNotes)
      .where(
        target.userId
          ? eq(adminAccountNotes.userId, target.userId)
          : eq(adminAccountNotes.workspaceId, target.workspaceId ?? ''),
      )
      .orderBy(desc(adminAccountNotes.createdAt))
      .limit(200);
    return rows.map((row) => ({
      id: row.id,
      adminEmail: row.adminEmail,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async addNote(actor: AdminActor, target: { userId?: string; workspaceId?: string }, body: string, id?: string) {
    return this.db.transaction(async (tx) => {
      const [repeated] = id ? await tx.select().from(adminAccountNotes).where(eq(adminAccountNotes.id, id)) : [];
      const inserted = repeated ? [repeated] : await tx
        .insert(adminAccountNotes)
        .values({
          ...(id ? { id } : {}),
          userId: target.userId ?? null,
          workspaceId: target.workspaceId ?? null,
          adminId: actor.adminId,
          adminEmail: actor.email,
          body,
        })
        .returning();
      const note = inserted[0];
      if (!note) throw new Error('Falha ao criar nota');
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.NOTE_CREATED,
        targetType: target.userId ? 'user' : 'workspace',
        targetId: target.userId ?? target.workspaceId ?? null,
        metadata: { noteId: note.id },
      });
      return { id: note.id, adminEmail: note.adminEmail, body: note.body, createdAt: note.createdAt.toISOString() };
    });
  }

  async deleteNote(actor: AdminActor, noteId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(adminAccountNotes)
        .where(eq(adminAccountNotes.id, noteId))
        .returning({ id: adminAccountNotes.id, userId: adminAccountNotes.userId, workspaceId: adminAccountNotes.workspaceId });
      const note = deleted[0];
      if (!note) throw notFound('Nota não encontrada.');
      await recordAdminAudit(tx, {
        actor,
        action: AdminAction.NOTE_DELETED,
        targetType: note.userId ? 'user' : 'workspace',
        targetId: note.userId ?? note.workspaceId ?? null,
        metadata: { noteId },
      });
    });
  }

  // -------------------------------------------------------------------------
  // Linha do tempo: auditoria do cliente + ações do suporte sobre ele
  // -------------------------------------------------------------------------

  async timeline(userId: string, query: PaginationQuery & { security?: boolean }) {
    // Um único predicado para linhas e contagem: filtro novo entra num lugar só.
    const userAuditWhere = sql`
      (a.actor_user_id = ${userId}
      OR (a.entity_type = 'user' AND a.entity_id = ${userId})
      OR (a.entity_type = 'workspace_member' AND a.metadata->>'targetUserId' = ${userId}))
      ${query.security ? sql`AND a.action IN ${sqlList(SECURITY_USER_ACTIONS)}` : sql``}
    `;
    const adminAuditWhere = sql`
      l.target_type = 'user' AND l.target_id = ${userId}
      ${query.security ? sql`AND l.action IN ${sqlList(SECURITY_ADMIN_ACTIONS)}` : sql``}
    `;
    const rowsQuery = this.db.execute<{
      source: 'user' | 'admin';
      id: string;
      action: string;
      at: string;
      actor: string | null;
      actor_user_id: string | null;
      workspace_id: string | null;
      workspace_name: string | null;
      entity_type: string | null;
      entity_id: string | null;
      metadata: Record<string, unknown>;
      ip: string | null;
      user_agent: string | null;
    }>(sql`
      SELECT * FROM (
        SELECT 'user'::text AS source, a.id::text, a.action, a.created_at AS at,
               u.email AS actor, a.actor_user_id, a.workspace_id, w.name AS workspace_name,
               a.entity_type, a.entity_id, a.metadata, host(a.ip_address) AS ip, a.user_agent
        FROM audit_log a
        LEFT JOIN workspaces w ON w.id = a.workspace_id
        LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE ${userAuditWhere}
        UNION ALL
        SELECT 'admin'::text, l.id::text, l.action, l.created_at, l.admin_email, NULL::uuid,
               NULL::uuid, NULL::text, l.target_type, l.target_id, l.metadata, host(l.ip_address), l.user_agent
        FROM admin_audit_log l
        WHERE ${adminAuditWhere}
      ) t
      ORDER BY at DESC
      LIMIT ${query.pageSize} OFFSET ${offsetOf(query)}
    `);
    const totalQuery = this.db.execute<{ total: number }>(sql`
      SELECT (
        (SELECT count(*) FROM audit_log a WHERE ${userAuditWhere})
        + (SELECT count(*) FROM admin_audit_log l WHERE ${adminAuditWhere})
      )::int AS total
    `);
    const [rows, total] = await Promise.all([rowsQuery, totalQuery]);

    return {
      items: rows.rows.map((row) => ({
        source: row.source,
        id: row.id,
        action: row.action,
        at: new Date(row.at).toISOString(),
        actor: row.actor,
        actorUserId: row.actor_user_id,
        workspaceId: row.workspace_id,
        workspaceName: row.workspace_name,
        entityType: row.entity_type,
        entityId: row.entity_id,
        metadata: row.metadata ?? {},
        ip: row.ip,
        userAgent: row.user_agent,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  async events(userId: string, query: PaginationQuery) {
    const [rows, total] = await Promise.all([
      this.db.execute<{
        id: string; name: string; occurred_at: string; workspace_id: string | null; workspace_name: string | null;
        platform: string; app_version_code: number | null; source: string; properties: Record<string, unknown>; session_key: string | null;
      }>(sql`
        SELECT e.id::text, e.name, e.occurred_at, e.workspace_id, w.name AS workspace_name,
               e.platform, e.app_version_code, e.source, e.properties, e.session_key
        FROM analytics_events e LEFT JOIN workspaces w ON w.id = e.workspace_id
        WHERE e.user_id = ${userId}
        ORDER BY e.occurred_at DESC
        LIMIT ${query.pageSize} OFFSET ${offsetOf(query)}
      `),
      this.db.execute<{ total: number }>(sql`SELECT count(*)::int AS total FROM analytics_events WHERE user_id = ${userId}`),
    ]);
    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        occurredAt: new Date(row.occurred_at).toISOString(),
        workspaceId: row.workspace_id,
        workspaceName: row.workspace_name,
        platform: row.platform,
        appVersionCode: row.app_version_code,
        source: row.source,
        properties: row.properties ?? {},
        sessionKey: row.session_key,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /**
   * Caixa de notificações da conta (a mesma que a web lista e que vira push
   * no Android). Somente leitura: serve para o suporte responder "o cliente
   * foi avisado?" sem depender do que o aparelho mostrou.
   */
  async notifications(userId: string, query: PaginationQuery) {
    const [rows, totals] = await Promise.all([
      this.db.execute<{
        id: string; type: string; title: string; body: string; workspace_id: string | null; workspace_name: string | null;
        read_at: string | null; created_at: string;
      }>(sql`
        SELECT n.id, n.type, n.title, n.body, n.workspace_id, w.name AS workspace_name, n.read_at, n.created_at
        FROM notifications n LEFT JOIN workspaces w ON w.id = n.workspace_id
        WHERE n.user_id = ${userId}
        ORDER BY n.created_at DESC
        LIMIT ${query.pageSize} OFFSET ${offsetOf(query)}
      `),
      this.db.execute<{ total: number; unread: number }>(sql`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE read_at IS NULL)::int AS unread
        FROM notifications WHERE user_id = ${userId}
      `),
    ]);
    return {
      items: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        workspaceId: row.workspace_id,
        workspaceName: row.workspace_name,
        readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: totals.rows[0]?.total ?? 0,
      unread: totals.rows[0]?.unread ?? 0,
    };
  }

  private async lock(tx: Transaction, userId: string) {
    const rows = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for('update');
    const user = rows[0];
    if (!user || user.deletedAt) throw notFound('Usuário não encontrado.');
    return user;
  }
}
