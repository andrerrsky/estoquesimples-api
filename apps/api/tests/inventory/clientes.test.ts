import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  registerUser,
  resetDatabase,
  type RegisteredUser,
  type TestContext,
} from '../helpers/test-app.js';

let context: TestContext;
const SYNC = { 'x-sync-protocol': '1' };

beforeAll(async () => {
  context = await createTestApp();
});

afterAll(async () => {
  await context.close();
});

beforeEach(async () => {
  await resetDatabase(context);
});

async function empresa(user: RegisteredUser): Promise<string> {
  const response = await context.app.inject({
    method: 'POST',
    url: '/v1/workspaces',
    headers: user.authHeader,
    payload: { name: 'Blocos do Amauri' },
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

async function assinar(ws: string): Promise<void> {
  const token = `token-${randomUUID()}`;
  const sealed = context.services.purchaseTokens;
  await context.services.db.execute(sql`
    INSERT INTO subscriptions (workspace_id, plan_key, purchase_token_hash, purchase_token_enc, google_product_id, state, last_verified_at, current_period_end)
    VALUES (${ws}::uuid, 'basico', ${sealed.hash(token)}, ${sealed.encrypt(token)}, 'assinatura', 'ativa', now(), now() + interval '20 days')`);
}

describe('clientes', () => {
  it('cadastra, vende para o cliente, estorna e mostra no relatório', async () => {
    const user = await registerUser(context, { installId: 'aparelho-clientes-01-000000000000000' });
    const ws = await empresa(user);
    const h = user.authHeader;
    const base = `/v1/workspaces/${ws}`;

    const produto = await context.app.inject({
      method: 'POST',
      url: `${base}/products`,
      headers: h,
      payload: { name: 'Bloco de concreto 14', quantity: 100, unit: 'un', unitValue: 3.5 },
    });
    expect(produto.statusCode).toBe(201);
    const productId = produto.json().id as string;

    const maria = await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: ' Maria Obras ', phone: '(81) 99999-0000' } });
    expect(maria.statusCode).toBe(201);
    expect(maria.json()).toMatchObject({ name: 'Maria Obras', phone: '(81) 99999-0000', purchases: 0 });
    const mariaId = maria.json().id as string;
    const joao = (await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: 'João Pedreiro' } })).json();

    const saida = (quantity: number, customerId?: string) =>
      context.app.inject({ method: 'POST', url: `${base}/movements`, headers: h, payload: { productId, type: 'saida', quantity, customerId } });

    expect((await saida(10, mariaId)).statusCode).toBe(201);
    const segunda = await saida(4, mariaId);
    expect((await saida(2, joao.id)).statusCode).toBe(201);
    expect((await saida(1)).statusCode).toBe(201);

    // Preço muda depois: o relatório continua com o preço da hora da venda.
    await context.app.inject({ method: 'PATCH', url: `${base}/products/${productId}`, headers: h, payload: { unitValue: 10, rev: 1 } });

    // Estorno da segunda compra da Maria: sai do relatório dela.
    expect((await context.app.inject({ method: 'POST', url: `${base}/movements/${segunda.json().movementId}/cancel`, headers: h, payload: {} })).statusCode).toBe(201);

    const historico = (await context.app.inject({ method: 'GET', url: `${base}/movements?customerId=${mariaId}`, headers: h })).json();
    expect(historico.total).toBe(3); // duas saídas e o estorno
    expect(historico.items.every((item: { customerName: string }) => item.customerName === 'Maria Obras')).toBe(true);

    const ficha = (await context.app.inject({ method: 'GET', url: `${base}/customers/${mariaId}`, headers: h })).json();
    expect(ficha).toMatchObject({ purchases: 1, units: 10, value: 35 });
    expect(ficha.topProducts[0]).toMatchObject({ productName: 'Bloco de concreto 14', units: 10 });

    const relatorio = (await context.app.inject({ method: 'GET', url: `${base}/reports/customers?period=30d`, headers: h })).json();
    expect(relatorio.totals).toMatchObject({ sales: 3, units: 13, salesWithCustomer: 2, buyingCustomers: 2 });
    expect(relatorio.top.map((c: { name: string }) => c.name)).toEqual(['Maria Obras', 'João Pedreiro']);

    // Renomear o cliente acompanha o nome guardado nas vendas.
    const renomeado = await context.app.inject({ method: 'PATCH', url: `${base}/customers/${mariaId}`, headers: h, payload: { name: 'Maria Construções' } });
    expect(renomeado.statusCode).toBe(200);
    const depois = (await context.app.inject({ method: 'GET', url: `${base}/movements?customerId=${mariaId}`, headers: h })).json();
    expect(depois.items[0].customerName).toBe('Maria Construções');

    // Excluir: some da lista, mas a venda continua no histórico com o nome.
    expect((await context.app.inject({ method: 'DELETE', url: `${base}/customers/${mariaId}`, headers: h })).statusCode).toBe(204);
    const lista = (await context.app.inject({ method: 'GET', url: `${base}/customers`, headers: h })).json();
    expect(lista.items.map((c: { name: string }) => c.name)).toEqual(['João Pedreiro']);
    const ainda = (await context.app.inject({ method: 'GET', url: `${base}/movements?customerId=${mariaId}`, headers: h })).json();
    expect(ainda.total).toBe(3);
  });

  it('chega aos aparelhos pelo pull e aceita cadastro e venda feitos no app', async () => {
    const user = await registerUser(context, { installId: 'aparelho-clientes-02-000000000000000' });
    const ws = await empresa(user);
    const h = { ...user.authHeader, ...SYNC };
    const base = `/v1/workspaces/${ws}`;

    const productId = randomUUID();
    const customerId = randomUUID();
    const movementId = randomUUID();
    const push = await context.app.inject({
      method: 'POST',
      url: `${base}/sync/push`,
      headers: h,
      payload: {
        operations: [
          // A venda chega antes do cadastro do cliente: a fila pode fazer isso.
          { opId: randomUUID(), entity: 'produto', op: 'upsert', entityId: productId, payload: { id: productId, name: 'Areia', quantity: 50, unitValue: 2 } },
          { opId: randomUUID(), entity: 'movimentacao', op: 'movement', entityId: movementId, payload: { id: movementId, productId, productName: 'Areia', changeType: 'saida', quantity: -5, occurredAt: Date.now(), customerId, customerName: 'Obra da Rua 7', unitValue: 2 } },
          { opId: randomUUID(), entity: 'cliente', op: 'upsert', entityId: customerId, payload: { id: customerId, name: 'Obra da Rua 7', phone: null } },
        ],
      },
    });
    expect(push.statusCode).toBe(200);
    expect(push.json().results.map((r: { status: string }) => r.status)).toEqual(['aplicada', 'aplicada', 'aplicada']);

    const pull = (await context.app.inject({ method: 'GET', url: `${base}/sync/pull?cursor=0`, headers: h })).json();
    const cliente = pull.changes.find((c: { entity: string }) => c.entity === 'cliente');
    expect(cliente).toMatchObject({ deleted: false, data: { id: customerId, name: 'Obra da Rua 7' } });
    const venda = pull.changes.find((c: { entity: string; data: { id: string } }) => c.entity === 'movimentacao' && c.data.id === movementId);
    expect(venda.data).toMatchObject({ customerId, customerName: 'Obra da Rua 7', unitValue: 2 });

    const ficha = (await context.app.inject({ method: 'GET', url: `${base}/customers/${customerId}`, headers: user.authHeader })).json();
    expect(ficha).toMatchObject({ purchases: 1, units: 5, value: 10 });

    // Exclusão pelo app vira lápide no pull.
    const cursor = pull.nextCursor;
    await context.app.inject({
      method: 'POST',
      url: `${base}/sync/push`,
      headers: h,
      payload: { operations: [{ opId: randomUUID(), entity: 'cliente', op: 'delete', entityId: customerId, payload: { id: customerId, deletedAt: Date.now() } }] },
    });
    const depois = (await context.app.inject({ method: 'GET', url: `${base}/sync/pull?cursor=${cursor}`, headers: h })).json();
    expect(depois.changes).toEqual([expect.objectContaining({ entity: 'cliente', deleted: true })]);
  });

  it('o gratuito cadastra até 5 clientes; o Equipe não tem teto', async () => {
    const user = await registerUser(context, { installId: 'aparelho-clientes-03-000000000000000' });
    const ws = await empresa(user);
    const h = user.authHeader;
    const base = `/v1/workspaces/${ws}`;
    for (let i = 1; i <= 5; i += 1) {
      expect((await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: `Cliente ${i}` } })).statusCode).toBe(201);
    }
    const sexto = await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: 'Cliente 6' } });
    expect(sexto.statusCode).toBe(403);
    expect(JSON.stringify(sexto.json())).toContain('PLAN_LIMIT_REACHED');

    const ent = (await context.app.inject({ method: 'GET', url: `${base}/entitlement`, headers: h })).json();
    expect(ent.limits.customers).toBe(5);
    expect(ent.usage.customers).toBe(5);

    await assinar(ws);
    expect((await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: 'Cliente 6' } })).statusCode).toBe(201);
  });
});
