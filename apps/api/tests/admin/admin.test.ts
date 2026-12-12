import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { analyticsEvents, jobs, platformAdmins } from '../../src/platform/db/schema/index.js';
import { hashPassword } from '../../src/platform/auth/password.js';
import { startJobRunner } from '../../src/platform/jobs/runner.js';
import sharp from 'sharp';
import { createTestApp, registerUser, resetDatabase, type TestContext } from '../helpers/test-app.js';

const ADMIN_PASSWORD = 'PainelSeguro#2026';
const CSRF = { 'x-requested-with': 'estoquesimples-admin' };

let context: TestContext;

async function createAdmin(role: 'owner' | 'support' | 'viewer', email = `${role}.${randomUUID()}@exemplo.com.br`) {
  await context.services.db.insert(platformAdmins).values({
    email,
    name: `Admin ${role}`,
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    role,
  });
  return email;
}

async function loginAdmin(email: string): Promise<{ cookie: string }> {
  const response = await context.app.inject({
    method: 'POST',
    url: '/admin/api/auth/login',
    headers: CSRF,
    payload: { email, password: ADMIN_PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const setCookie = response.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(raw).toContain('HttpOnly');
  expect(raw).toContain('SameSite=Strict');
  return { cookie: (raw as string).split(';')[0] as string };
}

beforeAll(async () => {
  context = await createTestApp();
});

afterAll(async () => {
  await context.close();
});

beforeEach(async () => {
  await resetDatabase(context);
});

describe('painel administrativo: sessão', () => {
  it('recusa login sem o cabeçalho anti-CSRF', async () => {
    const email = await createAdmin('owner');
    const response = await context.app.inject({
      method: 'POST',
      url: '/admin/api/auth/login',
      payload: { email, password: ADMIN_PASSWORD },
    });
    expect(response.statusCode).toBe(403);
  });

  it('autentica, identifica e encerra a sessão', async () => {
    const email = await createAdmin('owner');
    const { cookie } = await loginAdmin(email);

    const me = await context.app.inject({ method: 'GET', url: '/admin/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email, role: 'owner' });

    const logout = await context.app.inject({
      method: 'POST',
      url: '/admin/api/auth/logout',
      headers: { cookie, ...CSRF },
    });
    expect(logout.statusCode).toBe(200);

    const after = await context.app.inject({ method: 'GET', url: '/admin/api/auth/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('não aceita o Bearer do aplicativo', async () => {
    const user = await registerUser(context);
    const response = await context.app.inject({
      method: 'GET',
      url: '/admin/api/overview',
      headers: user.authHeader,
    });
    expect(response.statusCode).toBe(401);
  });

  it('bloqueia progressivamente após senhas erradas', async () => {
    const email = await createAdmin('support');
    for (let i = 0; i < 5; i += 1) {
      await context.app.inject({
        method: 'POST',
        url: '/admin/api/auth/login',
        headers: CSRF,
        payload: { email, password: 'errada-errada-errada' },
      });
    }
    const response = await context.app.inject({
      method: 'POST',
      url: '/admin/api/auth/login',
      headers: CSRF,
      payload: { email, password: ADMIN_PASSWORD },
    });
    expect(response.statusCode).toBe(429);
    expect(response.json().error.code).toBe('AUTH_ACCOUNT_LOCKED');
  });
});

describe('painel administrativo: papéis', () => {
  it('viewer lê mas não altera', async () => {
    const viewer = await createAdmin('viewer');
    const { cookie } = await loginAdmin(viewer);
    const user = await registerUser(context);

    const list = await context.app.inject({ method: 'GET', url: '/admin/api/users', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(list.json().total).toBe(1);

    const suspend = await context.app.inject({
      method: 'POST',
      url: `/admin/api/users/${user.userId}/suspend`,
      headers: { cookie, ...CSRF },
      payload: { reason: 'teste' },
    });
    expect(suspend.statusCode).toBe(403);
    expect(suspend.json().error.code).toBe('MISSING_PERMISSION');
  });

  it('somente owner administra outros administradores', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const response = await context.app.inject({ method: 'GET', url: '/admin/api/admins', headers: { cookie } });
    expect(response.statusCode).toBe(403);
  });
});

describe('painel administrativo: suporte a contas', () => {
  it('suspende a conta, derruba as sessões e registra nas duas trilhas', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const user = await registerUser(context, { installId: 'aparelho-teste-123-00000000000000000' });

    const suspend = await context.app.inject({
      method: 'POST',
      url: `/admin/api/users/${user.userId}/suspend`,
      headers: { cookie, ...CSRF },
      payload: { reason: 'Uso indevido relatado' },
    });
    expect(suspend.statusCode).toBe(200);

    // O token do cliente deixa de valer imediatamente, e a resposta diz que
    // foi o bloqueio (não "sessão expirada"): o app explica e leva ao suporte.
    const me = await context.app.inject({ method: 'GET', url: '/v1/me', headers: user.authHeader });
    expect(me.statusCode).toBe(401);
    expect(me.json().error.code).toBe('AUTH_ACCOUNT_SUSPENDED');

    const refresh = await context.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: user.refreshToken } });
    expect(refresh.statusCode).toBe(401);
    expect(refresh.json().error.code).toBe('AUTH_ACCOUNT_SUSPENDED');
    // O motivo fica no painel; a pessoa só sabe que a conta foi bloqueada.
    expect(refresh.json().error.message).toContain('bloqueada');
    expect(refresh.json().error.message).not.toContain('Uso indevido');

    const login = await context.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: user.email, password: user.password },
    });
    expect(login.statusCode).toBe(403);
    expect(login.json().error.code).toBe('AUTH_ACCOUNT_SUSPENDED');

    const detail = await context.app.inject({
      method: 'GET',
      url: `/admin/api/users/${user.userId}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().status).toBe('suspended');
    expect(detail.json().sessions).toHaveLength(0);
    expect(detail.json().suspension).toMatchObject({ reason: 'Uso indevido relatado', by: support });

    const timeline = await context.app.inject({
      method: 'GET',
      url: `/admin/api/users/${user.userId}/timeline`,
      headers: { cookie },
    });
    const actions = timeline.json().items.map((item: { action: string; source: string }) => `${item.source}:${item.action}`);
    expect(actions).toContain('admin:user.suspended');
    expect(actions).toContain('user:user.registered');

    const adminAudit = await context.app.inject({
      method: 'GET',
      url: '/admin/api/audit/admins',
      headers: { cookie },
    });
    expect(adminAudit.json().items[0]).toMatchObject({
      action: 'user.suspended',
      adminEmail: support,
      targetId: user.userId,
      metadata: { reason: 'Uso indevido relatado' },
    });
  });

  it('exige motivo nas ações destrutivas', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const user = await registerUser(context);
    const response = await context.app.inject({
      method: 'POST',
      url: `/admin/api/users/${user.userId}/suspend`,
      headers: { cookie, ...CSRF },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('analytics', () => {
  it('aceita lote do app, deduplica e atribui ao usuário autenticado', async () => {
    const user = await registerUser(context, { installId: 'instalacao-analytics-1-0000000000000' });
    const eventId = randomUUID();
    const payload = {
      device: { installId: 'instalacao-analytics-1-0000000000000', platform: 'android', appVersionCode: 24 },
      events: [
        { id: eventId, name: 'app.opened', occurredAt: Date.now(), properties: { coldStart: true } },
        { id: randomUUID(), name: 'screen.viewed', occurredAt: Date.now(), properties: { screen: 'MainActivity' } },
      ],
    };

    const first = await context.app.inject({
      method: 'POST',
      url: '/v1/analytics/events',
      headers: user.authHeader,
      payload,
    });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ accepted: 2, duplicated: 0, rejected: 0 });

    const again = await context.app.inject({
      method: 'POST',
      url: '/v1/analytics/events',
      headers: user.authHeader,
      payload,
    });
    expect(again.json()).toEqual({ accepted: 0, duplicated: 2, rejected: 0 });

    const owner = await createAdmin('owner');
    const { cookie } = await loginAdmin(owner);
    const events = await context.app.inject({
      method: 'GET',
      url: `/admin/api/users/${user.userId}/events`,
      headers: { cookie },
    });
    // Dois do app + user.registered emitido pela API.
    expect(events.json().total).toBe(3);

    const summary = await context.app.inject({
      method: 'GET',
      url: '/admin/api/analytics/summary?days=7',
      headers: { cookie },
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().active.dau).toBe(1);
    expect(summary.json().topScreens[0]).toMatchObject({ screen: 'MainActivity', views: 1 });
  });

  it('não atribui evento a empresa da qual o usuário não participa', async () => {
    const user = await registerUser(context, { installId: 'instalacao-analytics-2-0000000000000' });
    const outro = await registerUser(context);
    const empresa = await context.app.inject({
      method: 'POST',
      url: '/v1/workspaces',
      headers: outro.authHeader,
      payload: { name: 'Empresa alheia' },
    });
    const response = await context.app.inject({
      method: 'POST',
      url: '/v1/analytics/events',
      headers: user.authHeader,
      payload: {
        device: { installId: 'instalacao-analytics-2-0000000000000' },
        events: [
          { id: randomUUID(), name: 'product.created', occurredAt: Date.now(), workspaceId: empresa.json().id },
        ],
      },
    });
    expect(response.statusCode).toBe(202);

    const owner = await createAdmin('owner');
    const { cookie } = await loginAdmin(owner);
    const events = await context.app.inject({
      method: 'GET',
      url: '/admin/api/analytics/events?name=product.created',
      headers: { cookie },
    });
    expect(events.json().items[0].workspaceId).toBeNull();
  });

  it('rejeita nome de evento fora do formato', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/v1/analytics/events',
      payload: {
        device: { installId: 'instalacao-analytics-3-0000000000000' },
        events: [{ id: randomUUID(), name: 'Evento Inválido!', occurredAt: Date.now() }],
      },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('painel administrativo: visão geral e operação', () => {
  it('devolve o retrato com séries preenchidas', async () => {
    await registerUser(context);
    const owner = await createAdmin('owner');
    const { cookie } = await loginAdmin(owner);

    const overview = await context.app.inject({ method: 'GET', url: '/admin/api/overview', headers: { cookie } });
    expect(overview.statusCode).toBe(200);
    const body = overview.json();
    expect(body.kpis.usersTotal).toBe(1);
    expect(body.series.registrations.length).toBeGreaterThanOrEqual(30);
    expect(body.series.registrations.at(-1).v).toBe(1);

    const ops = await context.app.inject({ method: 'GET', url: '/admin/api/ops/status', headers: { cookie } });
    expect(ops.statusCode).toBe(200);
    expect(ops.json().sync.source).toBe('ambiente');

    const toggle = await context.app.inject({
      method: 'PUT',
      url: '/admin/api/ops/sync',
      headers: { cookie, ...CSRF },
      payload: { enabled: false, minAppVersionCode: 0, reason: 'incidente simulado' },
    });
    expect(toggle.statusCode).toBe(200);

    const config = await context.app.inject({ method: 'GET', url: '/v1/config' });
    expect(config.json().sync.enabled).toBe(false);
  });

  it('descarta uma tarefa falha, tira do alerta e deixa repetir depois', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const [job] = await context.services.db
      .insert(jobs)
      .values({ kind: 'blog.ai_write', uniqueKey: 'blog.ai_write:teste', attempts: 2, maxAttempts: 2, failedAt: new Date(), lastError: 'A OpenAI está limitando as chamadas.' })
      .returning({ id: jobs.id });

    const failedBefore = await context.app.inject({ method: 'GET', url: '/admin/api/ops/jobs?status=failed', headers: { cookie } });
    expect(failedBefore.json().total).toBe(1);
    const statusBefore = await context.app.inject({ method: 'GET', url: '/admin/api/ops/status', headers: { cookie } });
    expect(statusBefore.json().snapshot.jobsFalhos).toBe(1);

    const semMotivo = await context.app.inject({ method: 'POST', url: `/admin/api/ops/jobs/${job!.id}/dismiss`, headers: { cookie, ...CSRF }, payload: {} });
    expect(semMotivo.statusCode).toBe(400);

    const dismiss = await context.app.inject({ method: 'POST', url: `/admin/api/ops/jobs/${job!.id}/dismiss`, headers: { cookie, ...CSRF }, payload: { reason: 'chave trocada; tarefa antiga' } });
    expect(dismiss.statusCode).toBe(200);
    const again = await context.app.inject({ method: 'POST', url: `/admin/api/ops/jobs/${job!.id}/dismiss`, headers: { cookie, ...CSRF }, payload: { reason: 'de novo' } });
    expect(again.statusCode).toBe(409);

    const failedAfter = await context.app.inject({ method: 'GET', url: '/admin/api/ops/jobs?status=failed', headers: { cookie } });
    expect(failedAfter.json().total).toBe(0);
    const dismissed = await context.app.inject({ method: 'GET', url: '/admin/api/ops/jobs?status=dismissed', headers: { cookie } });
    expect(dismissed.json().items[0]).toMatchObject({ id: job!.id, status: 'dismissed', dismissedBy: support });
    const statusAfter = await context.app.inject({ method: 'GET', url: '/admin/api/ops/status', headers: { cookie } });
    expect(statusAfter.json().snapshot.jobsFalhos).toBe(0);

    const audit = await context.app.inject({ method: 'GET', url: '/admin/api/audit/admins?action=ops.job_dismissed', headers: { cookie } });
    expect(audit.json().items[0]).toMatchObject({ targetId: job!.id });

    // Descartada ainda pode ser repetida: volta para a fila limpa.
    const retry = await context.app.inject({ method: 'POST', url: `/admin/api/ops/jobs/${job!.id}/retry`, headers: { cookie, ...CSRF } });
    expect(retry.statusCode).toBe(200);
    const pending = await context.app.inject({ method: 'GET', url: '/admin/api/ops/jobs?status=pending', headers: { cookie } });
    expect(pending.json().items[0]).toMatchObject({ id: job!.id, status: 'pending', dismissedAt: null });
  });

  it('escrita pela IA vai para a fila, escreve seção por seção e deixa o log e o post na página da tarefa', async () => {
    const owner = await createAdmin('owner');
    const { cookie } = await loginAdmin(owner);
    const palavras = (n: number, base: string) => Array.from({ length: n }, (_, i) => `${base}${i % 7 === 0 ? '.' : ''}`).join(' ');
    const plano = {
      title: 'Estoque mínimo: como calcular sem faltar produto',
      seoTitle: 'Estoque mínimo: como calcular',
      excerpt: 'Veja como calcular o estoque mínimo de cada produto com a média de vendas e o prazo do fornecedor, sem faltar nem sobrar.',
      category: 'controle-de-estoque',
      tags: ['estoque mínimo', 'reposição'],
      coverAlt: 'Cartão azul com o título do post',
      intro: `O estoque mínimo é a menor quantidade que você pode ter antes de repor. ${palavras(55, 'abertura')}`,
      sections: [
        { heading: 'O que é estoque mínimo', points: ['definição'] },
        { heading: 'Como calcular', points: ['fórmula'] },
        { heading: 'Erros comuns', points: ['erros'] },
        { heading: 'Como acompanhar', points: ['rotina'] },
      ],
      summary: ['Calcule pela média de vendas.', 'Considere o prazo do fornecedor.', 'Revise todo mês.'],
      faq: [
        { question: 'O que é estoque mínimo?', answer: 'A menor quantidade antes de repor.' },
        { question: 'Como calcular?', answer: 'Média diária de vendas vezes o prazo de entrega.' },
        { question: 'Quando revisar?', answer: 'Todo mês ou quando as vendas mudarem.' },
      ],
    };
    const pedidos: Array<{ json: boolean; user: string }> = [];
    let secoes = 0;
    let imagens = 0;
    const foto = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: { r: 90, g: 120, b: 80 } } }).png().toBuffer();
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.openai.com/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-image-1' }] }), { status: 200 });
      if (url.startsWith('https://api.openai.com/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { response_format?: unknown; messages: Array<{ content: string }> };
        const user = body.messages.at(-1)!.content;
        pedidos.push({ json: Boolean(body.response_format), user });
        let content: string;
        if (body.response_format && user.startsWith('Post title:')) content = JSON.stringify({ scene: 'A shop owner arranging coffee bags on a wooden shelf in a small Brazilian grocery store, soft morning light.', alt: 'Dona de mercearia arrumando pacotes de café na prateleira' });
        else if (body.response_format) content = JSON.stringify(plano);
        else if (user.includes('RASCUNHO DESTA SEÇÃO')) content = palavras(230, 'expandida');
        else content = (secoes += 1) === 1 ? `## O que é estoque mínimo\n\n${palavras(60, 'curta')}` : palavras(230, 'texto');
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
      }
      if (url.startsWith('https://api.openai.com/v1/images/generations')) {
        imagens += 1;
        return new Response(JSON.stringify({ data: [{ b64_json: foto.toString('base64') }] }), { status: 200 });
      }
      return realFetch(input, init);
    });
    const stop = startJobRunner(context.services, context.app.log, { intervalMs: 50 });
    try {
      const key = await context.app.inject({ method: 'PUT', url: '/admin/api/settings/openai', headers: { cookie, ...CSRF }, payload: { apiKey: `sk-${'a'.repeat(40)}` } });
      expect(key.statusCode).toBe(200);

      const write = await context.app.inject({ method: 'POST', url: '/admin/api/blog/ai/write', headers: { cookie, ...CSRF }, payload: { topicKey: 'estoque-minimo' } });
      expect(write.statusCode).toBe(200);
      const { jobId } = write.json() as { jobId: string };

      type Detail = { job: { status: string; lastError: string | null; payload: Record<string, unknown>; result: Record<string, unknown> | null }; logs: Array<{ id: number; level: string; message: string }> };
      let detail: Detail | null = null;
      for (let i = 0; i < 100; i += 1) {
        const response = await context.app.inject({ method: 'GET', url: `/admin/api/ops/jobs/${jobId}`, headers: { cookie } });
        detail = response.json() as Detail;
        if (detail.job.status === 'failed' || detail.job.status === 'completed') break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(detail!.job.lastError).toBeNull();
      expect(detail!.job.status).toBe('completed');
      expect(detail!.job.payload).toMatchObject({ manual: true, requestedBy: owner, topicKey: 'estoque-minimo' });

      // Um plano (JSON) e uma chamada por seção, mais a expansão da seção curta; depois a cena e a foto da capa.
      expect(pedidos.filter((item) => item.json && !item.user.startsWith('Post title:'))).toHaveLength(1);
      expect(pedidos.filter((item) => item.json && item.user.startsWith('Post title:'))).toHaveLength(1);
      expect(imagens).toBe(1);
      expect(pedidos.filter((item) => !item.json)).toHaveLength(5);
      expect(pedidos.find((item) => item.user.includes('ESCREVA A SEÇÃO: "Como calcular"'))?.user).toContain('TAMANHO: entre 200 e 250 palavras');

      const postId = detail!.job.result?.['postId'];
      expect(typeof postId).toBe('string');
      const post = await context.app.inject({ method: 'GET', url: `/admin/api/blog/posts/${String(postId)}`, headers: { cookie } });
      const content = (post.json() as { contentMd: string }).contentMd;
      expect(content).toContain('## Como calcular');
      expect(content).not.toContain('curta');
      expect(content).toContain('](/criar-conta)');
      expect(content).toMatch(/## Resumo\n\n- Calcule/);
      const saved = post.json() as { coverAuto: boolean; coverAlt: string; coverUrl: string };
      expect(saved.coverAuto).toBe(false);
      expect(saved.coverAlt).toBe('Dona de mercearia arrumando pacotes de café na prateleira');
      expect(detail!.job.result?.['coverUrl']).toBe(saved.coverUrl);

      const mensagens = detail!.logs.map((line) => line.message);
      expect(mensagens[0]).toMatch(/^Tentativa 1 de 1 iniciada/);
      expect(mensagens.some((line) => line.startsWith('Versão 1, plano: "Estoque mínimo'))).toBe(true);
      expect(mensagens.some((line) => /^Seção 1 veio com \d+ palavras; expandida para \d+/.test(line))).toBe(true);
      expect(mensagens.some((line) => line === 'Versão 1 aprovada na validação.')).toBe(true);
      expect(mensagens.some((line) => line.startsWith('Rascunho gravado'))).toBe(true);

      // `after`: só as linhas novas.
      const lastId = detail!.logs.at(-1)!.id;
      const incremental = await context.app.inject({ method: 'GET', url: `/admin/api/ops/jobs/${jobId}?after=${lastId}`, headers: { cookie } });
      expect(incremental.json().logs).toHaveLength(0);
    } finally {
      stop();
      spy.mockRestore();
    }
  });

  it('lista a auditoria das contas com filtros e junções', async () => {
    const user = await registerUser(context, { installId: 'aparelho-auditoria-00000000000000000' });
    const owner = await createAdmin('owner');
    const { cookie } = await loginAdmin(owner);

    const all = await context.app.inject({ method: 'GET', url: '/admin/api/audit/users', headers: { cookie } });
    expect(all.statusCode).toBe(200);
    expect(all.json().total).toBeGreaterThanOrEqual(1);
    expect(all.json().items[0]).toMatchObject({ action: 'user.registered', actorEmail: user.email });

    const filtered = await context.app.inject({
      method: 'GET',
      url: `/admin/api/audit/users?action=user.&q=${encodeURIComponent(user.email)}`,
      headers: { cookie },
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().items.every((item: { action: string }) => item.action.startsWith('user.'))).toBe(true);

    const none = await context.app.inject({
      method: 'GET',
      url: '/admin/api/audit/users?action=workspace.deleted',
      headers: { cookie },
    });
    expect(none.json().total).toBe(0);
  });

  it('serve a interface em /admin com CSP', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/admin/usuarios' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['content-type']).toContain('text/html');
  });
});

describe('avaliações da Play Store', () => {
  it('coleta, lista, conta e responde pelo Google', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    context.play.reviews.push(
      {
        reviewId: 'rev-1',
        authorName: 'Maria',
        comments: [{ userComment: { text: 'Ótimo app, mas o PDF não abre', starRating: 3, lastModified: { seconds: '1790000000' }, appVersionName: '24', reviewerLanguage: 'pt' } }],
      },
      {
        reviewId: 'rev-2',
        authorName: 'João',
        comments: [
          { userComment: { text: 'Perfeito', starRating: 5, lastModified: { seconds: '1790000100' } } },
          { developerComment: { text: 'Obrigado!', lastModified: { seconds: '1790000200' } } },
        ],
      },
    );

    const sync = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/sync', headers: { cookie, ...CSRF } });
    expect(sync.statusCode).toBe(200);
    expect(sync.json()).toMatchObject({ fetched: 2, created: 2 });

    const stats = await context.app.inject({ method: 'GET', url: '/admin/api/reviews/stats', headers: { cookie } });
    expect(stats.json()).toMatchObject({ total: 2, answered: 1, unanswered: 1, average: 4 });

    const pending = await context.app.inject({ method: 'GET', url: '/admin/api/reviews?status=unanswered', headers: { cookie } });
    expect(pending.json().total).toBe(1);
    expect(pending.json().items[0].reviewId).toBe('rev-1');

    const tooLong = await context.app.inject({
      method: 'POST',
      url: '/admin/api/reviews/rev-1/reply',
      headers: { cookie, ...CSRF },
      payload: { text: 'x'.repeat(351) },
    });
    expect(tooLong.statusCode).toBe(400);

    const reply = await context.app.inject({
      method: 'POST',
      url: '/admin/api/reviews/rev-1/reply',
      headers: { cookie, ...CSRF },
      payload: { text: 'Obrigado, Maria! Envie um e-mail para suporte@estoquesimples.com.br com o modelo do aparelho que a gente resolve.' },
    });
    expect(reply.statusCode).toBe(200);
    expect(context.play.replies).toHaveLength(1);

    const after = await context.app.inject({ method: 'GET', url: '/admin/api/reviews/stats', headers: { cookie } });
    expect(after.json()).toMatchObject({ answered: 2, unanswered: 0, answeredViaPanel: 1 });

    const audit = await context.app.inject({ method: 'GET', url: '/admin/api/audit/admins?action=review.replied', headers: { cookie } });
    expect(audit.json().items[0]).toMatchObject({ targetId: 'rev-1' });

    const draft = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/rev-1/draft', headers: { cookie, ...CSRF }, payload: {} });
    expect(draft.statusCode).toBe(409);

    // Sem chave, o teste da tela Inteligência artificial diz que não há o que testar.
    const test = await context.app.inject({ method: 'POST', url: '/admin/api/settings/openai/test', headers: { cookie, ...CSRF } });
    expect(test.statusCode).toBe(404);
  });

  it('importa o histórico pelo relatório da Play Console sem duplicar nem apagar o nome', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const pkg = context.services.env.GOOGLE_PLAY_PACKAGE_NAME;
    context.play.reviews.length = 0;
    context.play.reviews.push({
      reviewId: 'gp:BBB',
      authorName: 'Antônio',
      comments: [{ userComment: { text: 'Texto novo', starRating: 4, lastModified: { seconds: '1790000000' } } }],
    });
    const sync = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/sync', headers: { cookie, ...CSRF } });
    expect(sync.statusCode).toBe(200);

    const header = 'Package Name,App Version Code,App Version Name,Reviewer Language,Device,Review Submit Millis Since Epoch,Review Last Update Millis Since Epoch,Star Rating,Review Title,Review Text,Developer Reply Millis Since Epoch,Developer Reply Text,Review Link';
    const content = [
      header,
      `${pkg},24,2.4,pt,a10,1573725600000,1573725600000,3,,Precisa de categorias,,,"https://play.google.com/x?reviewId=gp:AAA"`,
      `${pkg},30,3.0,pt,s22,1649152800000,1649152800000,3,,Texto antigo,,,"https://play.google.com/x?reviewId=gp:BBB"`,
      `${pkg},30,3.0,pt,s22,1649152800000,1649152800000,5,,,,,"https://play.google.com/x?reviewId=gp:CCC"`,
    ].join('\n');

    const imported = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/import', headers: { cookie, ...CSRF }, payload: { fileName: 'reviews_202204.csv', content } });
    expect(imported.statusCode).toBe(200);
    expect(imported.json()).toMatchObject({ created: 1, updated: 0, unchanged: 1, withoutText: 1 });

    const again = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/import', headers: { cookie, ...CSRF }, payload: { content } });
    expect(again.json()).toMatchObject({ created: 0, unchanged: 2 });

    const list = await context.app.inject({ method: 'GET', url: '/admin/api/reviews?status=unanswered', headers: { cookie } });
    const items = list.json().items as Array<{ reviewId: string; text: string; authorName: string | null }>;
    expect(items.map((item) => item.reviewId).sort()).toEqual(['gp:AAA', 'gp:BBB']);
    // A cópia vinda da API é mais nova: o relatório antigo não a sobrescreve.
    expect(items.find((item) => item.reviewId === 'gp:BBB')).toMatchObject({ text: 'Texto novo', authorName: 'Antônio' });

    const wrong = await context.app.inject({ method: 'POST', url: '/admin/api/reviews/import', headers: { cookie, ...CSRF }, payload: { content: 'Data,Instalações\n1,2' } });
    expect(wrong.statusCode).toBe(400);

    const audit = await context.app.inject({ method: 'GET', url: '/admin/api/audit/admins?action=reviews.imported', headers: { cookie } });
    expect(audit.json().total).toBe(2);
  });

  it('só owner configura a chave da OpenAI e o formato é validado', async () => {
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const forbidden = await context.app.inject({ method: 'PUT', url: '/admin/api/settings/openai', headers: { cookie, ...CSRF }, payload: { apiKey: 'sk-abcdefghijklmnopqrstuvwxyz' } });
    expect(forbidden.statusCode).toBe(403);

    const owner = await createAdmin('owner');
    const session = await loginAdmin(owner);
    const invalid = await context.app.inject({ method: 'PUT', url: '/admin/api/settings/openai', headers: { cookie: session.cookie, ...CSRF }, payload: { apiKey: 'nao-e-uma-chave-da-openai-mesmo' } });
    expect(invalid.statusCode).toBe(400);

    const status = await context.app.inject({ method: 'GET', url: '/admin/api/settings/openai', headers: { cookie: session.cookie } });
    expect(status.json().configured).toBe(false);
  });
});

describe('push notifications', () => {
  it('registra token, envia campanha, revoga token morto e mede entrega e abertura', async () => {
    const alice = await registerUser(context, { installId: 'instalacao-push-1-000000000000000000' });
    const bob = await registerUser(context, { installId: 'instalacao-push-2-000000000000000000' });

    const registerToken = (token: string, installId: string, auth?: Record<string, string>) =>
      context.app.inject({
        method: 'PUT',
        url: '/v1/push/tokens',
        headers: auth,
        payload: { token, installId, platform: 'android', appVersionCode: 24, notificationsEnabled: true },
      });
    expect((await registerToken('token-alice-velho-xxxxxxxxxxxx', 'instalacao-push-1-000000000000000000', alice.authHeader)).statusCode).toBe(200);
    expect((await registerToken('token-alice-novo-xxxxxxxxxxxxx', 'instalacao-push-1-000000000000000000', alice.authHeader)).statusCode).toBe(200);
    expect((await registerToken('token-bob-xxxxxxxxxxxxxxxxxxxxx', 'instalacao-push-2-000000000000000000', bob.authHeader)).statusCode).toBe(200);
    expect((await registerToken('token-anonimo-xxxxxxxxxxxxxxxxx', 'instalacao-push-3-000000000000000000')).statusCode).toBe(200);
    context.fcm.unregistered.add('token-bob-xxxxxxxxxxxxxxxxxxxxx');

    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);

    const preview = await context.app.inject({
      method: 'POST',
      url: '/admin/api/push/audience/preview',
      headers: { cookie, ...CSRF },
      payload: { audience: { type: 'all' } },
    });
    // O token antigo da Alice foi substituído: 3 aparelhos alcançáveis.
    expect(preview.json()).toMatchObject({ total: 3, signedIn: 2 });

    const created = await context.app.inject({
      method: 'POST',
      url: '/admin/api/push/campaigns',
      headers: { cookie, ...CSRF },
      payload: { title: 'Novidade', body: 'Relatórios em PDF melhoraram.', action: { screen: 'reports' }, audience: { type: 'signed_in' } },
    });
    expect(created.statusCode).toBe(201);
    const campaignId = created.json().id as string;
    expect(created.json().targeted).toBe(2);

    const send = await context.app.inject({ method: 'POST', url: `/admin/api/push/campaigns/${campaignId}/send`, headers: { cookie, ...CSRF } });
    expect(send.statusCode).toBe(200);

    // O job roda fora da requisição; aqui executamos o envio diretamente.
    const { PushService } = await import('../../src/modules/push/push.service.js');
    const result = await new PushService(context.services).deliver(campaignId);
    expect(result).toEqual({ targeted: 2, accepted: 1, failed: 1 });
    expect(context.fcm.sent[0]).toMatchObject({ token: 'token-alice-novo-xxxxxxxxxxxxx', message: { title: 'Novidade', data: { type: 'campaign', screen: 'reports' } } });

    const delivered = await context.app.inject({
      method: 'POST',
      url: '/v1/push/events',
      payload: { campaignId, installId: 'instalacao-push-1-000000000000000000', event: 'delivered' },
    });
    expect(delivered.json()).toEqual({ recorded: true });
    const opened = await context.app.inject({
      method: 'POST',
      url: '/v1/push/events',
      payload: { campaignId, installId: 'instalacao-push-1-000000000000000000', event: 'opened' },
    });
    expect(opened.json()).toEqual({ recorded: true });
    const again = await context.app.inject({
      method: 'POST',
      url: '/v1/push/events',
      payload: { campaignId, installId: 'instalacao-push-1-000000000000000000', event: 'opened' },
    });
    expect(again.json()).toEqual({ recorded: false });

    const detail = await context.app.inject({ method: 'GET', url: `/admin/api/push/campaigns/${campaignId}`, headers: { cookie } });
    expect(detail.json()).toMatchObject({ status: 'sent', targeted: 2, accepted: 1, failed: 1, delivered: 1, opened: 1 });
    expect(detail.json().failures[0]).toMatchObject({ error: 'unregistered', count: 1 });

    // O token do Bob foi revogado: a próxima prévia não o conta mais.
    const after = await context.app.inject({
      method: 'POST',
      url: '/admin/api/push/audience/preview',
      headers: { cookie, ...CSRF },
      payload: { audience: { type: 'all' } },
    });
    expect(after.json().total).toBe(2);

    const stats = await context.app.inject({ method: 'GET', url: '/admin/api/push/stats', headers: { cookie } });
    expect(stats.json()).toMatchObject({ campaignsSent: 1, accepted: 1, delivered: 1, opened: 1 });
  });

  it('teste para um e-mail envia na hora e exige aparelho registrado', async () => {
    const user = await registerUser(context, { installId: 'instalacao-push-9-000000000000000000' });
    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);

    const none = await context.app.inject({
      method: 'POST',
      url: '/admin/api/push/test',
      headers: { cookie, ...CSRF },
      payload: { title: 'Teste', body: 'Olá', audience: { type: 'all' }, email: user.email },
    });
    expect(none.statusCode).toBe(400);

    await context.app.inject({
      method: 'PUT',
      url: '/v1/push/tokens',
      headers: user.authHeader,
      payload: { token: 'token-teste-xxxxxxxxxxxxxxxxxxxx', installId: 'instalacao-push-9-000000000000000000' },
    });
    const sent = await context.app.inject({
      method: 'POST',
      url: '/admin/api/push/test',
      headers: { cookie, ...CSRF },
      payload: { title: 'Teste', body: 'Olá', audience: { type: 'all' }, email: user.email },
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({ targeted: 1, accepted: 1 });

    const list = await context.app.inject({ method: 'GET', url: '/admin/api/push/campaigns', headers: { cookie } });
    expect(list.json().total).toBe(0);
    const withTests = await context.app.inject({ method: 'GET', url: '/admin/api/push/campaigns?includeTests=true', headers: { cookie } });
    expect(withTests.json().items[0]).toMatchObject({ isTest: true, status: 'sent' });
  });
});

describe('versão do aparelho', () => {
  it('o registro do push atualiza a versão gravada no login', async () => {
    const install = 'instalacao-versao-1-0000000000000000';
    const user = await registerUser(context, { installId: install });
    const before = await context.app.inject({ method: 'GET', url: '/v1/me/devices', headers: user.authHeader });
    const antes = before.json().devices[0];

    const put = await context.app.inject({
      method: 'PUT',
      url: '/v1/push/tokens',
      headers: user.authHeader,
      payload: { token: 'token-versao-xxxxxxxxxxxxxxxxxxxx', installId: install, platform: 'android', appVersionCode: 53 },
    });
    expect(put.statusCode).toBeLessThan(300);

    const after = await context.app.inject({ method: 'GET', url: '/v1/me/devices', headers: user.authHeader });
    const depois = after.json().devices[0];
    expect(depois.id).toBe(antes.id);
    expect(depois).toMatchObject({ appVersionCode: 53, appVersionName: '53' });
  });
});

describe('suporte pelo app', () => {
  const INSTALL = 'instalacao-suporte-0001-000000000000';
  const device = { model: 'Galaxy A54', manufacturer: 'samsung', osVersion: '14', sdkInt: 34, appVersionCode: 25, appVersionName: '25', locale: 'pt-BR' };

  it('abre sem conta, recebe resposta por push, reabre ao escrever e passa a ser do usuário após login', async () => {
    context.fcm.sent.length = 0;
    await context.app.inject({
      method: 'PUT',
      url: '/v1/push/tokens',
      payload: { token: 'token-suporte-anonimo-xxxxxxxxxx', installId: INSTALL, platform: 'android', notificationsEnabled: true },
    });

    const created = await context.app.inject({
      method: 'POST',
      url: '/v1/support/tickets',
      payload: {
        installId: INSTALL,
        subject: 'Relatório em PDF não abre',
        message: 'Quando toco em gerar o PDF o app fecha.',
        category: 'problem',
        contactEmail: 'cliente@exemplo.com.br',
        device,
        diagnostics: { signedIn: false, products: 42, pendingOperations: 0 },
      },
    });
    expect(created.statusCode).toBe(201);
    const ticket = created.json();
    expect(ticket).toMatchObject({ status: 'open', category: 'problem', messageCount: 1, unread: false });
    expect(ticket.number).toBeGreaterThanOrEqual(1001);

    // Outra instalação não enxerga.
    const foreign = await context.app.inject({ method: 'GET', url: `/v1/support/tickets/${ticket.id}?installId=outra-instalacao-9999-00000000000000` });
    expect(foreign.statusCode).toBe(404);

    const viewer = await createAdmin('viewer');
    const viewerSession = await loginAdmin(viewer);
    const forbidden = await context.app.inject({
      method: 'POST',
      url: `/admin/api/support/tickets/${ticket.id}/messages`,
      headers: { cookie: viewerSession.cookie, ...CSRF },
      payload: { body: 'oi' },
    });
    expect(forbidden.statusCode).toBe(403);

    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);

    const list = await context.app.inject({ method: 'GET', url: '/admin/api/support/tickets?status=open', headers: { cookie } });
    expect(list.json().total).toBe(1);
    expect(list.json().items[0]).toMatchObject({ number: ticket.number, unread: true, deviceSummary: 'samsung Galaxy A54 · Android 14 · app 25 (25)', userId: null, contactEmail: 'cliente@exemplo.com.br' });

    const detail = await context.app.inject({ method: 'GET', url: `/admin/api/support/tickets/${ticket.id}`, headers: { cookie } });
    expect(detail.json()).toMatchObject({ device: { model: 'Galaxy A54' }, diagnostics: { products: 42 }, reachableDevices: 1, user: null });
    expect(detail.json().messages).toHaveLength(1);

    const note = await context.app.inject({
      method: 'POST',
      url: `/admin/api/support/tickets/${ticket.id}/messages`,
      headers: { cookie, ...CSRF },
      payload: { body: 'Parece o bug do PDF na versão 25.', internal: true },
    });
    expect(note.statusCode).toBe(201);
    expect(context.fcm.sent).toHaveLength(0);

    const reply = await context.app.inject({
      method: 'POST',
      url: `/admin/api/support/tickets/${ticket.id}/messages`,
      headers: { cookie, ...CSRF },
      payload: { body: 'Olá! Atualize para a versão 26, que corrige o PDF.' },
    });
    expect(reply.statusCode).toBe(201);
    expect(reply.json().ticket).toMatchObject({ status: 'answered', assignedToEmail: support });
    expect(reply.json().message).toMatchObject({ notifyStatus: 'push', internal: false });
    expect(context.fcm.sent).toHaveLength(1);
    expect(context.fcm.sent[0]).toMatchObject({
      token: 'token-suporte-anonimo-xxxxxxxxxx',
      message: { title: `Resposta do suporte · #${ticket.number}`, data: { type: 'support', ticketId: ticket.id, event: 'reply' } },
    });

    // O app vê a resposta (sem a nota interna) e marca como lida.
    const mine = await context.app.inject({ method: 'GET', url: `/v1/support/tickets?installId=${INSTALL}` });
    expect(mine.json().tickets[0]).toMatchObject({ status: 'answered', unread: true });
    const thread = await context.app.inject({ method: 'GET', url: `/v1/support/tickets/${ticket.id}?installId=${INSTALL}` });
    expect(thread.json().messages.map((m: { author: string }) => m.author)).toEqual(['user', 'support']);
    expect(thread.json().ticket.unread).toBe(false);

    const again = await context.app.inject({
      method: 'POST',
      url: `/v1/support/tickets/${ticket.id}/messages`,
      payload: { installId: INSTALL, message: 'Atualizei e funcionou, obrigado!' },
    });
    expect(again.statusCode).toBe(201);
    expect(again.json().ticket.status).toBe('open');

    const resolved = await context.app.inject({
      method: 'POST',
      url: `/admin/api/support/tickets/${ticket.id}/status`,
      headers: { cookie, ...CSRF },
      payload: { status: 'resolved', note: 'Resolvido com a atualização.' },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toMatchObject({ status: 'resolved', resolvedBy: 'admin' });
    expect(context.fcm.sent[1]?.message.data).toMatchObject({ type: 'support', event: 'resolved' });

    // Cria conta no mesmo aparelho: a solicitação anônima passa a ser dela.
    const user = await registerUser(context, { installId: INSTALL });
    const owned = await context.app.inject({ method: 'GET', url: `/v1/support/tickets?installId=${INSTALL}`, headers: user.authHeader });
    expect(owned.json().tickets).toHaveLength(1);
    const afterClaim = await context.app.inject({ method: 'GET', url: `/admin/api/support/tickets/${ticket.id}`, headers: { cookie } });
    expect(afterClaim.json().user).toMatchObject({ email: user.email });

    const stats = await context.app.inject({ method: 'GET', url: '/admin/api/support/stats', headers: { cookie } });
    expect(stats.json()).toMatchObject({ open: 0, answered: 0, resolved7d: 1, total: 1 });
    expect(stats.json().avgFirstResponseMinutes).not.toBeNull();
  });

  it('sem aparelho registrado avisa por e-mail; usuário pode encerrar e prioridade é ajustável', async () => {
    const user = await registerUser(context, { installId: 'instalacao-suporte-0002-000000000000' });
    const created = await context.app.inject({
      method: 'POST',
      url: '/v1/support/tickets',
      headers: user.authHeader,
      payload: { installId: 'instalacao-suporte-0002-000000000000', subject: 'Como convido alguém?', message: 'Quero adicionar um funcionário.', category: 'question', device },
    });
    expect(created.statusCode).toBe(201);
    const ticketId = created.json().id as string;

    const support = await createAdmin('support');
    const { cookie } = await loginAdmin(support);
    const patched = await context.app.inject({
      method: 'PATCH',
      url: `/admin/api/support/tickets/${ticketId}`,
      headers: { cookie, ...CSRF },
      payload: { priority: 'high', assign: 'me' },
    });
    expect(patched.json()).toMatchObject({ priority: 'high', assignedToEmail: support });

    const reply = await context.app.inject({
      method: 'POST',
      url: `/admin/api/support/tickets/${ticketId}/messages`,
      headers: { cookie, ...CSRF },
      payload: { body: 'Em Conta e sincronização > Equipe, toque em Convidar.' },
    });
    expect(reply.json().message.notifyStatus).toBe('email');
    const mail = context.mailer.lastOfKind('support_reply');
    expect(mail?.to).toBe(user.email);
    expect(mail?.text).toContain('Convidar');

    const done = await context.app.inject({ method: 'POST', url: `/v1/support/tickets/${ticketId}/resolve`, headers: user.authHeader, payload: { installId: 'instalacao-suporte-0002-000000000000' } });
    expect(done.json()).toMatchObject({ status: 'resolved' });

    const filtered = await context.app.inject({ method: 'GET', url: '/admin/api/support/tickets?assigned=me&status=resolved', headers: { cookie } });
    expect(filtered.json().total).toBe(1);
    const search = await context.app.inject({ method: 'GET', url: `/admin/api/support/tickets?q=${encodeURIComponent('convido')}`, headers: { cookie } });
    expect(search.json().total).toBe(1);
  });
});

describe('painel administrativo: leituras do blog', () => {
  it('conta leituras, leitores únicos, vindas do Google e compartilhamentos por artigo', async () => {
    const { cookie } = await loginAdmin(await createAdmin('viewer'));
    const agora = new Date();
    const evento = (name: string, slug: string, installId: string, origem?: string) => ({
      name,
      occurredAt: agora,
      installId,
      platform: 'web',
      source: 'app',
      properties: { slug, ...(origem ? { origem } : {}) },
    });
    await context.services.db.insert(analyticsEvents).values([
      evento('blog.post_viewed', 'giro-de-estoque', 'a', 'google'),
      evento('blog.post_viewed', 'giro-de-estoque', 'a', 'interno'),
      evento('blog.post_viewed', 'giro-de-estoque', 'b', 'google'),
      evento('blog.post_shared', 'giro-de-estoque', 'b'),
      evento('blog.post_viewed', 'estoque-minimo', 'c', 'direto'),
    ]);

    const response = await context.app.inject({ method: 'GET', url: '/admin/api/blog/stats?days=7', headers: { cookie } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { totals: { views: number; google: number; shares: number }; items: Array<{ slug: string; views: number; readers: number; google: number; shares: number }>; daily: Array<{ views: number }> };
    expect(body.totals).toEqual({ views: 4, google: 2, shares: 1 });
    expect(body.items[0]).toMatchObject({ slug: 'giro-de-estoque', views: 3, readers: 2, google: 2, shares: 1 });
    expect(body.items[1]).toMatchObject({ slug: 'estoque-minimo', views: 1, readers: 1, google: 0, shares: 0 });
    expect(body.daily.reduce((sum, day) => sum + day.views, 0)).toBe(4);
  });
});
