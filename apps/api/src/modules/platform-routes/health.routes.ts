import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { appConfig } from '../../platform/db/schema/index.js';
import { hasPendingMigrations } from '../../platform/db/migrate.js';

const startedAt = Date.now();

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { db, dbHandle, env } = app.services;

  /**
   * Identificação mínima: quem abre a URL no navegador não deveria ver um 404
   * e achar que o serviço está fora do ar.
   */
  routes.get(
    '/',
    {
      schema: {
        tags: ['infra'],
        summary: 'Identificação do serviço',
        response: {
          200: z.object({
            service: z.string(),
            docs: z.string(),
            health: z.string(),
            ready: z.string(),
          }),
        },
      },
    },
    async () => ({
      service: 'estoquesimples-api',
      docs: '/docs',
      health: '/health',
      ready: '/ready',
    }),
  );

  /**
   * Nada neste host é para ser indexado: é uma API e o painel de suporte.
   * O painel ainda manda `X-Robots-Tag` e `<meta name="robots">` próprios.
   */
  routes.get('/robots.txt', { schema: { hide: true } }, async (_request, reply) =>
    reply.type('text/plain; charset=utf-8').send('User-agent: *\nDisallow: /\n'),
  );

  /**
   * Liveness: responde sem tocar no banco.
   *
   * Se dependesse do Postgres, uma indisponibilidade momentânea do banco faria
   * o orquestrador reiniciar a API — que é exatamente o que não se quer, já
   * que reiniciar não conserta um banco fora do ar.
   */
  routes.get(
    '/health',
    {
      schema: {
        tags: ['infra'],
        summary: 'Liveness check',
        response: {
          200: z.object({
            status: z.literal('ok'),
            uptimeSeconds: z.number(),
            version: z.string(),
          }),
        },
      },
    },
    async () => ({
      status: 'ok' as const,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      version: process.env['npm_package_version'] ?? '0.1.0',
    }),
  );

  /**
   * Readiness: só reporta pronto se o banco responde e o schema está em dia.
   * Serve migration pendente é a receita para erros de coluna inexistente.
   */
  routes.get(
    '/ready',
    {
      schema: {
        tags: ['infra'],
        summary: 'Readiness check',
        response: {
          200: z.object({
            status: z.literal('ready'),
            checks: z.object({ database: z.boolean(), migrations: z.boolean() }),
          }),
          503: z.object({
            status: z.literal('not_ready'),
            checks: z.object({ database: z.boolean(), migrations: z.boolean() }),
          }),
        },
      },
    },
    async (_request, reply) => {
      let database = false;
      let migrations = false;

      try {
        await db.execute(sql`SELECT 1`);
        database = true;
        migrations = !(await hasPendingMigrations(dbHandle.pool));
      } catch {
        database = false;
      }

      const checks = { database, migrations };
      if (database && migrations) {
        return { status: 'ready' as const, checks };
      }
      return reply.code(503).send({ status: 'not_ready' as const, checks });
    },
  );

  /**
   * Configuração remota consumida pelo app na inicialização.
   *
   * É o botão de emergência do plano: desligar a sincronização aqui pausa o
   * envio em todos os aparelhos sem publicar uma nova versão na loja. O
   * aplicativo continua funcionando normalmente em modo local — a flag nunca
   * afeta a leitura ou escrita no SQLite do dispositivo.
   */
  routes.get(
    '/v1/config',
    {
      schema: {
        tags: ['infra'],
        summary: 'Configuração remota do cliente',
        response: {
          200: z.object({
            sync: z.object({
              enabled: z.boolean(),
              protocolVersion: z.number().int(),
              minSupportedProtocolVersion: z.number().int(),
              minAppVersionCode: z.number().int(),
              maxBatchItems: z.number().int(),
              defaultPageSize: z.number().int(),
            }),
            /**
             * Versões do app Android. `minRequiredVersionCode` é a única
             * coisa que bloqueia o uso do aplicativo inteiro, e por isso é
             * separada de `sync.minAppVersionCode`, que só pausa a nuvem: um
             * app offline-first não deve parar de funcionar por não conseguir
             * sincronizar. Zero (o padrão) não bloqueia ninguém.
             */
            app: z.object({
              minRequiredVersionCode: z.number().int(),
              latestVersionCode: z.number().int(),
              updateUrl: z.string(),
              message: z.string().nullable(),
            }),
            entitlements: z.object({ offlineGraceDays: z.number().int() }),
            /**
             * Experimentos do app, ligados e desligados sem publicar versão
             * (linha `experiments` de `app_config`). `percent` é a fatia da
             * base que entra, sorteada no aparelho pelo identificador da
             * instalação — o mesmo aparelho cai sempre do mesmo lado.
             */
            experiments: z.object({
              accountPromptFirstProduct: z.object({
                enabled: z.boolean(),
                percent: z.number().int(),
              }),
              /** Cadastro rápido, nome e quantidade em sequência (app 60). */
              quickAdd: z.object({
                enabled: z.boolean(),
                percent: z.number().int(),
              }),
            }),
          }),
        },
      },
    },
    async () => {
      // O valor gravado no banco tem prioridade sobre a variável de ambiente:
      // permite desligar a sincronização sem redeploy.
      const overrides = await db
        .select({ value: appConfig.value })
        .from(appConfig)
        .where(eq(appConfig.key, 'sync'))
        .limit(1)
        .catch(() => []);

      const override = (overrides[0]?.value ?? {}) as {
        enabled?: boolean;
        minAppVersionCode?: number;
      };

      // Bloqueio de versão: vive em `app_config` com a chave `app`, para ser
      // ligado sem redeploy quando uma versão quebrada precisar sair de
      // circulação depressa.
      const appOverrides = await db
        .select({ value: appConfig.value })
        .from(appConfig)
        .where(eq(appConfig.key, 'app'))
        .limit(1)
        .catch(() => []);

      // Validado, e não convertido com `as`: este bloco é editado à mão no
      // banco, e um valor de tipo errado faria o schema de resposta recusar a
      // serialização — 500 em `/v1/config` para toda a base instalada, que é
      // justamente a rota por onde o app decide se pode sincronizar e se pode
      // abrir. Valor inválido cai no padrão, que não bloqueia ninguém.
      const appOverrideSchema = z
        .object({
          minRequiredVersionCode: z.number().int().nonnegative().max(100_000).optional(),
          latestVersionCode: z.number().int().nonnegative().max(100_000).optional(),
          updateUrl: z.string().url().max(500).optional(),
          message: z.string().max(300).nullable().optional(),
        })
        .partial();
      const experimentOverrides = await db
        .select({ value: appConfig.value })
        .from(appConfig)
        .where(eq(appConfig.key, 'experiments'))
        .limit(1)
        .catch(() => []);

      // Mesmo cuidado do bloco `app`: editado à mão, valor inválido cai no
      // padrão em vez de derrubar a rota para a base instalada.
      const experimentSchema = z
        .object({
          accountPromptFirstProduct: z
            .object({
              enabled: z.boolean().optional(),
              percent: z.number().int().min(0).max(100).optional(),
            })
            .optional(),
          quickAdd: z
            .object({
              enabled: z.boolean().optional(),
              percent: z.number().int().min(0).max(100).optional(),
            })
            .optional(),
        })
        .partial();
      const experimentParsed = experimentSchema.safeParse(experimentOverrides[0]?.value ?? {});
      if (!experimentParsed.success) {
        app.log.error(
          { alerta: true, erros: experimentParsed.error.issues },
          'app_config.experiments inválido; usando o padrão',
        );
      }
      const experimentOverride = experimentParsed.success ? experimentParsed.data : {};

      const parsed = appOverrideSchema.safeParse(appOverrides[0]?.value ?? {});
      if (!parsed.success) {
        app.log.error({ alerta: true, erros: parsed.error.issues }, 'app_config.app inválido; usando o padrão');
      }
      const appOverride = parsed.success ? parsed.data : {};

      // Exigir uma versão que nem existe na loja deixaria a base inteira sem
      // saída. Quando as duas estão configuradas, a obrigatória nunca passa
      // da mais nova publicada.
      const latestVersionCode = appOverride.latestVersionCode ?? 0;
      const minRequiredVersionCode =
        latestVersionCode > 0
          ? Math.min(appOverride.minRequiredVersionCode ?? 0, latestVersionCode)
          : (appOverride.minRequiredVersionCode ?? 0);

      return {
        sync: {
          enabled: override.enabled ?? env.FEATURE_SYNC_ENABLED,
          protocolVersion: env.SYNC_PROTOCOL_VERSION,
          minSupportedProtocolVersion: env.SYNC_PROTOCOL_MIN_SUPPORTED,
          minAppVersionCode: override.minAppVersionCode ?? env.FEATURE_SYNC_MIN_APP_VERSION_CODE,
          maxBatchItems: env.SYNC_MAX_BATCH_ITEMS,
          defaultPageSize: env.SYNC_DEFAULT_PAGE_SIZE,
        },
        app: {
          minRequiredVersionCode,
          latestVersionCode,
          updateUrl:
            appOverride.updateUrl ??
            'https://play.google.com/store/apps/details?id=br.com.gameloop.estoquesimples',
          message: appOverride.message ?? null,
        },
        entitlements: { offlineGraceDays: env.ENTITLEMENT_OFFLINE_MAX_DAYS },
        experiments: {
          accountPromptFirstProduct: {
            enabled: experimentOverride.accountPromptFirstProduct?.enabled ?? true,
            percent: experimentOverride.accountPromptFirstProduct?.percent ?? 50,
          },
          quickAdd: {
            enabled: experimentOverride.quickAdd?.enabled ?? true,
            percent: experimentOverride.quickAdd?.percent ?? 50,
          },
        },
      };
    },
  );
}
