import { randomUUID } from 'node:crypto';

import { sql, type SQL } from 'drizzle-orm';

import type { Transaction } from '../../platform/db/client.js';
import { AppError, ErrorCode, notFound } from '../../platform/http/errors.js';
import { Feature, planLimitReached } from '../billing/plan-limits.js';
import { SyncService } from '../sync/sync.service.js';
import type { Operation, OperationResult } from '../sync/sync.schemas.js';
import type { InventoryContext } from './inventory.service.js';
import type { CreateCustomerBody, ListCustomersQuery, UpdateCustomerBody } from './inventory.schemas.js';
import { chartRange, inRange, rangeView, resolveRange, type Range, type RangeQuery } from './period.js';

type Row = Record<string, unknown>;

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));
const iso = (value: unknown): string | null => (value ? new Date(value as string).toISOString() : null);

/** Busca sem acento e sem caixa, como a de produtos. */
const FOLD_FROM = 'áàâãäåéèêëíìîïóòôõöúùûüçñ';
const FOLD_TO = 'aaaaaaeeeeiiiiooooouuuucn';
const fold = (column: SQL): SQL => sql`translate(lower(coalesce(${column}, '')), ${FOLD_FROM}, ${FOLD_TO})`;
const foldText = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Saídas que contam como compra: tipo saída (ou o legado "venda") ainda não
 * estornadas. Quantidade e valor vêm positivos. O valor usa o preço guardado
 * na própria saída e, nas antigas (antes do retrato existir), o preço de hoje.
 */
function salesCte(workspaceId: string, when: SQL = sql`true`): SQL {
  return sql`
    WITH vendas AS (
      SELECT m.id, m.customer_id, m.product_id, coalesce(p.name, m.product_name) AS product_name, p.unit,
             m.occurred_at,
             -m.quantity AS qty,
             -m.quantity * coalesce(m.unit_value, p.unit_value, 0) AS val
      FROM stock_movements m
      LEFT JOIN products p ON p.workspace_id = m.workspace_id AND p.id = m.product_id
      WHERE m.workspace_id = ${workspaceId}
        AND m.type IN ('saida', 'venda')
        -- Empréstimo não é venda, com ou sem cliente.
        AND m.loan_to IS NULL
        AND ${when}
        AND NOT EXISTS (
          SELECT 1 FROM stock_movements r
          WHERE r.workspace_id = m.workspace_id AND r.reverses_movement_id = m.id
        )
    )`;
}

function customerView(row: Row) {
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    phone: text(row['phone']),
    email: text(row['email']),
    document: text(row['document']),
    note: text(row['note']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at']),
    /** Compras (saídas não estornadas), desde sempre. */
    purchases: num(row['purchases']),
    units: num(row['units']),
    value: num(row['value']),
    lastPurchaseAt: iso(row['last_purchase_at']),
  };
}

export type CustomerView = ReturnType<typeof customerView>;

/**
 * Clientes: cadastro opcional, ligado às saídas.
 *
 * Como em produtos, toda escrita vira operação do protocolo de sincronização
 * (`cliente:upsert` / `cliente:delete`) e passa por `SyncService.push` — os
 * aparelhos recebem pelo `pull` o que foi feito no navegador.
 */
export class CustomersService {
  private readonly sync = new SyncService();

  async list(tx: Transaction, workspaceId: string, query: ListCustomersQuery) {
    const filters: SQL[] = [sql`c.workspace_id = ${workspaceId}`, sql`c.deleted_at IS NULL`];
    if (query.q) {
      const term = `%${foldText(query.q)}%`;
      filters.push(
        sql`(${fold(sql`c.name`)} LIKE ${term} OR coalesce(c.phone, '') LIKE ${`%${query.q}%`} OR ${fold(sql`c.document`)} LIKE ${term})`,
      );
    }
    const order =
      query.sort === 'value'
        ? sql`coalesce(s.value, 0) DESC, lower(c.name)`
        : query.sort === 'recent'
          ? sql`s.last_purchase_at DESC NULLS LAST, lower(c.name)`
          : sql`lower(c.name)`;
    const rows = await tx.execute<Row>(sql`
      ${salesCte(workspaceId)}
      SELECT c.*, s.purchases, s.units, s.value, s.last_purchase_at, count(*) OVER ()::int AS full_total
      FROM customers c
      LEFT JOIN (
        SELECT customer_id, count(*)::int AS purchases, sum(qty) AS units, sum(val) AS value, max(occurred_at) AS last_purchase_at
        FROM vendas WHERE customer_id IS NOT NULL GROUP BY customer_id
      ) s ON s.customer_id = c.id
      WHERE ${sql.join(filters, sql` AND `)}
      ORDER BY ${order}
      LIMIT 2000
    `);
    return { items: rows.rows.map(customerView), total: num(rows.rows[0]?.['full_total']) };
  }

  /**
   * Ficha do cliente: dados, totais e os produtos que ele mais leva.
   * Compras, unidades, valor e produtos são do período; primeira e última
   * compra são de sempre (dizem há quanto tempo é cliente e se sumiu).
   */
  async get(tx: Transaction, workspaceId: string, customerId: string, query: RangeQuery = { period: 'all' }) {
    const range = resolveRange(query);
    const within = inRange(sql`occurred_at`, range);
    const rows = await tx.execute<Row>(sql`
      ${salesCte(workspaceId)}
      SELECT c.*,
             (SELECT count(*)::int FROM vendas WHERE customer_id = c.id AND ${within}) AS purchases,
             (SELECT sum(qty) FROM vendas WHERE customer_id = c.id AND ${within}) AS units,
             (SELECT sum(val) FROM vendas WHERE customer_id = c.id AND ${within}) AS value,
             (SELECT max(occurred_at) FROM vendas WHERE customer_id = c.id) AS last_purchase_at,
             (SELECT min(occurred_at) FROM vendas WHERE customer_id = c.id) AS first_purchase_at,
             (SELECT count(*)::int FROM vendas WHERE customer_id = c.id) AS lifetime_purchases
      FROM customers c
      WHERE c.workspace_id = ${workspaceId} AND c.id = ${customerId} AND c.deleted_at IS NULL
    `);
    const row = rows.rows[0];
    if (!row) throw notFound('Cliente não encontrado.');
    const products = await tx.execute<Row>(sql`
      ${salesCte(workspaceId)}
      SELECT product_id, max(product_name) AS product_name, max(unit) AS unit,
             count(*)::int AS purchases, sum(qty) AS units, sum(val) AS value
      FROM vendas WHERE customer_id = ${customerId} AND ${within}
      GROUP BY product_id ORDER BY sum(val) DESC, sum(qty) DESC LIMIT 10
    `);
    return {
      ...customerView(row),
      range: rangeView(range),
      /** Compras de sempre, para a tela saber se o vazio é do período ou do cliente. */
      lifetimePurchases: num(row['lifetime_purchases']),
      firstPurchaseAt: iso(row['first_purchase_at']),
      topProducts: products.rows.map((p) => ({
        productId: text(p['product_id']),
        productName: text(p['product_name']) ?? '(produto removido)',
        unit: text(p['unit']),
        purchases: num(p['purchases']),
        units: num(p['units']),
        value: num(p['value']),
      })),
    };
  }

  async create(tx: Transaction, ctx: InventoryContext, body: CreateCustomerBody, limit: number | null) {
    const id = body.id ?? randomUUID();
    const existing = await tx.execute<Row>(
      sql`SELECT deleted_at FROM customers WHERE workspace_id = ${ctx.workspaceId} AND id = ${id}`,
    );
    // Repetir o envio (mesmo id) não conta duas vezes contra o limite.
    if (existing.rows.length === 0 && limit !== null) {
      const count = await tx.execute<{ total: number }>(
        sql`SELECT count(*)::int AS total FROM customers WHERE workspace_id = ${ctx.workspaceId} AND deleted_at IS NULL`,
      );
      const current = count.rows[0]?.total ?? 0;
      if (current >= limit) {
        throw planLimitReached({
          feature: Feature.CUSTOMERS,
          limit,
          current: current + 1,
          planKey: ctx.plan.planKey,
          message: `O plano gratuito guarda até ${limit} clientes. Assine o Equipe para cadastrar sem limite.`,
        });
      }
    }
    await this.upsert(tx, ctx, id, body);
    return this.get(tx, ctx.workspaceId, id);
  }

  async update(tx: Transaction, ctx: InventoryContext, customerId: string, body: UpdateCustomerBody) {
    const current = await this.get(tx, ctx.workspaceId, customerId);
    const merged = {
      name: body.name ?? current.name,
      phone: body.phone !== undefined ? body.phone : current.phone,
      email: body.email !== undefined ? body.email : current.email,
      document: body.document !== undefined ? body.document : current.document,
      note: body.note !== undefined ? body.note : current.note,
    };
    await this.upsert(tx, ctx, customerId, merged);
    return this.get(tx, ctx.workspaceId, customerId);
  }

  async remove(tx: Transaction, ctx: InventoryContext, customerId: string): Promise<void> {
    await this.get(tx, ctx.workspaceId, customerId);
    const operation: Operation = {
      opId: randomUUID(),
      entity: 'cliente',
      op: 'delete',
      entityId: customerId,
      payload: { id: customerId, deletedAt: Date.now() },
    };
    await this.apply(tx, ctx, operation);
  }

  /**
   * Relatório de clientes no período: quem compra mais, quem compra menos,
   * quanto das saídas tem cliente e quem sumiu (comprava e parou).
   */
  async report(tx: Transaction, workspaceId: string, query: RangeQuery) {
    const range: Range = resolveRange(query);
    const cte = salesCte(workspaceId, inRange(sql`m.occurred_at`, range));
    const chart = salesCte(workspaceId, chartRange(sql`m.occurred_at`, range));
    const perCustomer = sql`
      SELECT c.id, c.name, count(v.id)::int AS purchases, coalesce(sum(v.qty), 0) AS units,
             coalesce(sum(v.val), 0) AS value, max(v.occurred_at) AS last_purchase_at
      FROM customers c
      JOIN vendas v ON v.customer_id = c.id
      WHERE c.workspace_id = ${workspaceId} AND c.deleted_at IS NULL
      GROUP BY c.id, c.name`;

    const [totals, ranking, daily, inactive, customersCount] = await Promise.all([
      tx.execute<Row>(sql`
        ${cte}
        SELECT count(*)::int AS sales,
               coalesce(sum(qty), 0) AS units,
               coalesce(sum(val), 0) AS value,
               count(*) FILTER (WHERE customer_id IS NOT NULL)::int AS sales_with_customer,
               coalesce(sum(val) FILTER (WHERE customer_id IS NOT NULL), 0) AS value_with_customer,
               count(DISTINCT customer_id)::int AS buying_customers
        FROM vendas
      `),
      tx.execute<Row>(sql`${cte} ${perCustomer} ORDER BY value DESC, units DESC, lower(c.name)`),
      tx.execute<Row>(sql`
        ${chart}
        SELECT to_char(occurred_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
               count(*)::int AS sales, coalesce(sum(val), 0) AS value,
               count(*) FILTER (WHERE customer_id IS NOT NULL)::int AS sales_with_customer
        FROM vendas GROUP BY 1 ORDER BY 1
      `),
      // Compraram antes do período e nada dentro dele: a lista de quem chamar de volta.
      range.open
        ? Promise.resolve({ rows: [] as Row[] })
        : tx.execute<Row>(sql`
            ${salesCte(workspaceId)}
            SELECT c.id, c.name, max(v.occurred_at) AS last_purchase_at, count(v.id)::int AS purchases
            FROM customers c JOIN vendas v ON v.customer_id = c.id
            WHERE c.workspace_id = ${workspaceId} AND c.deleted_at IS NULL
              AND v.occurred_at < ${range.from}
              AND NOT EXISTS (
                SELECT 1 FROM vendas d WHERE d.customer_id = c.id AND d.occurred_at >= ${range.from} AND d.occurred_at < ${range.to}
              )
            GROUP BY c.id, c.name
            ORDER BY max(v.occurred_at) DESC LIMIT 20
          `),
      tx.execute<{ total: number }>(
        sql`SELECT count(*)::int AS total FROM customers WHERE workspace_id = ${workspaceId} AND deleted_at IS NULL`,
      ),
    ]);

    const t = totals.rows[0] ?? {};
    const all = ranking.rows.map((r) => ({
      id: r['id'] as string,
      name: r['name'] as string,
      purchases: num(r['purchases']),
      units: num(r['units']),
      value: num(r['value']),
      lastPurchaseAt: iso(r['last_purchase_at']),
    }));
    const sales = num(t['sales']);
    const buying = num(t['buying_customers']);
    const valueWithCustomer = num(t['value_with_customer']);
    return {
      period: range.period,
      range: rangeView(range),
      customers: customersCount.rows[0]?.total ?? 0,
      totals: {
        sales,
        units: num(t['units']),
        value: num(t['value']),
        salesWithCustomer: num(t['sales_with_customer']),
        valueWithCustomer,
        buyingCustomers: buying,
        /** Valor médio por compra com cliente. */
        averageTicket: num(t['sales_with_customer']) > 0 ? valueWithCustomer / num(t['sales_with_customer']) : 0,
      },
      top: all.slice(0, 10),
      // Os que menos compraram — entre os que compraram no período; os que não
      // compraram nada estão em `inactive`.
      bottom: all.length > 10 ? all.slice(-5).reverse() : [],
      ranking: all,
      daily: daily.rows.map((d) => ({
        day: d['day'] as string,
        sales: num(d['sales']),
        value: num(d['value']),
        salesWithCustomer: num(d['sales_with_customer']),
      })),
      inactive: inactive.rows.map((r) => ({
        id: r['id'] as string,
        name: r['name'] as string,
        purchases: num(r['purchases']),
        lastPurchaseAt: iso(r['last_purchase_at']),
      })),
    };
  }

  private async upsert(
    tx: Transaction,
    ctx: InventoryContext,
    id: string,
    fields: { name: string; phone?: string | null; email?: string | null; document?: string | null; note?: string | null },
  ): Promise<void> {
    const operation: Operation = {
      opId: randomUUID(),
      entity: 'cliente',
      op: 'upsert',
      entityId: id,
      payload: {
        id,
        name: fields.name,
        phone: fields.phone || null,
        email: fields.email || null,
        document: fields.document || null,
        note: fields.note || null,
      },
    };
    await this.apply(tx, ctx, operation);
  }

  private async apply(tx: Transaction, ctx: InventoryContext, operation: Operation): Promise<OperationResult> {
    const { results } = await this.sync.push(tx, ctx.workspaceId, ctx.userId, null, ctx.permissions, { operations: [operation] }, ctx.plan);
    const result = results[0];
    if (!result) throw new AppError(500, ErrorCode.INTERNAL, 'A alteração não foi processada.');
    if (result.status === 'aplicada' || result.status === 'duplicada') return result;
    const status = result.code === ErrorCode.MISSING_PERMISSION ? 403 : result.code === ErrorCode.VALIDATION_FAILED ? 400 : 409;
    throw new AppError(status, (result.code as never) ?? ErrorCode.CONFLICT, result.message ?? 'A alteração não foi aceita.');
  }
}
