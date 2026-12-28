import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestApp, registerUser, resetDatabase, type TestContext } from '../helpers/test-app.js';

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

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Empresa pronta, com ou sem assinatura, e um atalho para chamar a API dela. */
async function empresa(assinante = true) {
  const user = await registerUser(context, { installId: `aparelho-${randomUUID()}` });
  const criada = await context.app.inject({ method: 'POST', url: '/v1/workspaces', headers: user.authHeader, payload: { name: 'Almoxarifado' } });
  const ws = criada.json().id as string;
  const assinar = async () => {
    const token = `token-${randomUUID()}`;
    const sealed = context.services.purchaseTokens;
    await context.services.db.execute(sql`
      INSERT INTO subscriptions (workspace_id, plan_key, purchase_token_hash, purchase_token_enc, google_product_id, state, last_verified_at, current_period_end)
      VALUES (${ws}::uuid, 'basico', ${sealed.hash(token)}, ${sealed.encrypt(token)}, 'assinatura', 'ativa', now(), now() + interval '20 days')`);
  };
  if (assinante) await assinar();
  const call = async (method: Method, path: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const response = await context.app.inject({
      method,
      url: `/v1/workspaces/${ws}${path}`,
      headers: { ...user.authHeader, ...headers },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.statusCode, body: (response.body && response.headers['content-type']?.toString().includes('json') ? response.json() : response.body) as any };
  };
  const produto = async (dados: Record<string, unknown>) => {
    const r = await call('POST', '/products', dados);
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const cancelarAssinatura = () => context.services.db.execute(sql`DELETE FROM subscriptions WHERE workspace_id = ${ws}::uuid`);
  return { ws, user, call, produto, cancelarAssinatura };
}


const RISCO = [[40, 180, 80, 60, 120, 180, 160, 60, 200, 180]];

describe('nome e assinatura de quem retira', () => {
  it('guarda a assinatura do consumo e do empréstimo, e acha pelo nome', async () => {
    const { call, produto } = await empresa();
    const luva = await produto({ name: 'Luva', quantity: 10, unit: 'un' });
    const consumo = await call('POST', '/movements', { productId: luva, type: 'saida', quantity: 2, takenBy: ' José ', signature: RISCO });
    expect(consumo.status).toBe(201);
    const emprestimo = await call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1, loanTo: 'Ana', takenBy: 'Outro', signature: RISCO });
    expect(emprestimo.status).toBe(201);
    await call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1 });

    const achadas = (await call('GET', '/movements?q=jose')).body;
    expect(achadas.total).toBe(1);
    expect(achadas.items[0]).toMatchObject({ takenBy: 'José', loanTo: null, signed: true });
    expect((await call('GET', '/movements?q=ana')).body.items[0]).toMatchObject({ takenBy: null, loanTo: 'Ana', signed: true });
    expect((await call('GET', '/loans')).body.items[0].signed).toBe(true);
    expect((await call('GET', '/loans/borrowers')).body.items.sort()).toEqual(['Ana', 'José']);

    const lida = await call('GET', `/movements/${consumo.body.movementId}/signature`);
    expect(lida.status).toBe(200);
    expect(lida.body.strokes).toEqual(RISCO);
    const csv = (await call('GET', '/movements.csv')).body as string;
    expect(csv.split('\r\n')[0]).toContain('Retirado por;Assinado');

    // O estorno diz de quem era, mas ninguém assinou o estorno.
    const estorno = await call('POST', `/movements/${consumo.body.movementId}/cancel`, {});
    expect(estorno.status).toBe(201);
    expect((await call('GET', '/movements?q=jose&direction=adjust')).body.items[0]).toMatchObject({ takenBy: 'José', signed: false });
  });

  it('não aceita assinatura sem nome, vazia ou fora do quadro', async () => {
    const { call, produto } = await empresa();
    const luva = await produto({ name: 'Luva', quantity: 10, unit: 'un' });
    const tentar = (extra: object) => call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1, ...extra });
    expect((await tentar({ signature: RISCO })).status).toBe(400);
    for (const signature of [[], [[1, 1]], [[1, 1, 2, 2, 3, 3, 4, 4, 5]], [[1, 1, 2, 2, 3, 3, 4, 4, 5, 241]], [[1, 1, 2, 2, 3, 3, 4, 4, 601, 5]]]) {
      expect((await tentar({ takenBy: 'José', signature })).status).toBe(400);
    }
    expect((await call('GET', '/movements?direction=out')).body.total).toBe(0);
  });

  it('reenviar não duplica nem põe assinatura numa saída antiga', async () => {
    const { call, produto } = await empresa();
    const luva = await produto({ name: 'Luva', quantity: 10, unit: 'un' });
    const id = randomUUID();
    const corpo = { id, productId: luva, type: 'saida', quantity: 1, takenBy: 'José', signature: RISCO };
    await call('POST', '/movements', corpo);
    const repetida = await call('POST', '/movements', corpo);
    expect(repetida.status).toBe(201);
    expect(repetida.body.product.quantity).toBe(9);

    const antiga = randomUUID();
    await call('POST', '/movements', { id: antiga, productId: luva, type: 'saida', quantity: 1 });
    await call('POST', '/movements', { ...corpo, id: antiga });
    expect((await call('GET', `/movements/${antiga}/signature`)).status).toBe(404);
  });

  it('é do plano Equipe para criar; ver continua depois', async () => {
    const paga = await empresa();
    const luva = await paga.produto({ name: 'Luva', quantity: 10, unit: 'un' });
    const saida = await paga.call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1, takenBy: 'José', signature: RISCO });
    await paga.cancelarAssinatura();
    expect((await paga.call('GET', `/movements/${saida.body.movementId}/signature`)).status).toBe(200);
    const recusada = await paga.call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1, takenBy: 'José' });
    expect(recusada.status).toBe(403);
    expect(recusada.body.error?.code ?? recusada.body.code).toBe('SUBSCRIPTION_REQUIRED');
    expect((await paga.call('POST', '/movements', { productId: luva, type: 'saida', quantity: 1 })).status).toBe(201);

    // Outra empresa não enxerga, mesmo sabendo o id.
    const outra = await empresa();
    expect((await outra.call('GET', `/movements/${saida.body.movementId}/signature`)).status).toBe(404);
  });

  it('o aparelho manda a assinatura na fila e os outros sabem que ela existe', async () => {
    const { call, produto } = await empresa();
    const luva = await produto({ name: 'Luva', quantity: 10, unit: 'un' });
    const saida = (extra: object) => {
      const id = randomUUID();
      const payload = { id, productId: luva, changeType: 'saida', quantity: -1, occurredAt: Date.now(), ...extra };
      return { opId: randomUUID(), entity: 'movimentacao', op: 'movement', entityId: id, payload };
    };
    const enviar = (operations: object[]) => call('POST', '/sync/push', { operations }, { 'x-sync-protocol': '1' });
    const assinada = saida({ takenBy: 'José', signature: RISCO });
    const emprestada = saida({ loanTo: 'Ana', signature: RISCO });
    const semNome = saida({ signature: RISCO });
    // Desenho estragado não pode prender a saída nem o resto do lote.
    const estragada = saida({ takenBy: 'Rui', signature: [[1, 1, 9999, 2]] });
    const resposta = await enviar([assinada, emprestada, semNome, estragada]);
    expect(resposta.status).toBe(200);
    expect(resposta.body.results.map((r: { status: string }) => r.status)).toEqual(Array(4).fill('aplicada'));

    expect((await call('GET', `/movements/${assinada.entityId}/signature`)).body.strokes).toEqual(RISCO);
    // Reenvio com outra operação e outro desenho: fica o primeiro.
    const repetida = await enviar([{ ...assinada, opId: randomUUID(), payload: { ...assinada.payload, signature: [[1, 1, 2, 2, 3, 3, 4, 4, 5, 5]] } }]);
    expect(repetida.body.results[0].status).toBe('duplicada');
    expect((await call('GET', `/movements/${assinada.entityId}/signature`)).body.strokes).toEqual(RISCO);

    const lidas = (await call('GET', '/sync/pull?cursor=0', undefined, { 'x-sync-protocol': '1' })).body.changes as { data: Record<string, unknown> }[];
    const de = (id: string) => lidas.find((change) => change.data['id'] === id)?.data;
    expect(de(assinada.entityId)).toMatchObject({ takenBy: 'José', signed: true });
    expect(de(assinada.entityId)).not.toHaveProperty('signature');
    expect(de(emprestada.entityId)).toMatchObject({ loanTo: 'Ana', signed: true });
    expect(de(semNome.entityId)).toMatchObject({ signed: false });
    expect(de(estragada.entityId)).toMatchObject({ takenBy: 'Rui', signed: false });
  });
});
