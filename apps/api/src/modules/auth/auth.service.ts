import { and, eq, isNull, ne, sql } from 'drizzle-orm';

import { clientKey } from '../../platform/http/login-throttle.js';
import {
  devices,
  emailVerificationTokens,
  passwordResetTokens,
  refreshTokens,
  sessions,
  users,
  webHandoffTokens,
} from '../../platform/db/schema/index.js';
import type { Transaction } from '../../platform/db/client.js';
import type { AppServices } from '../../platform/http/context.js';
import {
  ACCOUNT_SUSPENDED_MESSAGE,
  AppError,
  ErrorCode,
  badRequest,
  conflict,
  unauthorized,
} from '../../platform/http/errors.js';
import {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
  verifyPasswordDummy,
} from '../../platform/auth/password.js';
import {
  addDays,
  addHours,
  addMinutes,
  generateToken,
  hashToken,
} from '../../platform/auth/tokens.js';
import { trackServerEvent } from '../analytics/analytics.service.js';
import { AuditAction, recordAudit, recordAuditSafe } from '../audit/audit.service.js';
import type { AuthSuccess, DeviceInfo } from './auth.schemas.js';
import { attributionEventProperties, attributionToStore, type SignupAttribution } from './signup-attribution.js';
import type { GoogleProfile } from './google-identity.js';

/** Tolerância de reenvio para sessões da web (várias abas renovando juntas). */
export const WEB_REUSE_GRACE_SECONDS = 20;

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

interface IssueSessionInput {
  userId: string;
  deviceId: string | null;
  meta: RequestMeta;
}

/** Último registro de "login bloqueado" por (conta, IP), para gravar no máximo um por minuto. */
const blockedRecordedAt = new Map<string, number>();

function shouldRecordBlocked(userId: string, ip: string): boolean {
  const key = `${userId}|${ip}`;
  const now = Date.now();
  const last = blockedRecordedAt.get(key);
  if (last !== undefined && now - last < 60_000) return false;
  if (blockedRecordedAt.size > 10_000) blockedRecordedAt.clear();
  blockedRecordedAt.set(key, now);
  return true;
}

export class AuthService {
  constructor(private readonly services: AppServices) {}

  private get db() {
    return this.services.db;
  }

  private get env() {
    return this.services.env;
  }

  // -------------------------------------------------------------------------
  // Cadastro e login
  // -------------------------------------------------------------------------

  /** Limite por e-mail (cadastro, reenvio): `EMAIL_ACTION_MAX_PER_HOUR` por hora. */
  private limitEmailAction(scope: string, email: string): void {
    const retryAfterSeconds = this.services.throttle.hit(scope, email.toLowerCase(), this.env.EMAIL_ACTION_MAX_PER_HOUR, 3600);
    if (retryAfterSeconds > 0) {
      throw new AppError(429, ErrorCode.RATE_LIMITED, 'Muitas tentativas com este e-mail. Tente novamente mais tarde.', { extra: { retryAfterSeconds } });
    }
  }

  async register(
    input: { email: string; password: string; name: string; device?: DeviceInfo; attribution?: SignupAttribution },
    meta: RequestMeta,
  ): Promise<AuthSuccess> {
    // Além do limite por IP: o mesmo e-mail não pode ser testado em sequência
    // (o 409 de "e-mail em uso" revelaria contas a quem varre endereços).
    this.limitEmailAction('register', input.email);

    const policy = checkPasswordPolicy(input.password, input.email);
    if (!policy.valid) {
      throw new AppError(400, ErrorCode.AUTH_WEAK_PASSWORD, 'Senha não atende à política.', {
        details: policy.problems.map((message) => ({ field: 'password', message })),
      });
    }

    const passwordHash = await hashPassword(input.password);
    const attribution = attributionToStore(input.attribution, new Date());

    const created = await this.db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.email}) = ${input.email}`, isNull(users.deletedAt)))
        .limit(1);

      if (existing.length > 0) {
        throw conflict(ErrorCode.AUTH_EMAIL_IN_USE, 'Já existe uma conta com este e-mail.', {
          details: [{ field: 'email', message: 'Já existe uma conta com este e-mail.' }],
        });
      }

      const inserted = await tx
        .insert(users)
        .values({ email: input.email, name: input.name, passwordHash, signupAttribution: attribution })
        .returning();

      const user = inserted[0];
      if (!user) throw new Error('Falha ao criar usuário');

      const deviceId = input.device ? await this.upsertDevice(tx, user.id, input.device, meta) : null;
      const session = await this.issueSession(tx, { userId: user.id, deviceId, meta });

      await recordAudit(tx, {
        actorUserId: user.id,
        actorDeviceId: deviceId,
        action: AuditAction.USER_REGISTERED,
        entityType: 'user',
        entityId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      const verificationToken = await this.sendEmailVerification(tx, user.id, user.email);

      return {
        auth: await this.buildAuthSuccess(user, session, deviceId),
        email: user.email,
        verificationToken,
      };
    });

    // Fora da transação: se o Resend travar, o cadastro já está gravado e a
    // API ainda responde. Esperar o provedor com a transação aberta deixava
    // o app em loading infinito.
    await this.deliverVerificationEmail(created.email, created.verificationToken);
    await trackServerEvent(this.services, {
      name: 'user.registered',
      userId: created.auth.user.id,
      deviceId: created.auth.deviceId,
      properties: { origin: 'direto', platform: input.device?.platform ?? null, ...attributionEventProperties(attribution) },
    });
    return created.auth;
  }

  /**
   * Cria a conta de quem chegou por convite, dentro da transação que aceita o
   * convite.
   *
   * Conta e participação na empresa precisam nascer juntas: uma conta criada
   * sem o vínculo deixaria a pessoa autenticada e sem acesso a nada, com o
   * convite já gasto e nenhuma forma de tentar de novo.
   *
   * Com o link do e-mail, o endereço já entra verificado: pedir uma segunda
   * confirmação pelo mesmo canal não prova nada de novo. Com o link copiado
   * pelo dono (`emailProven: false`), ele só mostra que o dono o repassou, e a
   * confirmação vai por e-mail como em qualquer cadastro.
   */
  async createInvitedUser(
    tx: Transaction,
    input: { email: string; password: string; name: string; emailProven: boolean; device?: DeviceInfo },
    meta: RequestMeta,
  ): Promise<{ auth: AuthSuccess; verificationToken: string | null }> {
    const policy = checkPasswordPolicy(input.password, input.email);
    if (!policy.valid) {
      throw new AppError(400, ErrorCode.AUTH_WEAK_PASSWORD, 'Senha não atende à política.', {
        details: policy.problems.map((message) => ({ field: 'password', message })),
      });
    }

    const passwordHash = await hashPassword(input.password);

    const inserted = await tx
      .insert(users)
      .values({
        email: input.email,
        name: input.name,
        passwordHash,
        emailVerifiedAt: input.emailProven ? new Date() : null,
      })
      .returning();

    const user = inserted[0];
    if (!user) throw new Error('Falha ao criar usuário convidado');

    const deviceId = input.device ? await this.upsertDevice(tx, user.id, input.device, meta) : null;
    const issued = await this.issueSession(tx, { userId: user.id, deviceId, meta });

    await recordAudit(tx, {
      actorUserId: user.id,
      actorDeviceId: deviceId,
      action: AuditAction.USER_REGISTERED,
      entityType: 'user',
      entityId: user.id,
      metadata: { origem: 'convite' },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      auth: await this.buildAuthSuccess(user, issued, deviceId),
      verificationToken: input.emailProven ? null : await this.sendEmailVerification(tx, user.id, user.email),
    };
  }

  async login(
    input: { email: string; password: string; device?: DeviceInfo },
    meta: RequestMeta,
  ): Promise<AuthSuccess> {
    const found = await this.db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${input.email}`, isNull(users.deletedAt)))
      .limit(1);

    const user = found[0];
    const ip = clientKey(meta.ipAddress);

    // Bloqueio por (e-mail, IP), conferido antes de tudo e igual para conta
    // existente ou não: o 429 não revela se o e-mail tem conta.
    const retryAfterSeconds = this.services.throttle.retryAfter('login', input.email, ip);
    if (retryAfterSeconds > 0) {
      // Tentativa durante o bloqueio: fica na trilha da conta (se existe),
      // uma vez por minuto por IP, para quem insiste não encher a auditoria.
      if (user && shouldRecordBlocked(user.id, ip)) {
        await recordAuditSafe(this.db, {
          actorUserId: user.id,
          action: AuditAction.USER_LOGIN_BLOCKED,
          entityType: 'user',
          entityId: user.id,
          metadata: { retryAfterSeconds },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }
      throw new AppError(429, ErrorCode.AUTH_ACCOUNT_LOCKED, 'Muitas tentativas. Tente novamente mais tarde.', { extra: { retryAfterSeconds } });
    }

    // Conta inexistente gasta o mesmo tempo de CPU de uma verificação real,
    // e devolve a mesma mensagem, para não permitir enumerar e-mails.
    if (!user) {
      await verifyPasswordDummy(input.password);
      this.services.throttle.fail('login', input.email, ip);
      throw unauthorized(ErrorCode.AUTH_INVALID_CREDENTIALS, 'E-mail ou senha incorretos.');
    }

    // Conta sem senha (criada com o Google): mesma resposta e mesmo custo de
    // uma senha errada, para não revelar como a conta foi criada.
    const passwordOk = user.passwordHash ? await verifyPassword(user.passwordHash, input.password) : (await verifyPasswordDummy(input.password), false);
    if (!passwordOk) {
      const lockSeconds = this.services.throttle.fail('login', input.email, ip);
      await this.registerFailedLogin(user.id, user.failedLoginAttempts + 1, lockSeconds, meta);
      throw unauthorized(ErrorCode.AUTH_INVALID_CREDENTIALS, 'E-mail ou senha incorretos.');
    }

    // Depois da senha: quem não a sabe não descobre que a conta existe e está suspensa.
    if (user.status === 'suspended') {
      await this.recordLoginDenied(user.id, 'conta_suspensa', meta);
      throw new AppError(403, ErrorCode.AUTH_ACCOUNT_SUSPENDED, ACCOUNT_SUSPENDED_MESSAGE);
    }
    this.services.throttle.succeed('login', input.email, ip);

    // Só depois da senha conferida, para não revelar o estado da conta a quem
    // não é o dono. Sem esta recusa o login "funcionava" e toda chamada
    // seguinte voltava 401, sem explicação para a pessoa.
    if (user.status === 'pending_deletion') {
      await this.recordLoginDenied(user.id, 'exclusao_pendente', meta);
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_DELETION_PENDING,
        'A exclusão desta conta foi solicitada. Para recuperá-la dentro do prazo, fale com o suporte.',
      );
    }

    const result = await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ failedLoginAttempts: 0, lockedUntil: null })
        .where(eq(users.id, user.id));

      const deviceId = input.device ? await this.upsertDevice(tx, user.id, input.device, meta) : null;
      const session = await this.issueSession(tx, { userId: user.id, deviceId, meta });

      await recordAudit(tx, {
        actorUserId: user.id,
        actorDeviceId: deviceId,
        action: AuditAction.USER_LOGGED_IN,
        entityType: 'user',
        entityId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return this.buildAuthSuccess(user, session, deviceId);
    });

    await trackServerEvent(this.services, {
      name: 'user.logged_in',
      userId: user.id,
      deviceId: result.deviceId,
      properties: { platform: input.device?.platform ?? null },
    });
    return result;
  }

  // -------------------------------------------------------------------------
  // Continuar com o Google (web)
  // -------------------------------------------------------------------------

  /**
   * Entra, cria a conta ou liga o Google a uma conta existente, a partir do
   * perfil já verificado (`google-identity.ts`). Sem duplicar contas:
   *
   * 1. Conta Google já ligada → entra nessa conta.
   * 2. Senão, conta viva com o mesmo e-mail → liga o Google a ela e entra
   *    (o Google garantiu que o e-mail é da pessoa; o e-mail fica confirmado).
   *    `signup_method` continua o original.
   * 3. Senão, cria a conta sem senha, com o e-mail já confirmado e
   *    `signup_method = 'google'`.
   *
   * Duas entradas simultâneas da mesma conta Google na primeira vez: as
   * restrições únicas do banco barram a segunda, que tenta de novo e cai no
   * caso 1 ou 2.
   */
  async loginWithGoogle(
    profile: GoogleProfile,
    input: { device?: DeviceInfo; attribution?: SignupAttribution },
    meta: RequestMeta,
  ): Promise<{ auth: AuthSuccess; isNew: boolean; linked: boolean }> {
    // E-mail sempre em minúsculas: é como a unicidade de `users` compara.
    const normalized = { ...profile, email: profile.email.trim().toLowerCase() };
    try {
      return await this.googleOnce(normalized, input, meta);
    } catch (error) {
      if (isUniqueViolation(error)) return this.googleOnce(normalized, input, meta);
      throw error;
    }
  }

  private async googleOnce(
    profile: GoogleProfile,
    input: { device?: DeviceInfo; attribution?: SignupAttribution },
    meta: RequestMeta,
  ): Promise<{ auth: AuthSuccess; isNew: boolean; linked: boolean }> {
    const attribution = attributionToStore(input.attribution, new Date());
    const outcome = await this.db.transaction(async (tx) => {
      const byIdentity = await tx.execute<{ id: string }>(sql`
        SELECT u.id FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.provider = 'google' AND i.provider_user_id = ${profile.sub} AND u.deleted_at IS NULL
        LIMIT 1
      `);
      let userId = byIdentity.rows[0]?.id ?? null;
      let isNew = false;
      let linked = false;

      if (!userId) {
        const byEmail = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(sql`lower(${users.email}) = ${profile.email}`, isNull(users.deletedAt)))
          .limit(1);
        userId = byEmail[0]?.id ?? null;
        if (userId) {
          linked = true;
        } else {
          const inserted = await tx
            .insert(users)
            .values({
              email: profile.email,
              name: profile.name,
              passwordHash: null,
              signupMethod: 'google',
              emailVerifiedAt: new Date(),
              signupAttribution: attribution,
            })
            .returning({ id: users.id });
          userId = inserted[0]!.id;
          isNew = true;
        }
        // Vínculo de conta já excluída não pode prender a conta Google.
        await tx.execute(sql`
          DELETE FROM user_identities i USING users u
          WHERE i.user_id = u.id AND u.deleted_at IS NOT NULL AND i.provider = 'google' AND i.provider_user_id = ${profile.sub}
        `);
        // Liga a conta Google. Se esta conta já tinha outra conta Google com o
        // mesmo e-mail (conta Google recriada), passa a valer a atual.
        await tx.execute(sql`
          INSERT INTO user_identities (user_id, provider, provider_user_id, email)
          VALUES (${userId}, 'google', ${profile.sub}, ${profile.email})
          ON CONFLICT (user_id, provider) DO UPDATE SET provider_user_id = EXCLUDED.provider_user_id, email = EXCLUDED.email, last_login_at = now()
        `);
        if (linked) {
          await tx.update(users).set({ emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, now())` }).where(eq(users.id, userId));
          await recordAudit(tx, {
            actorUserId: userId,
            action: AuditAction.USER_GOOGLE_LINKED,
            entityType: 'user',
            entityId: userId,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });
        }
      } else {
        await tx.execute(sql`
          UPDATE user_identities SET last_login_at = now(), email = ${profile.email}
          WHERE provider = 'google' AND provider_user_id = ${profile.sub}
        `);
      }

      const found = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
      const user = found[0]!;
      return { user, isNew, linked };
    });

    const { user, isNew, linked } = outcome;
    if (user.status === 'suspended') {
      await this.recordLoginDenied(user.id, 'conta_suspensa', meta);
      throw new AppError(403, ErrorCode.AUTH_ACCOUNT_SUSPENDED, ACCOUNT_SUSPENDED_MESSAGE);
    }
    if (user.status === 'pending_deletion') {
      await this.recordLoginDenied(user.id, 'exclusao_pendente', meta);
      throw new AppError(
        403,
        ErrorCode.AUTH_ACCOUNT_DELETION_PENDING,
        'A exclusão desta conta foi solicitada. Para recuperá-la dentro do prazo, fale com o suporte.',
      );
    }

    const auth = await this.db.transaction(async (tx) => {
      await tx.update(users).set({ failedLoginAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id));
      const deviceId = input.device ? await this.upsertDevice(tx, user.id, input.device, meta) : null;
      const session = await this.issueSession(tx, { userId: user.id, deviceId, meta });
      await recordAudit(tx, {
        actorUserId: user.id,
        actorDeviceId: deviceId,
        action: isNew ? AuditAction.USER_REGISTERED : AuditAction.USER_LOGGED_IN,
        entityType: 'user',
        entityId: user.id,
        metadata: { method: 'google' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      return this.buildAuthSuccess(user, session, deviceId);
    });

    const platform = input.device?.platform ?? null;
    if (isNew) {
      await trackServerEvent(this.services, {
        name: 'user.registered',
        userId: user.id,
        deviceId: auth.deviceId,
        properties: { origin: 'direto', platform, method: 'google', ...attributionEventProperties(attribution) },
      });
    } else {
      await trackServerEvent(this.services, { name: 'user.logged_in', userId: user.id, deviceId: auth.deviceId, properties: { platform, method: 'google', linked } });
    }
    return { auth, isNew, linked };
  }

  // -------------------------------------------------------------------------
  // Abrir a web já conectado (a partir do app)
  // -------------------------------------------------------------------------

  /**
   * Código de uso único que o app passa para o navegador. Vale 2 minutos e
   * uma vez: o navegador o troca por uma sessão própria, e a sessão do app
   * continua como está. Só o hash é guardado.
   */
  async createWebHandoff(userId: string, meta: RequestMeta): Promise<{ code: string; expiresIn: number }> {
    const code = generateToken();
    const expiresIn = 120;
    // Faxina dos códigos vencidos desta pessoa: a tabela não cresce sem limite.
    await this.db
      .delete(webHandoffTokens)
      .where(and(eq(webHandoffTokens.userId, userId), sql`${webHandoffTokens.expiresAt} < now() - interval '1 hour'`));
    await this.db.insert(webHandoffTokens).values({
      userId,
      tokenHash: hashToken(code),
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      requestedIp: meta.ipAddress,
    });
    await recordAuditSafe(this.db, {
      actorUserId: userId,
      action: AuditAction.USER_WEB_HANDOFF_CREATED,
      entityType: 'user',
      entityId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { code, expiresIn };
  }

  async redeemWebHandoff(code: string, device: DeviceInfo | undefined, meta: RequestMeta): Promise<AuthSuccess> {
    const invalid = () => unauthorized(ErrorCode.AUTH_REQUIRED, 'Este link de acesso expirou. Abra a versão web de novo pelo app.');
    const result = await this.db.transaction(async (tx) => {
      // UPDATE ... RETURNING: duas abas com o mesmo código não ganham as duas.
      const [token] = await tx
        .update(webHandoffTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(webHandoffTokens.tokenHash, hashToken(code)),
            isNull(webHandoffTokens.usedAt),
            sql`${webHandoffTokens.expiresAt} > now()`,
          ),
        )
        .returning({ userId: webHandoffTokens.userId });
      if (!token) throw invalid();

      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, token.userId), isNull(users.deletedAt)))
        .limit(1);
      if (!user || user.status !== 'active') throw invalid();

      const deviceId = device ? await this.upsertDevice(tx, user.id, { ...device, platform: 'web' }, meta) : null;
      const session = await this.issueSession(tx, { userId: user.id, deviceId, meta });
      await recordAudit(tx, {
        actorUserId: user.id,
        actorDeviceId: deviceId,
        action: AuditAction.USER_LOGGED_IN,
        entityType: 'user',
        entityId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { via: 'app' },
      });
      return this.buildAuthSuccess(user, session, deviceId);
    });
    await trackServerEvent(this.services, {
      name: 'user.logged_in',
      userId: result.user.id,
      deviceId: result.deviceId,
      properties: { platform: 'web', via: 'app' },
    });
    return result;
  }

  /**
   * Conta e audita o erro de senha. O bloqueio em si é do freio por
   * (e-mail, IP) em `services.throttle` (ver login-throttle.ts): um bloqueio
   * gravado na conta deixaria qualquer pessoa trancar a conta de outra.
   * Roda fora da transação de login porque precisa persistir mesmo quando a
   * requisição termina em erro.
   */
  /** Senha certa, acesso recusado pelo estado da conta (suspensa, exclusão pendente). */
  private async recordLoginDenied(userId: string, reason: string, meta: RequestMeta): Promise<void> {
    await recordAuditSafe(this.db, {
      actorUserId: userId,
      action: AuditAction.USER_LOGIN_DENIED,
      entityType: 'user',
      entityId: userId,
      metadata: { reason },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  private async registerFailedLogin(
    userId: string,
    attempts: number,
    lockSeconds: number,
    meta: RequestMeta,
  ): Promise<void> {
    const lockedUntil = lockSeconds > 0 ? new Date(Date.now() + lockSeconds * 1000) : null;

    await this.db
      .update(users)
      .set({ failedLoginAttempts: attempts })
      .where(eq(users.id, userId));

    await recordAuditSafe(this.db, {
      actorUserId: userId,
      action: lockedUntil ? AuditAction.USER_ACCOUNT_LOCKED : AuditAction.USER_LOGIN_FAILED,
      entityType: 'user',
      entityId: userId,
      metadata: { attempts, lockedUntil: lockedUntil?.toISOString() ?? null },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  // -------------------------------------------------------------------------
  // Refresh com rotação e detecção de reuso
  // -------------------------------------------------------------------------

  /**
   * Cada refresh consome o token apresentado e emite um novo.
   *
   * Se um token já consumido reaparecer, assumimos que foi roubado: quem tem
   * o token legítimo é quem o usou primeiro, então revogamos a sessão inteira
   * e obrigamos um novo login.
   *
   * Com uma exceção, que custou caro para descobrir: **a resposta pode ter se
   * perdido no caminho**. No celular isso é rotina — a rede oscila, o gateway
   * devolve 504 — e aí o aparelho repete o mesmo token sem nunca ter recebido
   * o substituto. Tratar isso como roubo derrubava a sessão de quem não fez
   * nada: 47 vezes, em 38 contas diferentes, antes de alguém reclamar
   * ("a conta está deslogando sozinha", solicitação #1012).
   *
   * Por isso, dentro de {@code reuseGraceSeconds} do primeiro uso, e **só
   * enquanto o substituto ainda não tiver sido usado** (se foi, o cliente
   * seguiu em frente e o token velho não tem motivo para voltar), a
   * apresentação repetida ganha uma rotação nova em vez de revogação. Passada
   * a janela, ou com a cadeia já adiante, volta a valer a regra dura.
   */
  async refresh(
    presentedToken: string,
    meta: RequestMeta,
    options: { reuseGraceSeconds?: number } = {},
  ): Promise<AuthSuccess> {
    const tokenHash = hashToken(presentedToken);

    // A revogação por reuso precisa ser confirmada no banco, e lançar o erro
    // de dentro da transação faria rollback justamente dela. Por isso o caso
    // de reuso volta como resultado e o erro é lançado depois do commit.
    const outcome = await this.db.transaction(
      async (tx): Promise<{ reuse: true } | { reuse: false; value: AuthSuccess }> => {
        const rows = await tx
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, tokenHash))
          .limit(1)
          .for('update');

        const stored = rows[0];
        if (!stored) {
          throw unauthorized(ErrorCode.AUTH_TOKEN_INVALID, 'Sua sessão não vale mais. Entre de novo.');
        }

        if (stored.usedAt) {
          const sessaoRows = await tx
            .select({ revokedAt: sessions.revokedAt, expiresAt: sessions.expiresAt, platform: devices.platform })
            .from(sessions)
            .leftJoin(devices, eq(devices.id, sessions.deviceId))
            .where(eq(sessions.id, stored.sessionId))
            .limit(1);
          const sessao = sessaoRows[0];

          // Sessão já encerrada (logout, troca de senha, "sair de todos") ou
          // vencida: o token velho voltando não é roubo de nada vivo. Responder
          // "reuso detectado" aqui sujava a métrica de quedas e dava o motivo
          // errado ao app.
          if (!sessao || sessao.revokedAt) {
            throw unauthorized(ErrorCode.AUTH_SESSION_REVOKED, 'Sessão encerrada. Faça login novamente.');
          }
          if (sessao.expiresAt.getTime() <= Date.now()) {
            throw unauthorized(ErrorCode.AUTH_TOKEN_EXPIRED, 'Sua sessão terminou. Entre de novo.');
          }

          // A janela longa é para aparelho, não para a rota: um cookie da web
          // mandado para /v1/auth/refresh não ganha 7 dias de tolerância.
          const daWeb = !sessao.platform || sessao.platform === 'web';
          const pedida = options.reuseGraceSeconds ?? 0;
          const grace = daWeb ? Math.min(pedida, WEB_REUSE_GRACE_SECONDS) : pedida;
          const dentroDaJanela = grace > 0 && Date.now() - stored.usedAt.getTime() < grace * 1000;

          if (dentroDaJanela) {
            // O substituto já foi usado? Então o cliente recebeu a resposta e
            // seguiu: o token velho reaparecendo agora não é resposta perdida.
            // Travado para não correr com o uso do substituto no mesmo instante.
            const substituto = stored.replacedBy
              ? await tx
                  .select({ usedAt: refreshTokens.usedAt })
                  .from(refreshTokens)
                  .where(eq(refreshTokens.id, stored.replacedBy))
                  .limit(1)
                  .for('update')
              : [];
            const cadeiaIntacta = substituto.length === 0 || substituto[0]?.usedAt === null;
            if (cadeiaIntacta) {
              // O token reapresentado passa a apontar para o par novo. Sem isso
              // ele continuava apontando para um substituto que nunca seria
              // usado, e a "cadeia intacta" valia para sempre: quem tivesse o
              // token velho geraria ramos novos por 7 dias sem disparar nada.
              //
              // O substituto anterior: no aparelho (um cliente só), quem
              // reapresenta o token velho nunca recebeu o substituto, então ele
              // é superado — fica marcado como usado e apontando para o novo, e
              // reaparecer cai nesta mesma regra. Sempre resta um ramo vivo só.
              // Na web ele continua valendo: o token velho pode vir de outra
              // aba enquanto a primeira usa o substituto (regressão do #170).
              const recuperado = await this.rotacionar(tx, stored.sessionId, meta, {
                recuperado: true,
                reencadear: stored.id,
                superar: daWeb ? undefined : (stored.replacedBy ?? undefined),
              });
              if (recuperado) {
                return { reuse: false, value: recuperado };
              }
            }
          }

          const owner = await tx
            .select({ userId: sessions.userId })
            .from(sessions)
            .where(eq(sessions.id, stored.sessionId))
            .limit(1);

          await tx
            .update(sessions)
            .set({ revokedAt: new Date(), revokedReason: 'token_reuse_detected' })
            .where(and(eq(sessions.id, stored.sessionId), isNull(sessions.revokedAt)));

          await recordAudit(tx, {
            actorUserId: owner[0]?.userId ?? null,
            action: AuditAction.USER_TOKEN_REUSE_DETECTED,
            entityType: 'session',
            entityId: stored.sessionId,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });

          return { reuse: true };
        }

        if (stored.expiresAt.getTime() <= Date.now()) {
          throw unauthorized(ErrorCode.AUTH_TOKEN_EXPIRED, 'Sua sessão terminou. Entre de novo.');
        }

        const rotacionado = await this.rotacionar(tx, stored.sessionId, meta, { consumir: stored.id });
        if (!rotacionado) {
          // `rotacionar` só devolve nulo quando a sessão não serve mais; o
          // motivo exato (suspensa, revogada, conta sumida) vem de lá.
          throw unauthorized(ErrorCode.AUTH_SESSION_REVOKED, 'Sessão encerrada. Faça login novamente.');
        }
        return { reuse: false, value: rotacionado };
      },
    );

    if (outcome.reuse) {
      throw unauthorized(
        ErrorCode.AUTH_TOKEN_REUSE_DETECTED,
        'Este token já foi utilizado. Por segurança, a sessão foi encerrada.',
      );
    }

    return outcome.value;
  }

  /**
   * Emite um refresh token novo para a sessão e devolve a sessão renovada.
   *
   * É o miolo do refresh, usado pelos dois caminhos: a rotação normal (que
   * consome o token apresentado) e a recuperação de uma resposta perdida
   * (que não consome nada — o token apresentado já estava consumido).
   *
   * Devolve `null` quando a sessão não serve mais; quando o problema é a
   * conta (suspensa, apagada), o erro sai daqui, porque a pessoa precisa
   * saber que foi bloqueio, e não "sessão expirada".
   */
  private async rotacionar(
    tx: Transaction,
    sessionId: string,
    meta: RequestMeta,
    options: { consumir?: string; recuperado?: boolean; reencadear?: string; superar?: string } = {},
  ): Promise<AuthSuccess | null> {
    const sessionRows = await tx.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    const session = sessionRows[0];
    const userRows = session ? await tx.select().from(users).where(eq(users.id, session.userId)).limit(1) : [];
    const user = userRows[0];

    // Bloquear a conta encerra as sessões: quem estava logado fica sabendo
    // que foi o bloqueio, e não que a sessão "expirou".
    if (user && !user.deletedAt && user.status === 'suspended') {
      throw unauthorized(ErrorCode.AUTH_ACCOUNT_SUSPENDED, ACCOUNT_SUSPENDED_MESSAGE);
    }
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    if (!user || user.deletedAt || user.status !== 'active') {
      throw unauthorized(ErrorCode.AUTH_SESSION_REVOKED, 'Conta indisponível.');
    }

    // Validade deslizante: cada renovação empurra o fim da sessão para
    // REFRESH_TOKEN_TTL_DAYS a partir de agora. Com o prazo fixo no login,
    // todo aparelho em uso diário era deslogado no 60º dia, em segundo plano,
    // e parava de sincronizar sem avisar. Quem fica 60 dias sem abrir o app
    // continua precisando entrar de novo.
    const novaValidade = addDays(new Date(), this.env.REFRESH_TOKEN_TTL_DAYS);
    const validade = novaValidade.getTime() > session.expiresAt.getTime() ? novaValidade : session.expiresAt;

    const newToken = generateToken();
    const inserted = await tx
      .insert(refreshTokens)
      .values({
        sessionId: session.id,
        tokenHash: hashToken(newToken),
        expiresAt: validade,
      })
      .returning();

    const newRow = inserted[0];
    if (!newRow) throw new Error('Falha ao rotacionar refresh token');

    if (options.consumir) {
      await tx
        .update(refreshTokens)
        .set({ usedAt: new Date(), replacedBy: newRow.id })
        .where(eq(refreshTokens.id, options.consumir));
    }

    if (options.reencadear) {
      await tx.update(refreshTokens).set({ replacedBy: newRow.id }).where(eq(refreshTokens.id, options.reencadear));
    }
    if (options.superar) {
      await tx
        .update(refreshTokens)
        .set({ usedAt: new Date(), replacedBy: newRow.id })
        .where(and(eq(refreshTokens.id, options.superar), isNull(refreshTokens.usedAt)));
    }

    await tx
      .update(sessions)
      .set({ lastUsedAt: new Date(), expiresAt: validade })
      .where(eq(sessions.id, session.id));
    session.expiresAt = validade;

    if (session.deviceId) {
      await tx.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, session.deviceId));
    }

    if (options.recuperado) {
      // Fica na auditoria para dar para medir quantas sessões o reenvio
      // salvou — e para notar se um dia o número disparar, que seria sinal
      // de outra coisa acontecendo.
      await recordAudit(tx, {
        actorUserId: user.id,
        action: AuditAction.USER_TOKEN_REFRESH_RECOVERED,
        entityType: 'session',
        entityId: session.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    const access = await this.services.tokens.signAccessToken({
      sub: user.id,
      sid: session.id,
      ver: user.permissionVersion,
      ...(session.deviceId ? { did: session.deviceId } : {}),
    });

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: newToken,
      refreshExpiresAt: session.expiresAt.toISOString(),
      sessionId: session.id,
      deviceId: session.deviceId,
      user: this.publicUser(user),
    };
  }

  // -------------------------------------------------------------------------
  // Logout
  // -------------------------------------------------------------------------

  async logout(sessionId: string, userId: string, meta: RequestMeta): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'logout' })
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      await recordAudit(tx, {
        actorUserId: userId,
        action: AuditAction.USER_LOGGED_OUT,
        entityType: 'session',
        entityId: sessionId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  /**
   * Encerra a sessão a partir do refresh token (sessão web, em que o
   * navegador pode não ter mais um access token válido na hora de sair).
   */
  async logoutByRefreshToken(presentedToken: string, meta: RequestMeta): Promise<void> {
    const rows = await this.db
      .select({ sessionId: refreshTokens.sessionId, userId: sessions.userId })
      .from(refreshTokens)
      .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
      .where(eq(refreshTokens.tokenHash, hashToken(presentedToken)))
      .limit(1);
    const found = rows[0];
    if (!found) return;
    await this.logout(found.sessionId, found.userId, meta);
  }

  async logoutAll(
    userId: string,
    options: { exceptSessionId?: string; reason?: string } = {},
    meta: RequestMeta = { ipAddress: null, userAgent: null },
  ): Promise<number> {
    return this.db.transaction(async (tx) => {
      const revoked = await revokeUserSessions(tx, userId, {
        ...(options.exceptSessionId ? { exceptSessionId: options.exceptSessionId } : {}),
        reason: options.reason ?? 'logout_all',
      });

      await recordAudit(tx, {
        actorUserId: userId,
        action: AuditAction.USER_LOGGED_OUT_ALL,
        entityType: 'user',
        entityId: userId,
        metadata: { revokedSessions: revoked },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return revoked;
    });
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: 'logout' })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  // -------------------------------------------------------------------------
  // Senha
  // -------------------------------------------------------------------------

  /**
   * Sempre responde sucesso, exista ou não a conta. Revelar que um e-mail não
   * está cadastrado transformaria este endpoint num verificador de contas.
   */
  async requestPasswordReset(email: string, meta: RequestMeta): Promise<void> {
    // Sem erro visível: a resposta é a mesma com ou sem conta. Passou do
    // limite por e-mail, só não manda outro link.
    if (this.services.throttle.hit('reset', email, this.env.EMAIL_ACTION_MAX_PER_HOUR, 3600) > 0) return;
    const found = await this.db
      .select({ id: users.id, email: users.email, name: users.name, passwordHash: users.passwordHash })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email}`, isNull(users.deletedAt)))
      .limit(1);

    const user = found[0];
    if (!user) return;
    const googleOnly = user.passwordHash === null;

    const token = generateToken();
    const expiresAt = addMinutes(new Date(), this.env.PASSWORD_RESET_TTL_MINUTES);

    await this.db.transaction(async (tx) => {
      // Invalida pedidos anteriores: só o link mais recente funciona.
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));

      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
        requestedIp: meta.ipAddress,
      });

      await recordAudit(tx, {
        actorUserId: user.id,
        action: AuditAction.USER_PASSWORD_RESET_REQUESTED,
        entityType: 'user',
        entityId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });

    // Provedor fora do ar não vira erro: além de não ajudar, a diferença de
    // resposta diria a qualquer um que aquele e-mail tem conta.
    try {
      await this.services.mailer.send({
        to: user.email,
        kind: 'password_reset',
        subject: googleOnly ? 'Sua conta usa o Google para entrar - Estoque Simples' : 'Redefinição de senha - Estoque Simples',
        text:
          `Olá, ${user.name}.\n\n` +
          (googleOnly
            ? 'Sua conta do Estoque Simples foi criada com o Google e ainda não tem senha. Para entrar, toque em "Continuar com o Google" na tela de entrada.\n\n' +
              `Se preferir entrar também com e-mail e senha (por exemplo, no aplicativo Android), crie uma senha com o código abaixo. Ele vale por ${this.env.PASSWORD_RESET_TTL_MINUTES} minutos e só pode ser usado uma vez.\n\n`
            : `Use o código abaixo para redefinir sua senha. Ele vale por ${this.env.PASSWORD_RESET_TTL_MINUTES} minutos e só pode ser usado uma vez.\n\n`) +
          `${token}\n\n` +
          webLink(this.env.WEB_APP_URL, `/redefinir-senha?token=${encodeURIComponent(token)}`, 'Ou redefina pelo navegador') +
          'Se você não pediu isso, ignore este e-mail: sua senha continua a mesma.',
      });
    } catch (error) {
      this.services.logger?.error({ err: error }, 'o e-mail de redefinição de senha não saiu');
    }
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<void> {
    const tokenHash = hashToken(token);

    const policyUser = await this.db
      .select({ email: users.email })
      .from(passwordResetTokens)
      .innerJoin(users, eq(users.id, passwordResetTokens.userId))
      .where(eq(passwordResetTokens.tokenHash, tokenHash))
      .limit(1);

    const policy = checkPasswordPolicy(newPassword, policyUser[0]?.email);
    if (!policy.valid) {
      throw new AppError(400, ErrorCode.AUTH_WEAK_PASSWORD, 'Senha não atende à política.', {
        details: policy.problems.map((message) => ({ field: 'newPassword', message })),
      });
    }

    const passwordHash = await hashPassword(newPassword);

    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .limit(1)
        .for('update');

      const stored = rows[0];
      if (!stored || stored.usedAt || stored.expiresAt.getTime() <= Date.now()) {
        throw badRequest(ErrorCode.AUTH_TOKEN_INVALID, 'Link de redefinição inválido ou expirado.');
      }

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(eq(passwordResetTokens.id, stored.id));

      // Incrementar permission_version invalida todo access token já emitido.
      // O link chegou ao e-mail e foi usado (token único, válido por 30 min):
      // isso prova a posse do endereço, então confirma o e-mail de quem não
      // tinha confirmado.
      await tx
        .update(users)
        .set({
          passwordHash,
          permissionVersion: sql`${users.permissionVersion} + 1`,
          failedLoginAttempts: 0,
          lockedUntil: null,
          emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, now())`,
        })
        .where(eq(users.id, stored.userId));

      await revokeUserSessions(tx, stored.userId, { reason: 'password_changed' });

      await recordAudit(tx, {
        actorUserId: stored.userId,
        action: AuditAction.USER_PASSWORD_RESET_COMPLETED,
        entityType: 'user',
        entityId: stored.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  async changePassword(
    userId: string,
    currentSessionId: string,
    input: { currentPassword: string; newPassword: string; revokeOtherSessions: boolean },
    meta: RequestMeta,
  ): Promise<void> {
    const found = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const user = found[0];
    if (!user) throw unauthorized(ErrorCode.AUTH_REQUIRED, 'Sessão inválida.');

    // Conta sem senha (criada com o Google): a sessão aberta basta para criar a primeira.
    if (user.passwordHash) {
      const ok = await verifyPassword(user.passwordHash, input.currentPassword);
      if (!ok) {
        throw unauthorized(ErrorCode.AUTH_INVALID_CREDENTIALS, 'Senha atual incorreta.');
      }
    }

    const policy = checkPasswordPolicy(input.newPassword, user.email);
    if (!policy.valid) {
      throw new AppError(400, ErrorCode.AUTH_WEAK_PASSWORD, 'Senha não atende à política.', {
        details: policy.problems.map((message) => ({ field: 'newPassword', message })),
      });
    }

    const passwordHash = await hashPassword(input.newPassword);

    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));

      if (input.revokeOtherSessions) {
        await revokeUserSessions(tx, userId, {
          exceptSessionId: currentSessionId,
          reason: 'password_changed',
        });
      }

      await recordAudit(tx, {
        actorUserId: userId,
        action: AuditAction.USER_PASSWORD_CHANGED,
        entityType: 'user',
        entityId: userId,
        metadata: { revokedOtherSessions: input.revokeOtherSessions },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  // -------------------------------------------------------------------------
  // Verificação de e-mail
  // -------------------------------------------------------------------------

  private async sendEmailVerification(tx: Transaction, userId: string, email: string): Promise<string> {
    const token = generateToken();
    await tx.insert(emailVerificationTokens).values({
      userId,
      email,
      tokenHash: hashToken(token),
      expiresAt: addHours(new Date(), this.env.EMAIL_VERIFICATION_TTL_HOURS),
    });
    return token;
  }

  /**
   * Dispara o e-mail depois que a transação já commitou.
   *
   * Falha de provedor não pode desfazer o cadastro nem segurar a resposta HTTP:
   * o usuário reenvia pela conta. Sem timeout no fetch, um Resend mudo prendia
   * o POST /register até o cliente desistir.
   */
  async deliverVerificationEmail(email: string, token: string): Promise<void> {
    try {
      await this.services.mailer.send({
        to: email,
        kind: 'email_verification',
        subject: 'Confirme seu e-mail - Estoque Simples',
        text:
          'Use o código abaixo para confirmar seu e-mail:\n\n' +
          `${token}\n\n` +
          webLink(this.env.WEB_APP_URL, `/confirmar-email?token=${encodeURIComponent(token)}`, 'Ou confirme pelo navegador') +
          `O código vale por ${this.env.EMAIL_VERIFICATION_TTL_HOURS} horas.`,
      });
    } catch (error) {
      this.services.logger?.error(
        {
          err: error,
          motivo: error instanceof Error ? error.message : String(error),
        },
        'cadastro concluído, mas o e-mail de verificação não saiu',
      );
    }
  }

  async resendEmailVerification(userId: string): Promise<void> {
    const found = await this.db
      .select({ id: users.id, email: users.email, verifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const user = found[0];
    if (!user || user.verifiedAt) return;

    const token = await this.db.transaction(async (tx) => {
      await tx
        .update(emailVerificationTokens)
        .set({ usedAt: new Date() })
        .where(
          and(eq(emailVerificationTokens.userId, user.id), isNull(emailVerificationTokens.usedAt)),
        );
      return this.sendEmailVerification(tx, user.id, user.email);
    });

    await this.deliverVerificationEmail(user.email, token);
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    const tokenHash = hashToken(token);

    const verifiedUserId = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(emailVerificationTokens)
        .where(eq(emailVerificationTokens.tokenHash, tokenHash))
        .limit(1)
        .for('update');

      const stored = rows[0];
      if (!stored || stored.usedAt || stored.expiresAt.getTime() <= Date.now()) {
        throw badRequest(ErrorCode.AUTH_TOKEN_INVALID, 'Código de verificação inválido ou expirado.');
      }

      await tx
        .update(emailVerificationTokens)
        .set({ usedAt: new Date() })
        .where(eq(emailVerificationTokens.id, stored.id));

      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(eq(users.id, stored.userId));

      await recordAudit(tx, {
        actorUserId: stored.userId,
        action: AuditAction.USER_EMAIL_VERIFIED,
        entityType: 'user',
        entityId: stored.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      return stored.userId;
    });

    await trackServerEvent(this.services, { name: 'user.email_verified', userId: verifiedUserId });
  }

  // -------------------------------------------------------------------------
  // Auxiliares
  // -------------------------------------------------------------------------

  private async upsertDevice(
    tx: Transaction,
    userId: string,
    device: DeviceInfo,
    meta: RequestMeta,
  ): Promise<string> {
    const values = {
      userId,
      installId: device.installId,
      platform: device.platform,
      model: device.model ?? null,
      osVersion: device.osVersion ?? null,
      appVersionCode: device.appVersionCode ?? null,
      appVersionName: device.appVersionName ?? null,
      syncProtocolVersion: device.syncProtocolVersion ?? null,
      lastSeenAt: new Date(),
      revokedAt: null,
    };

    const result = await tx
      .insert(devices)
      .values(values)
      .onConflictDoUpdate({
        target: [devices.userId, devices.installId],
        set: {
          model: values.model,
          osVersion: values.osVersion,
          appVersionCode: values.appVersionCode,
          appVersionName: values.appVersionName,
          syncProtocolVersion: values.syncProtocolVersion,
          lastSeenAt: values.lastSeenAt,
          revokedAt: null,
        },
      })
      // xmax = 0: a linha acabou de ser inserida (aparelho novo nesta conta).
      .returning({ id: devices.id, inserted: sql<boolean>`(xmax = 0)` });

    const id = result[0]?.id;
    if (!id) throw new Error('Falha ao registrar dispositivo');
    if (result[0]?.inserted) {
      await recordAudit(tx, {
        actorUserId: userId,
        actorDeviceId: id,
        action: AuditAction.DEVICE_REGISTERED,
        entityType: 'device',
        entityId: id,
        metadata: { platform: device.platform, model: device.model ?? null },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }
    return id;
  }

  private async issueSession(tx: Transaction, input: IssueSessionInput) {
    const expiresAt = addDays(new Date(), this.env.REFRESH_TOKEN_TTL_DAYS);

    const sessionRows = await tx
      .insert(sessions)
      .values({
        userId: input.userId,
        deviceId: input.deviceId,
        userAgent: input.meta.userAgent,
        ipAddress: input.meta.ipAddress,
        expiresAt,
      })
      .returning();

    const session = sessionRows[0];
    if (!session) throw new Error('Falha ao criar sessão');

    const refreshToken = generateToken();
    await tx.insert(refreshTokens).values({
      sessionId: session.id,
      tokenHash: hashToken(refreshToken),
      expiresAt,
    });

    return { session, refreshToken, expiresAt };
  }

  private async buildAuthSuccess(
    user: typeof users.$inferSelect,
    issued: Awaited<ReturnType<AuthService['issueSession']>>,
    deviceId: string | null,
  ): Promise<AuthSuccess> {
    const access = await this.services.tokens.signAccessToken({
      sub: user.id,
      sid: issued.session.id,
      ver: user.permissionVersion,
      ...(deviceId ? { did: deviceId } : {}),
    });

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: issued.refreshToken,
      refreshExpiresAt: issued.expiresAt.toISOString(),
      sessionId: issued.session.id,
      deviceId,
      user: this.publicUser(user),
    };
  }

  private publicUser(user: typeof users.$inferSelect) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerifiedAt !== null,
      createdAt: user.createdAt.toISOString(),
      hasPassword: user.passwordHash !== null,
      signupMethod: user.signupMethod === 'google' ? ('google' as const) : ('email' as const),
    };
  }
}

/**
 * Revoga sessões de um usuário. Exposta fora da classe porque outros módulos
 * precisam dela: remover um membro, mudar o papel dele ou excluir a conta
 * devem derrubar as sessões na mesma transação da mudança.
 */
export async function revokeUserSessions(
  tx: Transaction,
  userId: string,
  options: { exceptSessionId?: string; reason: string },
): Promise<number> {
  const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
  if (options.exceptSessionId) {
    conditions.push(ne(sessions.id, options.exceptSessionId));
  }

  const revoked = await tx
    .update(sessions)
    .set({ revokedAt: new Date(), revokedReason: options.reason })
    .where(and(...conditions))
    .returning({ id: sessions.id });

  return revoked.length;
}

/**
 * Invalida os access tokens já emitidos para um usuário, sem encerrar as
 * sessões: o cliente usa o refresh token e recebe um novo access token com as
 * permissões atualizadas. É o caminho usado quando o papel de um membro muda.
 */
export async function bumpPermissionVersion(tx: Transaction, userId: string): Promise<void> {
  await tx
    .update(users)
    .set({ permissionVersion: sql`${users.permissionVersion} + 1` })
    .where(eq(users.id, userId));
}

/**
 * Linha com o link da aplicação web para a mesma ação do código. O app
 * continua usando o código; a web abre direto pelo link. Sem `WEB_APP_URL`
 * configurado, o e-mail sai como sempre saiu.
 */
export function webLink(baseUrl: string | undefined, path: string, label: string): string {
  return baseUrl ? `${label}: ${baseUrl}${path}\n\n` : '';
}

/** Violação de restrição única do Postgres (23505), também quando embrulhada pelo driver. */
function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    if ((current as { code?: string }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
