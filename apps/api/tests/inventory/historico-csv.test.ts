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

/** Pedido de suporte #1024: só as saídas que valeram, e a planilha igual à tela. */
describe('histórico sem estornos e em planilha', () => {
  it('oculta estornos e estornadas, e exporta com os filtros da tela', async () => {
    const user = await registerUser(context, { installId: 'aparelho-historico-csv-000000000000' });
    const h = user.authHeader;
    const ws = (await context.app.inject({ method: 'POST', url: '/v1/workspaces', headers: h, payload: { name: 'Blocos NE' } })).json().id as string;
    const base = `/v1/workspaces/${ws}`;

    const produto = await context.app.inject({
      method: 'POST',
      url: `${base}/products`,
      headers: h,
      payload: { name: '=Bloco 14; "liso"', quantity: 100, unit: 'kg', unitValue: 3.5 },
    });
    const productId = produto.json().id as string;
    const maria = (await context.app.inject({ method: 'POST', url: `${base}/customers`, headers: h, payload: { name: 'Maria Obras' } })).json();

    const mover = (type: 'entrada' | 'saida', quantity: number, customerId?: string) =>
      context.app.inject({ method: 'POST', url: `${base}/movements`, headers: h, payload: { productId, type, quantity, customerId } });

    expect((await mover('saida', 10, maria.id)).statusCode).toBe(201);
    const estornada = await mover('saida', 4, maria.id);
    expect((await mover('saida', 2.5)).statusCode).toBe(201);
    const entradaEstornada = await mover('entrada', 7);
    for (const movimento of [estornada, entradaEstornada]) {
      const cancel = await context.app.inject({ method: 'POST', url: `${base}/movements/${movimento.json().movementId}/cancel`, headers: h, payload: {} });
      expect(cancel.statusCode).toBe(201);
    }

    const listar = async (query: string) =>
      (await context.app.inject({ method: 'GET', url: `${base}/movements?${query}`, headers: h })).json();

    // "Saídas" sozinho ainda mostra a estornada e o estorno da entrada (que tira do estoque).
    expect((await listar('direction=out')).total).toBe(4);
    const valeram = await listar('direction=out&hideReversed=true');
    expect(valeram.items.map((m: { quantity: number }) => m.quantity)).toEqual([-2.5, -10]);
    // Sem tipo: some o par estornado de cada lado; fica o cadastro e as duas saídas.
    expect((await listar('hideReversed=true')).items.every((m: { type: string; reversedBy: string | null }) => m.type !== 'cancelamento' && !m.reversedBy)).toBe(true);

    const csv = await context.app.inject({ method: 'GET', url: `${base}/movements.csv?direction=out&hideReversed=true`, headers: h });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.startsWith('﻿Data;Produto;Tipo;Quantidade;Unidade;Cliente;Valor unitário;Valor total;Situação')).toBe(true);
    const linhas = csv.body.replace('﻿', '').trim().split('\r\n');
    expect(linhas).toHaveLength(3);
    // Nome perigoso vira texto (sem fórmula) e o `;` do nome não quebra a coluna.
    expect(linhas[2]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2};"'=Bloco 14; ""liso""";Saída;-10;kg;Maria Obras;"3,50";"35,00";/);
    expect(linhas[1]).toContain(';"-2,5";kg;;"3,50";"8,75";');

    // Sem filtros: entra tudo, com a situação de cada linha.
    const tudo = (await context.app.inject({ method: 'GET', url: `${base}/movements.csv`, headers: h })).body;
    expect(tudo).toContain(';Estornada;');
    expect(tudo).toContain(';Estorno;');

    // Filtro por cliente, igual ao da tela.
    const daMaria = (await context.app.inject({ method: 'GET', url: `${base}/movements.csv?customerId=${maria.id}&hideReversed=true`, headers: h })).body;
    expect(daMaria.trim().split('\r\n')).toHaveLength(2);

    // Uso interno (#1025): só o nome da coluna muda.
    const liga = await context.app.inject({ method: 'PATCH', url: base, headers: h, payload: { settings: { internalUse: true } } });
    expect(liga.statusCode).toBe(200);
    const interno = (await context.app.inject({ method: 'GET', url: `${base}/movements.csv`, headers: h })).body;
    expect(interno).toContain(';Unidade;Funcionário;Valor unitário;');
    expect(interno.split('\r\n').slice(1)).toEqual(tudo.split('\r\n').slice(1));

    expect((await context.app.inject({ method: 'GET', url: `${base}/movements.csv?page=2`, headers: h })).statusCode).toBe(400);
  });
});
