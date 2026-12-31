import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestApp, registerUser, resetDatabase, type TestContext } from '../helpers/test-app.js';

/**
 * A resposta se perde no caminho (celular sem sinal) e a tela manda de novo.
 * Repetir com o mesmo `id` tem de devolver o que já foi feito, sem fazer duas vezes.
 */
const OUTRO = randomUUID();
let context: TestContext;

beforeAll(async () => {
  context = await createTestApp();
});
afterAll(async () => {
  await context.close();
});
beforeEach(async () => {
  await resetDatabase(context);
});

async function empresa() {
  const user = await registerUser(context, { installId: `aparelho-${randomUUID()}` });
  const criada = await context.app.inject({ method: 'POST', url: '/v1/workspaces', headers: user.authHeader, payload: { name: 'Loja' } });
  const ws = criada.json().id as string;
  const call = async (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object, headers: Record<string, string> = {}) =>
    context.app.inject({ method, url: `/v1/workspaces/${ws}${path}`, headers: { ...user.authHeader, ...headers }, ...(payload ? { payload } : {}) });
  const produto = async (dados: Record<string, unknown>) => {
    const r = await call('POST', '/products', dados);
    expect(r.statusCode).toBe(201);
    return r.json().id as string;
  };
  const saldo = async (id: string) => {
    const r = await context.services.db.execute<{ q: string }>(sql`SELECT quantity_cache AS q FROM products WHERE id = ${id}::uuid`);
    return Number(r.rows[0]?.q);
  };
  return { ws, user, call, produto, saldo };
}

describe('repetição de envio', () => {
  it('a saída que zerou o estoque, repetida, não diz que falta quantidade', async () => {
    const { call, produto, saldo } = await empresa();
    const productId = await produto({ name: 'Café', quantity: 5, unit: 'un', unitValue: 1 });
    const saida = { id: randomUUID(), productId, type: 'saida', quantity: 5 };
    expect((await call('POST', '/movements', saida)).statusCode).toBe(201);
    const repetida = await call('POST', '/movements', saida);
    expect(repetida.statusCode).toBe(201);
    expect(repetida.json().movementId).toBe(saida.id);
    expect(await saldo(productId)).toBe(0);

    const outra = await call('POST', '/movements', { ...saida, id: randomUUID() });
    expect(outra.statusCode).toBe(409);
    expect(outra.json().error.details[0].field).toBe('quantity');
  });

  it('o ajuste em massa repetido soma uma vez só', async () => {
    const { call, produto, saldo } = await empresa();
    const a = await produto({ name: 'A', quantity: 1, unit: 'un', unitValue: 1 });
    const b = await produto({ name: 'B', quantity: 2, unit: 'un', unitValue: 1 });
    const envio = { id: randomUUID(), productIds: [a, b], action: { type: 'adjust', delta: 10 } };
    const primeira = (await call('POST', '/products/bulk', envio)).json();
    const segunda = (await call('POST', '/products/bulk', envio)).json();
    expect(primeira.affected).toBe(2);
    expect(segunda.affected).toBe(2);
    expect(segunda.movementIds.sort()).toEqual(primeira.movementIds.sort());
    expect([await saldo(a), await saldo(b)]).toEqual([11, 12]);
    await call('POST', '/products/bulk', { ...envio, id: randomUUID() });
    expect(await saldo(a)).toBe(21);
  });

  it('solicitação e mensagem de suporte repetidas não duplicam, e o id de outra pessoa não abre a dela', async () => {
    const { user } = await empresa();
    const post = (url: string, payload: object, headers = user.authHeader) => context.app.inject({ method: 'POST', url, headers, payload });
    const pedido = { id: randomUUID(), installId: randomUUID(), subject: 'Dúvida', message: 'Como faço?' };
    const primeira = await post('/v1/support/tickets', pedido);
    const segunda = await post('/v1/support/tickets', pedido);
    expect(primeira.statusCode).toBeLessThan(300);
    expect(segunda.json()).toMatchObject({ id: pedido.id, number: primeira.json().number });

    const mensagem = { id: randomUUID(), installId: pedido.installId, message: 'Mais uma coisa' };
    await post(`/v1/support/tickets/${pedido.id}/messages`, mensagem);
    expect((await post(`/v1/support/tickets/${pedido.id}/messages`, mensagem)).statusCode).toBeLessThan(300);
    const total = await context.services.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM support_messages WHERE ticket_id = ${pedido.id}::uuid AND author = 'user'`);
    expect(total.rows[0]?.n).toBe(2);

    const outro = await registerUser(context, { installId: OUTRO });
    const invasao = await post('/v1/support/tickets', { ...pedido, installId: OUTRO }, outro.authHeader);
    expect(invasao.statusCode).toBe(409);
    expect(invasao.body).not.toContain('Como faço');
  });
});

describe('opções da empresa', () => {
  it('mudar uma opção mantém as outras', async () => {
    const { ws, user, call } = await empresa();
    const patch = (settings: object) => context.app.inject({ method: 'PATCH', url: `/v1/workspaces/${ws}`, headers: user.authHeader, payload: { settings } });
    expect((await patch({ trackBatches: true })).statusCode).toBeLessThan(300);
    expect((await patch({ trackCustomers: true })).statusCode).toBeLessThan(300);
    const r = await context.services.db.execute<{ settings: Record<string, unknown> }>(sql`SELECT settings FROM workspaces WHERE id = ${ws}::uuid`);
    expect(r.rows[0]?.settings).toMatchObject({ trackBatches: true, trackCustomers: true });
    void call;
  });
});

describe('respostas de erro e compactação', () => {
  it('validação sai em português e aponta o campo', async () => {
    const { call, produto } = await empresa();
    const longo = await call('POST', '/products', { name: 'x'.repeat(5000), quantity: 1, unit: 'un', unitValue: 1 });
    expect(longo.statusCode).toBe(400);
    expect(longo.json().error.details[0].field).toBe('name');
    expect(longo.json().error.details[0].message).toMatch(/no máximo/);
    const vazio = await call('POST', '/products', {});
    expect(vazio.body).not.toMatch(/Required|Expected|must/);
    await produto({ name: 'Café', quantity: 1, unit: 'un', unitValue: 1 });
    const repetido = await call('POST', '/products', { name: 'café', quantity: 1, unit: 'un', unitValue: 1 });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json().error.details[0].field).toBe('name');
  });

  it('JSON grande vai compactado só para quem aceita', async () => {
    const { call, produto } = await empresa();
    for (let i = 0; i < 12; i++) await produto({ name: `Produto ${i}`, quantity: 1, unit: 'un', unitValue: 1 });
    const crua = await call('GET', '/products');
    expect(crua.headers['content-encoding']).toBeUndefined();
    const gzip = await call('GET', '/products', undefined, { 'accept-encoding': 'gzip, br' });
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(gzip.rawPayload).toString()).total).toBe(12);
    expect(gzip.rawPayload.length).toBeLessThan(crua.rawPayload.length / 2);
  });

  it('e-mail fora do ar não derruba o "esqueci a senha"', async () => {
    const { user } = await empresa();
    const envio = vi.spyOn(context.services.mailer, 'send').mockRejectedValue(new Error('fora do ar'));
    try {
      const email = await context.services.db.execute<{ email: string }>(sql`SELECT email FROM users LIMIT 1`);
      const r = await context.app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email: email.rows[0]?.email } });
      expect(r.statusCode).toBeLessThan(300);
      void user;
    } finally {
      envio.mockRestore();
    }
  });
});
