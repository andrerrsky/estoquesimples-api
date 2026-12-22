import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { todayInStore } from '../../src/modules/inventory/period.js';
import { createTestApp, registerUser, resetDatabase, type TestContext } from '../helpers/test-app.js';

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

const somarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('empréstimo e devolução', () => {
  it('empresta, devolve em partes e dá baixa', async () => {
    const { call, produto } = await empresa();
    const furadeira = await produto({ name: 'Furadeira', quantity: 5, unit: 'un', unitValue: 300 });
    const ontem = somarDias(todayInStore(), -1);

    const saida = await call('POST', '/movements', { productId: furadeira, type: 'saida', quantity: 3, loanTo: ' João ', loanDueOn: ontem });
    expect(saida.status).toBe(201);
    expect(saida.body.product.quantity).toBe(2);
    const id = saida.body.movementId as string;

    const abertos = (await call('GET', '/loans')).body;
    expect(abertos.summary).toEqual({ open: 1, overdue: 1, people: 1, total: 1 });
    expect(abertos.items[0]).toMatchObject({ id, productName: 'Furadeira', loanTo: 'João', quantity: 3, returned: 0, pending: 3, overdue: true, daysLeft: -1, canReturn: true });
    expect((await call('GET', '/loans?filter=overdue&q=joao')).body.total).toBe(1);
    expect((await call('GET', '/loans/borrowers')).body.items).toEqual(['João']);

    // Devolver mais do que saiu não passa; em parte, sim — e repetir o envio não soma.
    expect((await call('POST', `/loans/${id}/return`, { quantity: 4 })).status).toBe(409);
    const devolucao = randomUUID();
    const parcial = await call('POST', `/loans/${id}/return`, { id: devolucao, quantity: 1 });
    expect(parcial.status).toBe(201);
    expect(parcial.body.product.quantity).toBe(3);
    expect((await call('POST', `/loans/${id}/return`, { id: devolucao, quantity: 1 })).body.product.quantity).toBe(3);
    expect((await call('GET', '/loans')).body.items[0]).toMatchObject({ returned: 1, pending: 2 });

    // Com devolução feita, a saída não pode ser estornada (voltaria duas vezes).
    expect((await call('POST', `/movements/${id}/cancel`, {})).status).toBe(409);
    // Estornar a devolução reabre o que faltava.
    expect((await call('POST', `/movements/${devolucao}/cancel`, {})).status).toBe(201);
    expect((await call('GET', '/loans')).body.items[0]).toMatchObject({ returned: 0, pending: 3 });

    // Sem quantidade: devolve o resto.
    expect((await call('POST', `/loans/${id}/return`, {})).body.product.quantity).toBe(5);
    expect((await call('GET', '/loans')).body.total).toBe(0);
    expect((await call('GET', '/loans?filter=closed')).body.items[0]).toMatchObject({ id, pending: 0, overdue: false, canReturn: false });
    expect((await call('POST', `/loans/${id}/return`, {})).status).toBe(409);
  });

  it('empréstimo estornado some da lista, e não conta como venda em relatório nenhum', async () => {
    const { call, produto } = await empresa();
    const p = await produto({ name: 'Serra', quantity: 10, unit: 'un', unitValue: 100 });
    await call('POST', '/movements', { productId: p, type: 'saida', quantity: 1 });
    const emprestimo = (await call('POST', '/movements', { productId: p, type: 'saida', quantity: 4, loanTo: 'Ana' })).body.movementId;
    await call('POST', `/loans/${emprestimo}/return`, { quantity: 2 });

    const resumo = (await call('GET', '/reports/summary?period=30d')).body;
    expect(resumo.movements.exits).toMatchObject({ count: 1, quantity: 1, value: 100 });
    expect(resumo.movements.entries).toMatchObject({ count: 0, quantity: 0 });
    expect((await call('GET', '/reports/customers?period=30d')).body.totals).toMatchObject({ sales: 1, units: 1 });
    expect((await call('GET', '/reports/analysis')).body.items[0]).toMatchObject({ outflow: 1 });

    const outro = (await call('POST', '/movements', { productId: p, type: 'saida', quantity: 1, loanTo: 'ana' })).body.movementId;
    expect((await call('GET', '/loans')).body.summary).toMatchObject({ open: 2, people: 1 });
    expect((await call('POST', `/movements/${outro}/cancel`, {})).status).toBe(201);
    expect((await call('GET', '/loans')).body.summary).toMatchObject({ open: 1, total: 1 });
    expect((await call('POST', `/loans/${outro}/return`, {})).status).toBe(409);
  });

  it('é do Equipe, mas quem deixa de assinar ainda dá baixa no que está na rua', async () => {
    const gratuita = await empresa(false);
    const p = await gratuita.produto({ name: 'Trena', quantity: 2, unit: 'un' });
    const recusa = await gratuita.call('POST', '/movements', { productId: p, type: 'saida', quantity: 1, loanTo: 'Zé' });
    expect(recusa.status).toBe(403);
    expect(recusa.body.code ?? recusa.body.error?.code).toBe('SUBSCRIPTION_REQUIRED');

    const paga = await empresa();
    const q = await paga.produto({ name: 'Trena', quantity: 2, unit: 'un' });
    const id = (await paga.call('POST', '/movements', { productId: q, type: 'saida', quantity: 1, loanTo: 'Zé' })).body.movementId;
    await paga.cancelarAssinatura();
    expect((await paga.call('GET', '/loans')).body.total).toBe(1);
    expect((await paga.call('POST', `/loans/${id}/return`, {})).status).toBe(201);
  });
});

describe('caminhões', () => {
  it('soma a carga, acusa excesso, fecha a carga e desconta estorno', async () => {
    const { call, produto } = await empresa();
    const bloco = await produto({ name: 'Bloco 14', quantity: 1000, unit: 'un', unitWeightKg: 12.5 });
    const areia = await produto({ name: 'Areia', quantity: 5000, unit: 'kg' });
    const semPeso = await produto({ name: 'Argamassa', quantity: 50, unit: 'saco' });

    const criado = await call('POST', '/vehicles', { name: ' Mercedes 1113 ', plate: 'abc1d23', maxWeightKg: 8000 });
    expect(criado.status).toBe(201);
    expect(criado.body).toMatchObject({ name: 'Mercedes 1113', plate: 'ABC1D23', maxWeightKg: 8000, load: { items: 0, weightKg: 0, overweight: false } });
    const id = criado.body.id as string;
    const sair = (productId: string, quantity: number, extra = {}) => call('POST', '/movements', { productId, type: 'saida', quantity, vehicleId: id, ...extra });

    expect((await sair(bloco, 400)).status).toBe(201); // 5.000 kg
    expect((await sair(semPeso, 2)).status).toBe(201);
    expect((await call('GET', '/vehicles')).body.items[0].load).toMatchObject({ items: 2, weightKg: 5000, itemsWithoutWeight: 1, overweight: false });

    const excesso = await sair(areia, 3500); // passa do limite: registra e avisa
    expect(excesso.status).toBe(201);
    const detalhe = (await call('GET', `/vehicles/${id}`)).body;
    expect(detalhe.load).toMatchObject({ weightKg: 8500, overweight: true });
    expect(detalhe.loadItems.map((i: { productName: string }) => i.productName)).toEqual(['Areia', 'Argamassa', 'Bloco 14']);

    await call('POST', `/movements/${excesso.body.movementId}/cancel`, {});
    expect((await call('GET', `/vehicles/${id}`)).body.load).toMatchObject({ weightKg: 5000, items: 2, overweight: false });

    // Saída de ontem não entra na carga de hoje.
    await sair(bloco, 100, { occurredAt: new Date(Date.now() - 48 * 3_600_000).toISOString() });
    expect((await call('GET', `/vehicles/${id}`)).body.load.weightKg).toBe(5000);

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await call('POST', `/vehicles/${id}/new-load`)).body.load).toMatchObject({ items: 0, weightKg: 0 });
    await sair(bloco, 10, { weightKg: 130 }); // peso corrigido na hora
    expect((await call('GET', `/vehicles/${id}`)).body.load.weightKg).toBe(130);

    // Renomear acompanha as saídas e não mexe na carga; excluir preserva o histórico.
    expect((await call('PATCH', `/vehicles/${id}`, { name: 'Caminhão azul', maxWeightKg: null })).body).toMatchObject({ maxWeightKg: null, load: { weightKg: 130 } });
    const historico = (await call('GET', `/movements?vehicleId=${id}`)).body;
    expect(historico.items.every((m: { vehicleName: string }) => m.vehicleName === 'Caminhão azul')).toBe(true);
    expect((await call('DELETE', `/vehicles/${id}`)).status).toBe(204);
    expect((await call('GET', '/vehicles')).body.items).toEqual([]);
    expect((await call('GET', `/movements?vehicleId=${id}`)).body.total).toBe(historico.total);
    expect((await sair(bloco, 1)).status).toBe(404);
  });

  it('é do Equipe', async () => {
    const { call } = await empresa(false);
    expect((await call('POST', '/vehicles', { name: 'Fiorino' })).status).toBe(403);
    expect((await call('GET', '/vehicles')).body.items).toEqual([]);
  });

  it('não vaza entre empresas', async () => {
    const a = await empresa();
    const b = await empresa();
    const id = (await a.call('POST', '/vehicles', { name: 'Truck', maxWeightKg: 100 })).body.id;
    expect((await b.call('GET', `/vehicles/${id}`)).status).toBe(404);
    const p = await b.produto({ name: 'X', quantity: 5, unit: 'un' });
    expect((await b.call('POST', '/movements', { productId: p, type: 'saida', quantity: 1, vehicleId: id })).status).toBe(404);
  });
});

describe('sincronização', () => {
  const op = (entity: string, kind: string, payload: Record<string, unknown>, baseRev?: number) => ({ opId: randomUUID(), entity, op: kind, entityId: payload['id'], ...(baseRev !== undefined ? { baseRev } : {}), payload });

  it('o app empresta e devolve sem internet, em qualquer ordem, e o pull devolve tudo', async () => {
    const { call } = await empresa();
    const [produto, caminhao, saida, volta] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const agora = Date.now();
    const r = await call('POST', '/sync/push', {
      operations: [
        op('movimentacao', 'movement', { id: volta, productId: produto, changeType: 'entrada', quantity: 1, occurredAt: agora, loanTo: 'João', loanMovementId: saida }),
        op('movimentacao', 'movement', { id: saida, productId: produto, changeType: 'saida', quantity: -3, occurredAt: agora - 1000, loanTo: 'João', loanDueOn: '2027-01-10', vehicleId: caminhao, vehicleName: 'Truck', weightKg: 30 }),
        op('movimentacao', 'movement', { id: randomUUID(), productId: produto, changeType: 'cadastro', quantity: 10, occurredAt: agora - 2000 }),
        op('produto', 'upsert', { id: produto, name: 'Martelete', quantity: 10, unitWeightKg: 10 }),
        op('veiculo', 'upsert', { id: caminhao, name: 'Truck', plate: null, maxWeightKg: 4000, note: null, loadStartedAt: null }),
      ],
    }, SYNC);
    expect(r.status).toBe(200);
    expect(r.body.results.map((x: { status: string }) => x.status)).toEqual(Array(5).fill('aplicada'));
    expect((await call('GET', '/loans')).body.items[0]).toMatchObject({ pending: 2, returned: 1, dueOn: '2027-01-10' });
    expect((await call('GET', `/products/${produto}`)).body).toMatchObject({ quantity: 8, unitWeightKg: 10 });

    const pull = (await call('GET', '/sync/pull?cursor=0', undefined, SYNC)).body.changes as Array<{ entity: string; deleted: boolean; data: Record<string, unknown> }>;
    expect(pull.find((c) => c.data['id'] === saida)?.data).toMatchObject({ loanTo: 'João', loanDueOn: '2027-01-10', vehicleId: caminhao, vehicleName: 'Truck', weightKg: 30 });
    expect(pull.find((c) => c.data['id'] === volta)?.data).toMatchObject({ loanMovementId: saida });
    expect(pull.find((c) => c.entity === 'veiculo')?.data).toMatchObject({ name: 'Truck', maxWeightKg: 4000 });
    expect(pull.find((c) => c.entity === 'produto')?.data).toMatchObject({ unitWeightKg: 10 });

    const fim = await call('POST', '/sync/push', { operations: [op('veiculo', 'delete', { id: caminhao, deletedAt: agora })] }, SYNC);
    expect(fim.body.results[0].status).toBe('aplicada');
    const lapide = (await call('GET', '/sync/pull?cursor=0', undefined, SYNC)).body.changes.find((c: { entity: string }) => c.entity === 'veiculo');
    expect(lapide.deleted).toBe(true);
  });

  it('versão antiga do app edita o produto sem apagar o peso', async () => {
    const { call, produto } = await empresa();
    const id = await produto({ name: 'Bloco', quantity: 1, unit: 'un', unitWeightKg: 12 });
    const r = await call('POST', '/sync/push', { operations: [op('produto', 'upsert', { id, name: 'Bloco novo', quantity: 1, unit: 'un', previous: { name: 'Bloco' } }, 0)] }, SYNC);
    expect(r.body.results[0].status).toBe('aplicada');
    expect((await call('GET', `/products/${id}`)).body).toMatchObject({ name: 'Bloco novo', unitWeightKg: 12 });
  });
});

describe('quem não usa', () => {
  it('a planilha do histórico continua com as mesmas colunas', async () => {
    const { call, produto } = await empresa();
    const p = await produto({ name: 'Café', quantity: 5, unit: 'un' });
    await call('POST', '/movements', { productId: p, type: 'saida', quantity: 1 });
    const cabecalho = async () => ((await call('GET', '/movements.csv')).body as string).replace('\uFEFF', '').split('\r\n')[0];
    expect(await cabecalho()).toBe('Data;Produto;Tipo;Quantidade;Unidade;Cliente;Valor unitário;Valor total;Situação;Lote;Observação;Registrado por');
    await call('POST', '/movements', { productId: p, type: 'saida', quantity: 1, loanTo: 'Bia' });
    expect(await cabecalho()).toMatch(/Registrado por;Emprestado para;Devolver até$/);
  });
});
