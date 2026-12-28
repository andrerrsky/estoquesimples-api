import { sql, type SQL } from 'drizzle-orm';

import type { Transaction } from '../../platform/db/client.js';
import type { ListLoansQuery } from './inventory.schemas.js';

type Row = Record<string, unknown>;

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));

const FOLD_FROM = 'áàâãäåéèêëíìîïóòôõöúùûüçñ';
const FOLD_TO = 'aaaaaaeeeeiiiiooooouuuucn';
const fold = (column: SQL): SQL => sql`translate(lower(coalesce(${column}, '')), ${FOLD_FROM}, ${FOLD_TO})`;
const foldText = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Hoje no fuso da loja: a data combinada é dia de calendário. */
const TODAY = sql`(now() AT TIME ZONE 'America/Sao_Paulo')::date`;

/**
 * Empréstimos não estornados, com o que já voltou. A devolução soma com sinal,
 * então o estorno de uma devolução (negativo, ligado ao mesmo empréstimo)
 * reabre o que faltava sem nenhum caso especial. `greatest` protege de duas
 * devoluções feitas sem internet em aparelhos diferentes.
 */
function loansCte(workspaceId: string): SQL {
  return sql`
    WITH loans AS (
      SELECT m.id, m.product_id, coalesce(p.name, m.product_name) AS product_name, p.unit, p.deleted_at AS product_deleted_at,
             m.loan_to, m.loan_due_on, m.occurred_at, m.note, u.name AS created_by_name,
             -m.quantity AS quantity,
             coalesce(d.returned, 0) AS returned,
             greatest(-m.quantity - coalesce(d.returned, 0), 0) AS pending,
             d.last_return_at,
             EXISTS (SELECT 1 FROM movement_signatures g WHERE g.workspace_id = m.workspace_id AND g.movement_id = m.id) AS signed
      FROM stock_movements m
      LEFT JOIN products p ON p.workspace_id = m.workspace_id AND p.id = m.product_id
      LEFT JOIN users u ON u.id = m.created_by
      LEFT JOIN LATERAL (
        SELECT sum(r.quantity) AS returned, max(r.occurred_at) FILTER (WHERE r.quantity > 0) AS last_return_at
        FROM stock_movements r
        WHERE r.workspace_id = m.workspace_id AND r.loan_movement_id = m.id
      ) d ON true
      WHERE m.workspace_id = ${workspaceId}
        AND m.loan_to IS NOT NULL AND m.loan_movement_id IS NULL
        AND m.type IN ('saida', 'venda') AND m.quantity < 0
        AND NOT EXISTS (
          SELECT 1 FROM stock_movements e
          WHERE e.workspace_id = m.workspace_id AND e.reverses_movement_id = m.id
        )
    )`;
}

function loanView(row: Row) {
  const due = (row['loan_due_on'] as string | null) ?? null;
  const today = row['today'] as string;
  const pending = num(row['pending']);
  const daysLeft = due === null ? null : Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return {
    id: row['id'] as string,
    productId: (row['product_id'] as string | null) ?? null,
    productName: text(row['product_name']) ?? '(produto removido)',
    unit: text(row['unit']),
    loanTo: row['loan_to'] as string,
    dueOn: due,
    /** Dias até a data combinada; negativo = atrasado. Pronto daqui por causa do fuso. */
    daysLeft,
    overdue: pending > 0 && daysLeft !== null && daysLeft < 0,
    occurredAt: new Date(row['occurred_at'] as string).toISOString(),
    note: text(row['note']),
    signed: row['signed'] === true,
    createdByName: text(row['created_by_name']),
    quantity: num(row['quantity']),
    returned: num(row['returned']),
    pending,
    lastReturnAt: row['last_return_at'] ? new Date(row['last_return_at'] as string).toISOString() : null,
    canReturn: pending > 0 && row['product_id'] !== null && row['product_deleted_at'] === null,
  };
}

export type LoanView = ReturnType<typeof loanView>;

/** Leitura dos empréstimos. A gravação é movimentação e mora em `InventoryService`. */
export class LoansService {
  async list(tx: Transaction, workspaceId: string, query: ListLoansQuery) {
    const filters: SQL[] = [
      query.filter === 'closed' ? sql`l.pending = 0` : sql`l.pending > 0`,
      ...(query.filter === 'overdue' ? [sql`l.loan_due_on < ${TODAY}`] : []),
    ];
    if (query.q) {
      const term = `%${foldText(query.q)}%`;
      filters.push(sql`(${fold(sql`l.loan_to`)} LIKE ${term} OR ${fold(sql`l.product_name`)} LIKE ${term})`);
    }
    const where = sql.join(filters, sql` AND `);
    // Em aberto: o prazo que vence antes vem na frente; sem prazo, o mais antigo.
    const order =
      query.filter === 'closed'
        ? sql`l.last_return_at DESC NULLS LAST, l.id`
        : sql`l.loan_due_on ASC NULLS LAST, l.occurred_at ASC, l.id`;

    const cte = loansCte(workspaceId);
    const rows = await tx.execute<Row>(sql`
      ${cte} SELECT l.*, ${TODAY}::text AS today FROM loans l WHERE ${where}
      ORDER BY ${order} LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
    `);
    const total = await tx.execute<{ total: number }>(sql`${cte} SELECT count(*)::int AS total FROM loans l WHERE ${where}`);
    const summary = await tx.execute<Row>(sql`
      ${cte}
      SELECT count(*) FILTER (WHERE pending > 0)::int AS open,
             count(*) FILTER (WHERE pending > 0 AND loan_due_on < ${TODAY})::int AS overdue,
             count(DISTINCT lower(btrim(loan_to))) FILTER (WHERE pending > 0)::int AS people,
             count(*)::int AS total
      FROM loans
    `);
    const s = summary.rows[0] ?? {};
    return {
      items: rows.rows.map(loanView),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
      summary: { open: num(s['open']), overdue: num(s['overdue']), people: num(s['people']), total: num(s['total']) },
    };
  }

  /** Quem já levou ou retirou algo, para sugerir o nome na próxima saída (mais recente primeiro). */
  async borrowers(tx: Transaction, workspaceId: string) {
    const rows = await tx.execute<{ name: string }>(sql`
      SELECT (array_agg(btrim(coalesce(loan_to, taken_by)) ORDER BY occurred_at DESC))[1] AS name
      FROM stock_movements
      WHERE workspace_id = ${workspaceId} AND (loan_to IS NOT NULL OR taken_by IS NOT NULL)
      GROUP BY lower(btrim(coalesce(loan_to, taken_by)))
      ORDER BY max(occurred_at) DESC LIMIT 300
    `);
    return { items: rows.rows.map((row) => row.name) };
  }
}
