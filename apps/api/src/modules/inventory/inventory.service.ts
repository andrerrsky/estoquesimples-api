import { createHash, randomUUID } from 'node:crypto';

import { and, eq, sql, type SQL } from 'drizzle-orm';

import type { Transaction } from '../../platform/db/client.js';
import { movementSignatures } from '../../platform/db/schema/index.js';
import { AppError, ErrorCode, conflict, notFound } from '../../platform/http/errors.js';
import { Feature, countLiveProducts, planLimitReached, productLimitMessage } from '../billing/plan-limits.js';
import { nextChangeSeq } from '../sync/change-seq.js';
import type { PlanContext } from '../sync/initial-upload.service.js';
import { SyncService } from '../sync/sync.service.js';
import type { OperationResult } from '../sync/sync.schemas.js';
import type {
  BulkBody,
  CreateMovementBody,
  CreateProductBody,
  ImportRow,
  ListBatchesQuery,
  ListMovementsQuery,
  MovementsCsvQuery,
  ListProductsQuery,
  ReturnLoanBody,
  UpdateProductBody,
} from './inventory.schemas.js';
import { csvCell } from '../export/export.service.js';
import { TIME_ZONE, chartRange, inRange, rangeView, resolveRange, type RangeQuery } from './period.js';
import { fractionMessage, hasFraction, isValidUnit, isWholeUnit, unitWeightKg } from './units.js';

/**
 * Quem está operando, já autorizado pela rota: empresa, usuário, permissões
 * do papel e o plano em vigor (teto de produtos).
 */
export interface InventoryContext {
  workspaceId: string;
  userId: string;
  permissions: ReadonlySet<string>;
  plan: PlanContext;
}

type Row = Record<string, unknown>;

interface Operation {
  opId: string;
  entity: 'produto' | 'movimentacao' | 'cliente' | 'veiculo';
  op: 'upsert' | 'delete' | 'movement';
  entityId: string;
  baseRev?: number | null;
  payload: Record<string, unknown>;
}

const EDITABLE_FIELDS = ['name', 'description', 'unitValue', 'unitCost', 'unitWeightKg', 'minStock', 'unit', 'category', 'supplier', 'location', 'sku', 'barcode', 'photoHash'] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];

const MOVEMENT_LABEL: Record<string, string> = {
  entrada: 'entrada',
  compra: 'entrada',
  saida: 'saída',
  venda: 'saída',
  ajuste: 'ajuste',
  edicao: 'ajuste',
  cadastro: 'cadastro',
  importacao: 'importação',
  cancelamento: 'estorno',
};

/**
 * Entrada ou saída "de verdade" nos relatórios. Empréstimo e devolução ficam
 * de fora (vão para "outros"): a furadeira que saiu e voltou não é venda nem
 * compra, e contá-la inflaria os dois lados.
 */
const TRADE_SQL = sql`(m.type IN ('entrada','compra','saida','venda') AND m.loan_to IS NULL)`;

/** Estoque baixo: a mesma regra da lista e dos relatórios do app. */
const LOW_STOCK_SQL = sql`(p.quantity_cache <= 0 OR (p.min_stock > 0 AND p.quantity_cache <= p.min_stock))`;

/** Busca sem acento e sem caixa, como a do app. */
const FOLD_FROM = 'áàâãäåéèêëíìîïóòôõöúùûüçñ';
const FOLD_TO = 'aaaaaaeeeeiiiiooooouuuucn';
const fold = (column: SQL): SQL => sql`translate(lower(coalesce(${column}, '')), ${FOLD_FROM}, ${FOLD_TO})`;
const foldText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
/** Número que pode faltar de verdade (custo não informado não é custo zero). */
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));
const iso = (value: unknown): string | null => (value ? new Date(value as string).toISOString() : null);

/** UUID estável a partir de uma semente: repetir a requisição repete o id. */
function derivedUuid(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function productView(row: Row) {
  const quantity = num(row['quantity_cache']);
  const minStock = num(row['min_stock']);
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    description: text(row['description']),
    quantity,
    unitValue: num(row['unit_value']),
    unitCost: numOrNull(row['unit_cost']),
    unitWeightKg: numOrNull(row['unit_weight_kg']),
    minStock,
    unit: text(row['unit']),
    category: text(row['category']),
    supplier: text(row['supplier']),
    location: text(row['location']),
    sku: text(row['sku']),
    barcode: text(row['barcode']),
    photoHash: text(row['photo_hash']),
    rev: Number(row['rev']),
    lowStock: quantity <= 0 || (minStock > 0 && quantity <= minStock),
    outOfStock: quantity <= 0,
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at']),
  };
}

export type ProductView = ReturnType<typeof productView>;

/**
 * Um lote em estoque.
 *
 * `daysToExpire` vem pronto porque a conta de "quantos dias faltam" precisa
 * ser feita no fuso do negócio: no navegador de quem está em outro fuso, a
 * meia-noite cai em outro dia e o lote vence cedo ou tarde demais.
 */
function batchView(row: Row) {
  const expiresOn = (row['expires_on'] as string | null) ?? null;
  const hoje = (row['hoje'] as string | null) ?? null;
  const dias =
    expiresOn && hoje
      ? Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000)
      : null;
  return {
    productId: row['product_id'] as string,
    productName: text(row['product_name']),
    unit: text(row['unit']),
    batchCode: text(row['batch_code']),
    manufacturedOn: (row['manufactured_on'] as string | null) ?? null,
    expiresOn,
    quantity: num(row['quantity']),
    daysToExpire: dias,
    expired: dias !== null && dias < 0,
  };
}

export type BatchView = ReturnType<typeof batchView>;


/** Teto da planilha do histórico; acima disso, pede-se um período menor. */
const MAX_CSV_MOVEMENTS = 50_000;

const CSV_DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** Como a web e o app mostram (`MovementDisplay`). */
const MOVEMENT_TYPE_LABEL: Record<string, string> = {
  entrada: 'Entrada',
  compra: 'Entrada',
  saida: 'Saída',
  venda: 'Saída',
  ajuste: 'Ajuste',
  edicao: 'Ajuste',
  cadastro: 'Cadastro',
  importacao: 'Importação',
  cancelamento: 'Estorno',
};

/** Número com vírgula decimal, sem separador de milhar (o Excel em pt-BR lê como número). */
function decimal(value: number, digits?: number): string {
  const text = digits === undefined ? String(Number(value.toFixed(3))) : value.toFixed(digits);
  return text.replace('.', ',');
}

/**
 * Filtros do histórico, iguais na tela e na planilha (`movementsCsv`).
 * Aplicados por fora da CTE para o "estoque depois" ver todas as linhas.
 */
function movementFilters(query: MovementsCsvQuery): SQL {
  const filters: SQL[] = [sql`true`];
  if (query.productId) filters.push(sql`m.product_id = ${query.productId}`);
  if (query.customerId) filters.push(sql`m.customer_id = ${query.customerId}`);
  if (query.vehicleId) filters.push(sql`m.vehicle_id = ${query.vehicleId}`);
  if (query.direction === 'in') filters.push(sql`m.quantity > 0`);
  if (query.direction === 'out') filters.push(sql`m.quantity < 0`);
  if (query.direction === 'adjust') filters.push(sql`m.type IN ('ajuste', 'edicao', 'cancelamento')`);
  if (query.hideReversed === 'true') filters.push(sql`m.type <> 'cancelamento' AND m.reversed_by IS NULL`);
  if (query.from) filters.push(sql`m.occurred_at >= ${query.from}`);
  if (query.to) filters.push(sql`m.occurred_at <= ${query.to}`);
  if (query.q) {
    const term = `%${foldText(query.q)}%`;
    // Também por quem retirou ou levou: "o que o João pegou?" é a pergunta do almoxarifado.
    filters.push(sql`(${fold(sql`coalesce(m.current_name, m.product_name)`)} LIKE ${term} OR ${fold(sql`coalesce(m.loan_to, m.taken_by, '')`)} LIKE ${term})`);
  }
  return sql.join(filters, sql` AND `);
}

/**
 * Movimentações com o que a tela mostra ao lado de cada uma. "Estoque depois"
 * é reconstruído de trás para frente a partir do saldo atual, como no app:
 * saldo − soma do que veio depois. A janela precisa ver todas as
 * movimentações do produto, por isso o filtro vem depois.
 */
function movementsCte(workspaceId: string, productId?: string): SQL {
  const scope = productId
    ? sql`sm.workspace_id = ${workspaceId} AND sm.product_id = ${productId}`
    : sql`sm.workspace_id = ${workspaceId}`;
  return sql`
      WITH m AS (
        SELECT sm.id, sm.product_id, sm.product_name, sm.type, sm.quantity, sm.note, sm.occurred_at, sm.recorded_at,
               sm.reverses_movement_id, sm.change_seq,
               sm.batch_code, sm.manufactured_on, sm.expires_on,
               sm.customer_id, sm.customer_name, sm.unit_value AS movement_unit_value,
               sm.loan_to, sm.loan_due_on, sm.loan_movement_id, sm.taken_by, sm.vehicle_id, sm.vehicle_name, sm.weight_kg,
               p.name AS current_name, p.unit, p.deleted_at AS product_deleted_at, p.unit_value AS product_unit_value,
               CASE WHEN sm.product_id IS NULL OR p.id IS NULL THEN NULL ELSE
                 p.quantity_cache - coalesce(sum(sm.quantity) OVER (
                   PARTITION BY sm.product_id ORDER BY sm.occurred_at DESC, sm.change_seq DESC
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
               END AS balance_after,
               (SELECT r.id FROM stock_movements r
                 WHERE r.workspace_id = sm.workspace_id AND r.reverses_movement_id = sm.id LIMIT 1) AS reversed_by,
               EXISTS (SELECT 1 FROM movement_signatures g WHERE g.workspace_id = sm.workspace_id AND g.movement_id = sm.id) AS signed,
               u.name AS created_by_name
        FROM stock_movements sm
        LEFT JOIN products p ON p.workspace_id = sm.workspace_id AND p.id = sm.product_id
        LEFT JOIN users u ON u.id = sm.created_by
        WHERE ${scope}
      )`;
}

function movementView(row: Row) {
  const quantity = num(row['quantity']);
  const type = String(row['type']);
  const occurredAt = new Date(row['occurred_at'] as string);
  const recordedAt = new Date(row['recorded_at'] as string);
  const reversed = row['reversed_by'] !== null && row['reversed_by'] !== undefined;
  return {
    id: row['id'] as string,
    productId: (row['product_id'] as string | null) ?? null,
    productName: text(row['current_name']) ?? text(row['product_name']) ?? '(produto removido)',
    productDeleted: row['product_id'] === null || row['product_deleted_at'] !== null,
    unit: text(row['unit']),
    type,
    quantity,
    note: text(row['note']),
    occurredAt: occurredAt.toISOString(),
    recordedAt: recordedAt.toISOString(),
    /** Lançada bem depois de acontecer (data retroativa). */
    lateEntry: recordedAt.getTime() - occurredAt.getTime() > 12 * 3_600_000,
    reversesMovementId: (row['reverses_movement_id'] as string | null) ?? null,
    reversedBy: (row['reversed_by'] as string | null) ?? null,
    batchCode: text(row['batch_code']),
    manufacturedOn: (row['manufactured_on'] as string | null) ?? null,
    expiresOn: (row['expires_on'] as string | null) ?? null,
    customerId: (row['customer_id'] as string | null) ?? null,
    customerName: text(row['customer_name']),
    unitValue: numOrNull(row['movement_unit_value']),
    loanTo: text(row['loan_to']),
    loanDueOn: (row['loan_due_on'] as string | null) ?? null,
    loanMovementId: (row['loan_movement_id'] as string | null) ?? null,
    takenBy: text(row['taken_by']),
    signed: row['signed'] === true,
    vehicleId: (row['vehicle_id'] as string | null) ?? null,
    vehicleName: text(row['vehicle_name']),
    weightKg: numOrNull(row['weight_kg']),
    balanceAfter: row['balance_after'] === null || row['balance_after'] === undefined ? null : num(row['balance_after']),
    createdByName: text(row['created_by_name']),
    canCancel: !reversed && type !== 'cancelamento' && row['product_id'] !== null && row['product_deleted_at'] === null,
  };
}

/**
 * Estoque para a aplicação web.
 *
 * Leitura: consultas diretas, paginadas, dentro do contexto da empresa (RLS).
 * Escrita: toda alteração vira uma operação do protocolo de sincronização e
 * passa por `SyncService.push` — as mesmas regras do app (mesclagem por
 * campo, conflitos, permissões por tipo de movimentação, teto do plano,
 * saldo derivado das movimentações) e a mesma sequência de alterações, de
 * modo que os aparelhos recebem pelo `pull` o que foi feito no navegador.
 * Não existe um segundo caminho de escrita para divergir do primeiro.
 */
export class InventoryService {
  private readonly sync = new SyncService();

  // -------------------------------------------------------------------------
  // Leitura
  // -------------------------------------------------------------------------

  async listProducts(tx: Transaction, workspaceId: string, query: ListProductsQuery) {
    const search: SQL[] = [sql`p.workspace_id = ${workspaceId}`, sql`p.deleted_at IS NULL`];
    if (query.q) {
      const term = `%${foldText(query.q)}%`;
      search.push(sql`(
        ${fold(sql`p.name`)} LIKE ${term} OR ${fold(sql`p.category`)} LIKE ${term} OR ${fold(sql`p.sku`)} LIKE ${term}
        OR ${fold(sql`p.barcode`)} LIKE ${term} OR ${fold(sql`p.location`)} LIKE ${term}
        OR ${fold(sql`p.description`)} LIKE ${term} OR ${fold(sql`p.supplier`)} LIKE ${term}
      )`);
    }
    if (query.category !== undefined) {
      search.push(query.category === '' ? sql`coalesce(p.category, '') = ''` : sql`p.category = ${query.category}`);
    }
    const base = sql.join(search, sql` AND `);
    const where = query.lowStock === 'true' ? sql`${base} AND ${LOW_STOCK_SQL}` : base;

    const direction = query.order === 'desc' ? sql`DESC` : sql`ASC`;
    const orderBy = {
      name: sql`${fold(sql`p.name`)} ${direction}`,
      quantity: sql`p.quantity_cache ${direction}, ${fold(sql`p.name`)} ASC`,
      value: sql`(p.quantity_cache * p.unit_value) ${direction}, ${fold(sql`p.name`)} ASC`,
      updated: sql`p.updated_at ${direction}`,
    }[query.sort];

    const [rows, counts] = await Promise.all([
      tx.execute<Row>(sql`
        SELECT p.* FROM products p WHERE ${where}
        ORDER BY ${orderBy}
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `),
      tx.execute<{ total: number; low: number }>(sql`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE ${LOW_STOCK_SQL})::int AS low
        FROM products p WHERE ${base}
      `),
    ]);
    const all = counts.rows[0]?.total ?? 0;
    const low = counts.rows[0]?.low ?? 0;
    return {
      items: rows.rows.map(productView),
      page: query.page,
      pageSize: query.pageSize,
      total: query.lowStock === 'true' ? low : all,
      counts: { all, lowStock: low },
    };
  }

  async getProduct(tx: Transaction, workspaceId: string, productId: string): Promise<ProductView> {
    const rows = await tx.execute<Row>(
      sql`SELECT p.* FROM products p WHERE p.workspace_id = ${workspaceId} AND p.id = ${productId} AND p.deleted_at IS NULL`,
    );
    const row = rows.rows[0];
    if (!row) throw notFound('Produto não encontrado.');
    return productView(row);
  }

  /** Valores já usados, para sugerir no formulário (categoria, fornecedor…). */
  async facets(tx: Transaction, workspaceId: string) {
    const distinct = async (column: SQL) =>
      (
        await tx.execute<{ value: string; count: number }>(sql`
          SELECT ${column} AS value, count(*)::int AS count FROM products p
          WHERE p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL AND coalesce(${column}, '') <> ''
          GROUP BY 1 ORDER BY lower(${column}) LIMIT 300
        `)
      ).rows;
    const [categories, suppliers, units, locations, uncategorized] = await Promise.all([
      distinct(sql`p.category`),
      distinct(sql`p.supplier`),
      distinct(sql`p.unit`),
      distinct(sql`p.location`),
      tx.execute<{ count: number }>(sql`
        SELECT count(*)::int AS count FROM products p
        WHERE p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL AND coalesce(p.category, '') = ''
      `),
    ]);
    return { categories, suppliers, units, locations, uncategorized: uncategorized.rows[0]?.count ?? 0 };
  }

  async listMovements(tx: Transaction, workspaceId: string, query: ListMovementsQuery) {
    const where = movementFilters(query);
    const cte = movementsCte(workspaceId, query.productId);
    const [rows, total] = await Promise.all([
      tx.execute<Row>(sql`
        ${cte} SELECT * FROM m WHERE ${where}
        ORDER BY m.occurred_at DESC, m.change_seq DESC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `),
      tx.execute<{ total: number }>(sql`${cte} SELECT count(*)::int AS total FROM m WHERE ${where}`),
    ]);
    return {
      items: rows.rows.map(movementView),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
    };
  }

  /**
   * O histórico filtrado como a pessoa vê na tela, para abrir no Excel em
   * português: `;` entre colunas, vírgula decimal, data no fuso da loja e
   * tipo por extenso. A extração completa (Importar e exportar) continua no
   * formato de troca de dados; esta é a planilha de quem quer conferir.
   */
  async movementsCsv(tx: Transaction, workspaceId: string, query: MovementsCsvQuery): Promise<{ csv: string; rows: number }> {
    const rows = await tx.execute<Row>(sql`
      ${movementsCte(workspaceId, query.productId)} SELECT * FROM m WHERE ${movementFilters(query)}
      ORDER BY m.occurred_at DESC, m.change_seq DESC
      LIMIT ${MAX_CSV_MOVEMENTS + 1}
    `);
    if (rows.rows.length > MAX_CSV_MOVEMENTS) {
      throw new AppError(
        413,
        ErrorCode.PAYLOAD_TOO_LARGE,
        'São movimentações demais para uma planilha. Escolha um período menor.',
      );
    }

    // "Uso interno" (Opções) troca o nome da coluna, como nas telas.
    const [settings] = (await tx.execute<Row>(sql`SELECT settings->'internalUse' = 'true'::jsonb AS internal_use FROM workspaces WHERE id = ${workspaceId}`)).rows;
    const internalUse = settings?.['internal_use'] === true;
    const header = ['Data', 'Produto', 'Tipo', 'Quantidade', 'Unidade', internalUse ? 'Funcionário' : 'Cliente', 'Valor unitário', 'Valor total', 'Situação', 'Lote', 'Observação', 'Registrado por'];
    const views = rows.rows.map((row) => ({ row, view: movementView(row) }));
    // Colunas dos controles opcionais só para quem os usa: a planilha dos
    // outros continua idêntica.
    const withLoans = views.some(({ view }) => view.loanTo !== null);
    const withTakers = views.some(({ view }) => view.takenBy !== null);
    const withSignatures = views.some(({ view }) => view.signed);
    const withVehicles = views.some(({ view }) => view.vehicleId !== null);
    if (withLoans) header.push('Emprestado para', 'Devolver até');
    if (withTakers) header.push('Retirado por');
    if (withSignatures) header.push('Assinado');
    if (withVehicles) header.push('Caminhão', 'Peso (kg)');
    const lines = [header.map(csvCell).join(';')];
    for (const { row, view } of views) {
      // Valor só faz sentido na venda: entrada e ajuste não têm preço de venda.
      const sale = (view.type === 'saida' || view.type === 'venda') && view.loanTo === null;
      const unitValue = sale ? (view.unitValue ?? numOrNull(row['product_unit_value'])) : null;
      const situation = view.reversedBy ? 'Estornada' : view.type === 'cancelamento' ? 'Estorno' : '';
      lines.push(
        [
          CSV_DATE.format(new Date(view.occurredAt)).replace(',', ''),
          view.productName,
          MOVEMENT_TYPE_LABEL[view.type] ?? view.type,
          decimal(view.quantity),
          view.unit ?? '',
          view.customerName ?? '',
          unitValue === null ? '' : decimal(unitValue, 2),
          unitValue === null ? '' : decimal(Math.abs(view.quantity) * unitValue, 2),
          situation,
          view.batchCode ?? '',
          view.note ?? '',
          view.createdByName ?? '',
          ...(withLoans ? [view.loanTo ?? '', view.loanDueOn ? view.loanDueOn.split('-').reverse().join('/') : ''] : []),
          ...(withTakers ? [view.takenBy ?? ''] : []),
          ...(withSignatures ? [view.signed ? 'Sim' : ''] : []),
          ...(withVehicles ? [view.vehicleName ?? '', view.weightKg === null ? '' : decimal(view.weightKg)] : []),
        ]
          .map(csvCell)
          .join(';'),
      );
    }
    // BOM: sem ele o Excel abre "Saída" como "SaÃ­da".
    return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, rows: rows.rows.length };
  }

  /**
   * Lotes em estoque, com a validade de cada um.
   *
   * Não existe tabela de lotes: o que entrou com lote está nas próprias
   * movimentações, e o que *ainda está em estoque* é uma conta sobre o saldo
   * do produto. A regra é a que o lojista já usa na prateleira — FEFO, sai
   * primeiro o que vence primeiro — então o saldo é distribuído de trás para
   * frente: o lote de validade mais distante é o último a sair e, por isso, o
   * primeiro a receber o que ainda há. Lote sem validade entra antes de todos
   * nessa fila (não há motivo para supor que já saiu).
   *
   * Consequência desejada: a soma dos lotes nunca passa do saldo do produto.
   * Se o produto tem mais saldo do que os lotes conhecidos (entradas antigas,
   * de antes de ligar o recurso), a diferença aparece em `withoutBatch` em
   * vez de ser inventada em algum lote.
   */
  async listBatches(tx: Transaction, workspaceId: string, query: ListBatchesQuery) {
    const scope: SQL[] = [
      sql`sm.workspace_id = ${workspaceId}`,
      sql`sm.product_id IS NOT NULL`,
      sql`(sm.batch_code IS NOT NULL OR sm.expires_on IS NOT NULL)`,
    ];
    if (query.productId) scope.push(sql`sm.product_id = ${query.productId}`);

    const hoje = sql`(now() AT TIME ZONE 'America/Sao_Paulo')::date`;
    const cte = sql`
      WITH lotes AS (
        SELECT sm.product_id, sm.batch_code, sm.manufactured_on, sm.expires_on,
               sum(sm.quantity) AS entrou
        FROM stock_movements sm
        WHERE ${sql.join(scope, sql` AND `)}
        GROUP BY sm.product_id, sm.batch_code, sm.manufactured_on, sm.expires_on
        HAVING sum(sm.quantity) > 0
      ),
      saldos AS (
        SELECT l.product_id, l.batch_code, l.manufactured_on, l.expires_on, l.entrou,
               p.name AS product_name, p.unit, p.min_stock, p.quantity_cache,
               -- Quanto do saldo do produto os lotes que saem depois deste já
               -- reservaram. O que passar disso é o que sobra para ele.
               greatest(
                 least(
                   l.entrou,
                   p.quantity_cache - coalesce(sum(l.entrou) OVER (
                     PARTITION BY l.product_id
                     ORDER BY (l.expires_on IS NULL) DESC, l.expires_on DESC, l.batch_code
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                   ), 0)
                 ),
                 0
               ) AS quantity
        FROM lotes l
        JOIN products p ON p.workspace_id = ${workspaceId} AND p.id = l.product_id AND p.deleted_at IS NULL
      ),
      vivos AS (SELECT * FROM saldos WHERE quantity > 0)`;

    const filtro =
      query.filter === 'expiring'
        ? sql`expires_on IS NOT NULL AND expires_on <= ${hoje} + ${`${query.window} days`}::interval`
        : sql`true`;

    const [rows, total, resumo] = await Promise.all([
      tx.execute<Row>(sql`
        ${cte}
        SELECT *, ${hoje} AS hoje FROM vivos WHERE ${filtro}
        ORDER BY expires_on ASC NULLS LAST, product_name ASC, batch_code ASC NULLS FIRST
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      `),
      tx.execute<{ total: number }>(sql`${cte} SELECT count(*)::int AS total FROM vivos WHERE ${filtro}`),
      tx.execute<Row>(sql`
        ${cte}
        SELECT
          count(*) FILTER (WHERE expires_on IS NOT NULL AND expires_on < ${hoje})::int AS expired,
          count(*) FILTER (WHERE expires_on IS NOT NULL AND expires_on >= ${hoje}
            AND expires_on <= ${hoje} + ${`${query.window} days`}::interval)::int AS expiring_soon,
          coalesce(sum(quantity) FILTER (WHERE expires_on IS NOT NULL AND expires_on < ${hoje}), 0) AS expired_quantity,
          count(*)::int AS tracked,
          coalesce(sum(quantity), 0) AS tracked_quantity
        FROM vivos
      `),
    ]);

    const semLote = await tx.execute<Row>(sql`
      ${cte}
      SELECT coalesce(sum(p.quantity_cache - coalesce(v.total, 0)), 0) AS without_batch
      FROM products p
      LEFT JOIN (SELECT product_id, sum(quantity) AS total FROM vivos GROUP BY product_id) v
        ON v.product_id = p.id
      WHERE p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL
        ${query.productId ? sql`AND p.id = ${query.productId}` : sql``}
        AND p.quantity_cache > coalesce(v.total, 0)
    `);

    const r = resumo.rows[0] ?? {};
    return {
      items: rows.rows.map(batchView),
      page: query.page,
      pageSize: query.pageSize,
      total: total.rows[0]?.total ?? 0,
      window: query.window,
      summary: {
        expired: Number(r['expired'] ?? 0),
        expiringSoon: Number(r['expiring_soon'] ?? 0),
        expiredQuantity: num(r['expired_quantity']),
        tracked: Number(r['tracked'] ?? 0),
        trackedQuantity: num(r['tracked_quantity']),
        /** Saldo que não está em lote nenhum (entradas de antes do recurso). */
        withoutBatch: num(semLote.rows[0]?.['without_batch']),
      },
    };
  }

  /** Números da tela inicial e dos relatórios. */
  async reportSummary(tx: Transaction, workspaceId: string, query: RangeQuery = { period: 'all' }) {
    const range = resolveRange(query);
    const active = sql`p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL`;

    const [totals, byUnit, topValue, lowStock, byCategory, movementTotals, daily] = await Promise.all([
      tx.execute<Row>(sql`
        SELECT count(*)::int AS products,
               coalesce(sum(p.quantity_cache * p.unit_value), 0) AS stock_value,
               -- Custo e lucro só contam produtos com custo informado: um
               -- custo ausente tratado como zero inflaria o lucro.
               coalesce(sum(p.quantity_cache * p.unit_cost) FILTER (WHERE p.unit_cost IS NOT NULL), 0) AS stock_cost_value,
               coalesce(sum(p.quantity_cache * (p.unit_value - p.unit_cost)) FILTER (WHERE p.unit_cost IS NOT NULL), 0) AS potential_profit,
               count(*) FILTER (WHERE p.unit_cost IS NULL)::int AS without_cost,
               count(*) FILTER (WHERE ${LOW_STOCK_SQL})::int AS to_restock,
               count(*) FILTER (WHERE p.quantity_cache <= 0)::int AS out_of_stock
        FROM products p WHERE ${active}
      `),
      tx.execute<Row>(sql`
        SELECT coalesce(nullif(p.unit, ''), 'un') AS unit, sum(p.quantity_cache) AS quantity
        FROM products p WHERE ${active} GROUP BY 1 ORDER BY 2 DESC LIMIT 12
      `),
      tx.execute<Row>(sql`
        SELECT p.id, p.name, p.quantity_cache, p.unit_value, p.unit, (p.quantity_cache * p.unit_value) AS total
        FROM products p WHERE ${active} AND p.quantity_cache * p.unit_value > 0
        ORDER BY total DESC LIMIT 10
      `),
      tx.execute<Row>(sql`
        SELECT p.id, p.name, p.quantity_cache, p.min_stock, p.unit, p.supplier, p.location
        FROM products p WHERE ${active} AND ${LOW_STOCK_SQL}
        ORDER BY CASE WHEN p.min_stock > 0 THEN p.quantity_cache / p.min_stock ELSE 0 END ASC, p.name
        LIMIT 200
      `),
      tx.execute<Row>(sql`
        SELECT coalesce(nullif(p.category, ''), '') AS category, count(*)::int AS products,
               sum(p.quantity_cache) AS quantity, sum(p.quantity_cache * p.unit_value) AS value
        FROM products p WHERE ${active} GROUP BY 1 ORDER BY products DESC, category LIMIT 200
      `),
      // Entradas e saídas "de verdade" (lançadas como tal); cadastros, ajustes
      // e estornos ficam à parte, como nos relatórios do app. O valor usa o
      // preço unitário atual do produto: é estimativa, não faturamento.
      tx.execute<Row>(sql`
        SELECT
          count(*) FILTER (WHERE ${TRADE_SQL} AND m.quantity > 0)::int AS entries,
          coalesce(sum(m.quantity) FILTER (WHERE ${TRADE_SQL} AND m.quantity > 0), 0) AS entries_quantity,
          coalesce(sum(m.quantity * coalesce(p.unit_value, 0)) FILTER (WHERE ${TRADE_SQL} AND m.quantity > 0), 0) AS entries_value,
          count(*) FILTER (WHERE ${TRADE_SQL} AND m.quantity < 0)::int AS exits,
          coalesce(sum(-m.quantity) FILTER (WHERE ${TRADE_SQL} AND m.quantity < 0), 0) AS exits_quantity,
          coalesce(sum(-m.quantity * coalesce(p.unit_value, 0)) FILTER (WHERE ${TRADE_SQL} AND m.quantity < 0), 0) AS exits_value,
          -- Lucro estimado das saídas: (preço − custo) atuais do produto. Saída
          -- de produto sem custo fica de fora e aparece à parte, em valor.
          coalesce(sum(-m.quantity * (p.unit_value - p.unit_cost)) FILTER (WHERE ${TRADE_SQL} AND m.quantity < 0 AND p.unit_cost IS NOT NULL), 0) AS exits_profit,
          coalesce(sum(-m.quantity * coalesce(p.unit_value, 0)) FILTER (WHERE ${TRADE_SQL} AND m.quantity < 0 AND p.unit_cost IS NULL), 0) AS exits_value_without_cost,
          count(*) FILTER (WHERE NOT ${TRADE_SQL})::int AS others,
          coalesce(sum(m.quantity * coalesce(p.unit_value, 0)) FILTER (WHERE NOT ${TRADE_SQL}), 0) AS others_value
        FROM stock_movements m
        LEFT JOIN products p ON p.workspace_id = m.workspace_id AND p.id = m.product_id
        WHERE m.workspace_id = ${workspaceId} AND ${inRange(sql`m.occurred_at`, range)}
      `),
      tx.execute<Row>(sql`
        SELECT to_char(date_trunc('day', m.occurred_at AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') AS day,
               coalesce(sum(m.quantity) FILTER (WHERE m.quantity > 0), 0) AS entries,
               coalesce(sum(-m.quantity) FILTER (WHERE m.quantity < 0), 0) AS exits
        FROM stock_movements m
        WHERE m.workspace_id = ${workspaceId}
          -- Mesmo recorte dos totais acima: só entradas e saídas lançadas
          -- como tal, para o gráfico fechar com os números do período.
          AND ${TRADE_SQL}
          AND ${chartRange(sql`m.occurred_at`, range)}
        GROUP BY 1 ORDER BY 1
      `),
    ]);

    const t = totals.rows[0] ?? {};
    const mv = movementTotals.rows[0] ?? {};
    return {
      period: range.period,
      range: rangeView(range),
      products: num(t['products']),
      stockValue: num(t['stock_value']),
      /** Valor do estoque pelo preço de custo (só produtos com custo). */
      stockCostValue: num(t['stock_cost_value']),
      /** Quanto o estoque atual renderia de lucro vendido pelo preço atual. */
      potentialProfit: num(t['potential_profit']),
      /** Produtos ativos sem custo informado (ficam fora das duas contas acima). */
      productsWithoutCost: num(t['without_cost']),
      toRestock: num(t['to_restock']),
      outOfStock: num(t['out_of_stock']),
      itemsByUnit: byUnit.rows.map((row) => ({ unit: String(row['unit']), quantity: num(row['quantity']) })),
      topValue: topValue.rows.map((row) => ({
        id: row['id'] as string,
        name: row['name'] as string,
        quantity: num(row['quantity_cache']),
        unitValue: num(row['unit_value']),
        unit: text(row['unit']),
        total: num(row['total']),
      })),
      lowStock: lowStock.rows.map((row) => ({
        id: row['id'] as string,
        name: row['name'] as string,
        quantity: num(row['quantity_cache']),
        minStock: num(row['min_stock']),
        unit: text(row['unit']),
        supplier: text(row['supplier']),
        location: text(row['location']),
      })),
      byCategory: byCategory.rows.map((row) => ({
        category: String(row['category'] ?? ''),
        products: num(row['products']),
        quantity: num(row['quantity']),
        value: num(row['value']),
      })),
      movements: {
        entries: { count: num(mv['entries']), quantity: num(mv['entries_quantity']), value: num(mv['entries_value']) },
        exits: {
          count: num(mv['exits']),
          quantity: num(mv['exits_quantity']),
          value: num(mv['exits_value']),
          estimatedProfit: num(mv['exits_profit']),
          valueWithoutCost: num(mv['exits_value_without_cost']),
        },
        others: { count: num(mv['others']), value: num(mv['others_value']) },
      },
      daily: daily.rows.map((row) => ({ day: String(row['day']), entries: num(row['entries']), exits: num(row['exits']) })),
    };
  }

  /**
   * Análise Avançada: consumo médio, previsão de esgotamento e giro, nos
   * últimos 90 dias. Mesmas fórmulas do app (`AnalyticsActivity`).
   */
  async analysis(tx: Transaction, workspaceId: string) {
    const rows = await tx.execute<Row>(sql`
      SELECT p.id, p.name, p.quantity_cache, p.min_stock, p.unit,
             coalesce(sum(-m.quantity) FILTER (WHERE m.quantity < 0 AND m.loan_to IS NULL), 0) AS outflow,
             coalesce(sum(m.quantity) FILTER (WHERE m.quantity >= 0 AND m.loan_to IS NULL), 0) AS inflow,
             min(m.occurred_at) AS first_movement
      FROM products p
      JOIN stock_movements m ON m.workspace_id = p.workspace_id AND m.product_id = p.id
       AND m.occurred_at > now() - interval '90 days'
      WHERE p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL
      GROUP BY p.id
    `);
    const analyzed = await countLiveProducts(tx, workspaceId);
    const now = Date.now();

    const items = rows.rows.map((row) => {
      const stock = num(row['quantity_cache']);
      const minStock = num(row['min_stock']);
      const outflow = num(row['outflow']);
      const days = Math.max(1, Math.floor((now - new Date(row['first_movement'] as string).getTime()) / 86_400_000));
      const avgDaily = outflow > 0 ? outflow / days : 0;
      const daysUntilStockOut = avgDaily > 0 ? stock / avgDaily : null;
      const turnover = stock > 0 ? outflow / stock : null;
      const speed = avgDaily >= 5 ? 'rapido' : avgDaily >= 1 ? 'medio' : avgDaily > 0 ? 'lento' : 'parado';
      const priority =
        daysUntilStockOut !== null && daysUntilStockOut > 0 && daysUntilStockOut <= 7
          ? 'urgente'
          : daysUntilStockOut !== null && daysUntilStockOut > 7 && daysUntilStockOut <= 15
            ? 'breve'
            : minStock > 0 && stock <= minStock
              ? 'atencao'
              : null;
      return {
        id: row['id'] as string,
        name: row['name'] as string,
        unit: text(row['unit']),
        stock,
        minStock,
        outflow,
        inflow: num(row['inflow']),
        days,
        avgDaily,
        daysUntilStockOut,
        stockOutDate: daysUntilStockOut !== null ? new Date(now + daysUntilStockOut * 86_400_000).toISOString() : null,
        turnover,
        speed,
        priority,
      };
    });

    return {
      windowDays: 90,
      summary: {
        analyzed,
        withMovement: items.length,
        urgent: items.filter((item) => item.priority === 'urgente').length,
        soon: items.filter((item) => item.priority === 'breve').length,
        attention: items.filter((item) => item.priority === 'atencao').length,
        fast: items.filter((item) => item.speed === 'rapido').length,
        slow: items.filter((item) => item.speed === 'lento' || item.speed === 'parado').length,
      },
      items: items.sort((a, b) => (a.daysUntilStockOut ?? Infinity) - (b.daysUntilStockOut ?? Infinity)),
    };
  }

  /**
   * Prévia da Análise Avançada para quem ainda não tem o plano: os números do
   * próprio estoque que a análise completa explica (quanto dinheiro está
   * parado e o que vai acabar logo). Mostrar o problema da pessoa, com os
   * dados dela, vende mais que descrever o recurso — o paywall genérico da
   * análise levou 58 pessoas em 30 dias e nenhuma assinou (02/12/2026).
   *
   * "Parado" = saldo positivo e nenhuma saída em 60 dias, com mais de 60
   * dias de cadastro (produto recém-criado não é parado). O valor usa o custo
   * quando informado e, sem ele, o preço de venda — e diz qual usou.
   */
  async analysisPreview(tx: Transaction, workspaceId: string) {
    const [stalled] = (
      await tx.execute<{ count: number; value: string | null; with_cost: number }>(sql`
        SELECT count(*)::int AS count,
               coalesce(sum(p.quantity_cache * coalesce(p.unit_cost, p.unit_value)), 0) AS value,
               count(*) FILTER (WHERE p.unit_cost IS NOT NULL)::int AS with_cost
        FROM products p
        WHERE p.workspace_id = ${workspaceId} AND p.deleted_at IS NULL
          AND p.quantity_cache > 0
          AND p.created_at < now() - interval '60 days'
          AND NOT EXISTS (
            SELECT 1 FROM stock_movements m
            WHERE m.workspace_id = p.workspace_id AND m.product_id = p.id
              AND m.quantity < 0 AND m.occurred_at > now() - interval '60 days'
          )
      `)
    ).rows;
    const full = await this.analysis(tx, workspaceId);
    const soon = full.items.filter((item) => item.daysUntilStockOut !== null && item.daysUntilStockOut > 0 && item.daysUntilStockOut <= 15);
    return {
      analyzed: full.summary.analyzed,
      withMovement: full.summary.withMovement,
      stalled: {
        count: stalled?.count ?? 0,
        value: Math.round(num(stalled?.value ?? 0) * 100) / 100,
        basis: (stalled?.with_cost ?? 0) === (stalled?.count ?? 0) ? 'custo' : (stalled?.with_cost ?? 0) === 0 ? 'venda' : 'misto',
      },
      runningOut: {
        count: soon.length,
        // Só os três primeiros, para a prévia: o resto é da análise completa.
        sample: soon.slice(0, 3).map((item) => ({ name: item.name, days: Math.max(1, Math.round(item.daysUntilStockOut ?? 0)) })),
      },
      fast: full.summary.fast,
    };
  }

  // -------------------------------------------------------------------------
  // Escrita
  // -------------------------------------------------------------------------

  /**
   * Antes da primeira gravação pela web, marca a empresa como semeada.
   *
   * Um aparelho que entrar depois precisa baixar o que existe (o app faz
   * isso quando recebe `SYNC_ALREADY_SEEDED`) em vez de fazer a carga inicial
   * dele por cima. Se há uma carga inicial em andamento, a web espera: gravar
   * no meio dela misturaria as duas origens.
   */
  private async ensureWritable(tx: Transaction, workspaceId: string): Promise<void> {
    const rows = await tx.execute<{ seeded_at: string | null }>(
      sql`SELECT seeded_at FROM workspaces WHERE id = ${workspaceId}`,
    );
    const workspace = rows.rows[0];
    if (!workspace) throw notFound('Empresa não encontrada.');
    if (workspace.seeded_at) return;

    const upload = await tx.execute(
      sql`SELECT 1 FROM initial_uploads WHERE workspace_id = ${workspaceId} AND status = 'em_andamento' LIMIT 1`,
    );
    if (upload.rows.length > 0) {
      throw conflict(
        ErrorCode.CONFLICT,
        'Um aparelho está enviando o estoque desta empresa para a nuvem. Tente de novo em instantes.',
      );
    }
    await tx.execute(sql`UPDATE workspaces SET seeded_at = now() WHERE id = ${workspaceId} AND seeded_at IS NULL`);
  }

  private async push(tx: Transaction, ctx: InventoryContext, operations: Operation[]): Promise<Map<string, OperationResult>> {
    await this.ensureWritable(tx, ctx.workspaceId);
    // Sem `deviceId`: o navegador não tem cursor de leitura, e um cursor
    // parado em zero impediria a limpeza de lápides da empresa.
    const { results } = await this.sync.push(tx, ctx.workspaceId, ctx.userId, null, ctx.permissions, { operations } as never, ctx.plan);
    return new Map(results.map((result) => [result.opId, result]));
  }

  /**
   * Transforma o resultado de uma operação em erro HTTP quando não foi
   * aplicada. O erro desfaz a transação da requisição inteira: na web, quem
   * edita está diante da tela e resolve o conflito na hora, então nada fica
   * gravado pela metade nem pendente em `conflict_log` (diferente do app, que
   * envia a fila depois e precisa guardar o conflito para decidir mais tarde).
   */
  private assertApplied(result: OperationResult | undefined): OperationResult {
    if (!result) throw new AppError(500, ErrorCode.INTERNAL, 'A alteração não foi processada.');
    if (result.status === 'aplicada' || result.status === 'duplicada') return result;
    if (result.status === 'conflito') {
      throw new AppError(409, ErrorCode.SYNC_CONFLICT, result.message ?? 'Este produto foi alterado por outra pessoa.', {
        extra: { server: result.server ?? null },
      });
    }
    const status =
      result.code === ErrorCode.MISSING_PERMISSION ? 403 : result.code === ErrorCode.NOT_FOUND ? 404 : result.code === ErrorCode.VALIDATION_FAILED ? 400 : 409;
    const message = result.message ?? 'A alteração não foi aceita.';
    throw new AppError(status, (result.code as never) ?? ErrorCode.CONFLICT, message, {
      ...(result.code === ErrorCode.DUPLICATE_NAME ? { details: [{ field: 'name', message }] } : {}),
    });
  }

  private async lockProduct(tx: Transaction, workspaceId: string, productId: string): Promise<Row> {
    const rows = await tx.execute<Row>(
      sql`SELECT * FROM products WHERE workspace_id = ${workspaceId} AND id = ${productId} FOR UPDATE`,
    );
    const row = rows.rows[0];
    if (!row || row['deleted_at'] !== null) throw notFound('Produto não encontrado.');
    return row;
  }

  private validateUnit(unit: string | null | undefined, quantity: number | null): void {
    if (!isValidUnit(unit)) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Escolha uma unidade da lista (un, kg, g, L, ml, caixa, pacote…).', {
        details: [{ field: 'unit', message: 'Unidade não reconhecida.' }],
      });
    }
    if (quantity !== null && isWholeUnit(unit) && hasFraction(quantity)) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, fractionMessage(unit), {
        details: [{ field: 'quantity', message: fractionMessage(unit) }],
      });
    }
  }

  private productPayload(row: Row, overrides: Partial<Record<EditableField, unknown>> = {}): Record<string, unknown> {
    return {
      id: row['id'],
      name: overrides.name ?? row['name'],
      description: 'description' in overrides ? overrides.description : row['description'],
      quantity: num(row['quantity_cache']),
      unitValue: 'unitValue' in overrides ? overrides.unitValue : num(row['unit_value']),
      unitCost: 'unitCost' in overrides ? overrides.unitCost : numOrNull(row['unit_cost']),
      unitWeightKg: 'unitWeightKg' in overrides ? overrides.unitWeightKg : numOrNull(row['unit_weight_kg']),
      minStock: 'minStock' in overrides ? overrides.minStock : num(row['min_stock']),
      unit: 'unit' in overrides ? overrides.unit : row['unit'],
      category: 'category' in overrides ? overrides.category : row['category'],
      supplier: 'supplier' in overrides ? overrides.supplier : row['supplier'],
      location: 'location' in overrides ? overrides.location : row['location'],
      sku: 'sku' in overrides ? overrides.sku : row['sku'],
      barcode: 'barcode' in overrides ? overrides.barcode : row['barcode'],
      photoHash: 'photoHash' in overrides ? overrides.photoHash : row['photo_hash'],
      rev: Number(row['rev']),
      updatedAt: Date.now(),
    };
  }

  private currentValue(row: Row, field: EditableField): string | number | null {
    switch (field) {
      case 'unitValue':
        return num(row['unit_value']);
      case 'unitCost':
        return numOrNull(row['unit_cost']);
      case 'unitWeightKg':
        return numOrNull(row['unit_weight_kg']);
      case 'minStock':
        return num(row['min_stock']);
      case 'photoHash':
        return (row['photo_hash'] as string | null) ?? null;
      default:
        return (row[field] as string | null) ?? null;
    }
  }

  /**
   * A foto só pode apontar para uma imagem já enviada para esta empresa. O
   * motor de sincronização ignora ponteiro desconhecido sem avisar (para não
   * travar o estoque); a web, que espera a resposta, recebe o erro claro.
   */
  private async assertImageExists(tx: Transaction, workspaceId: string, hash: string | null | undefined): Promise<void> {
    if (!hash) return;
    const found = await tx.execute(sql`SELECT 1 FROM workspace_images WHERE workspace_id = ${workspaceId} AND hash = ${hash} LIMIT 1`);
    if (found.rows.length === 0) {
      throw new AppError(422, ErrorCode.IMAGE_INVALID, 'A imagem do produto não foi encontrada. Envie a foto de novo.');
    }
  }

  /**
   * `firstProduct`: este é o primeiro produto que a empresa já teve (nenhum
   * outro, nem excluído, nem vindo do app). A web usa como sinal de ativação
   * para o Google Analytics; repetir a mesma requisição (mesmo `id`) responde
   * igual, então uma resposta perdida não some com o sinal.
   */
  async createProduct(tx: Transaction, ctx: InventoryContext, body: CreateProductBody): Promise<ProductView & { firstProduct: boolean }> {
    await this.assertImageExists(tx, ctx.workspaceId, body.photoHash);
    this.validateUnit(body.unit, body.quantity);
    const id = body.id ?? randomUUID();
    const others = await tx.execute(sql`SELECT 1 FROM products WHERE workspace_id = ${ctx.workspaceId} AND id <> ${id} LIMIT 1`);
    const firstProduct = others.rows.length === 0;
    const unit = body.unit && body.unit !== '' ? body.unit : 'un';

    const upsert: Operation = {
      opId: derivedUuid(`web:create:${id}`),
      entity: 'produto',
      op: 'upsert',
      entityId: id,
      payload: {
        id,
        name: body.name,
        description: body.description || null,
        quantity: body.quantity,
        unitValue: body.unitValue,
        ...(body.unitCost !== undefined && body.unitCost !== null ? { unitCost: body.unitCost } : {}),
        ...(body.unitWeightKg ? { unitWeightKg: body.unitWeightKg } : {}),
        minStock: body.minStock,
        unit,
        category: body.category || null,
        supplier: body.supplier || null,
        location: body.location || null,
        sku: body.sku || null,
        barcode: body.barcode || null,
        ...(body.photoHash ? { photoHash: body.photoHash } : {}),
        rev: 0,
        updatedAt: Date.now(),
      },
    };
    const operations: Operation[] = [upsert];
    if (body.quantity !== 0) {
      const movementId = derivedUuid(`web:create:${id}:cadastro`);
      operations.push({
        opId: derivedUuid(`web:create:${id}:cadastro:op`),
        entity: 'movimentacao',
        op: 'movement',
        entityId: movementId,
        payload: {
          id: movementId,
          productId: id,
          productName: body.name,
          changeType: 'cadastro',
          quantity: body.quantity,
          occurredAt: Date.now(),
          ...this.batchPayload(body),
        },
      });
    }

    const results = await this.push(tx, ctx, operations);
    for (const operation of operations) this.assertApplied(results.get(operation.opId));
    return { ...(await this.getProduct(tx, ctx.workspaceId, id)), firstProduct };
  }

  async updateProduct(tx: Transaction, ctx: InventoryContext, productId: string, body: UpdateProductBody): Promise<ProductView> {
    await this.assertImageExists(tx, ctx.workspaceId, body.changes.photoHash);
    const current = await this.lockProduct(tx, ctx.workspaceId, productId);

    const changes: Partial<Record<EditableField, unknown>> = {};
    const previous: Record<string, string | number | null> = {};
    for (const field of EDITABLE_FIELDS) {
      if (!(field in body.changes)) continue;
      const raw = (body.changes as Record<string, unknown>)[field];
      const value = typeof raw === 'string' && raw.trim() === '' && field !== 'name' ? null : raw ?? null;
      changes[field] = value;
      // Ponto de partida informado pela tela; sem ele, o valor atual (o que
      // equivale a dizer "parti do que está no servidor").
      previous[field] = body.base && field in body.base ? (body.base[field] ?? null) : this.currentValue(current, field);
    }

    const unit = ('unit' in changes ? (changes.unit as string | null) : (current['unit'] as string | null)) ?? null;
    const targetQuantity = body.quantity ? body.quantity.target : null;
    this.validateUnit(unit, targetQuantity);

    const operations: Operation[] = [];
    if (Object.keys(changes).length > 0) {
      operations.push({
        opId: randomUUID(),
        entity: 'produto',
        op: 'upsert',
        entityId: productId,
        baseRev: body.rev,
        payload: { ...this.productPayload(current, changes), previous },
      });
    }
    if (targetQuantity !== null) {
      const delta = Math.round((targetQuantity - num(current['quantity_cache'])) * 10_000) / 10_000;
      if (delta !== 0) {
        const movementId = randomUUID();
        operations.push({
          opId: randomUUID(),
          entity: 'movimentacao',
          op: 'movement',
          entityId: movementId,
          payload: {
            id: movementId,
            productId,
            productName: (changes.name as string | undefined) ?? current['name'],
            changeType: 'edicao',
            quantity: delta,
            occurredAt: Date.now(),
            note: body.quantity?.note || null,
          },
        });
      }
    }
    if (operations.length === 0) return productView(current);

    const results = await this.push(tx, ctx, operations);
    for (const operation of operations) this.assertApplied(results.get(operation.opId));
    return this.getProduct(tx, ctx.workspaceId, productId);
  }

  async deleteProduct(tx: Transaction, ctx: InventoryContext, productId: string): Promise<void> {
    const current = await this.lockProduct(tx, ctx.workspaceId, productId);
    const operation: Operation = {
      opId: randomUUID(),
      entity: 'produto',
      op: 'delete',
      entityId: productId,
      payload: { id: productId, deletedAt: Date.now(), rev: Number(current['rev']) },
    };
    const results = await this.push(tx, ctx, [operation]);
    this.assertApplied(results.get(operation.opId));
  }

  /** Desfaz uma exclusão ("Desfazer" logo depois de excluir). */
  async restoreProduct(tx: Transaction, ctx: InventoryContext, productId: string): Promise<ProductView> {
    const rows = await tx.execute<Row>(
      sql`SELECT * FROM products WHERE workspace_id = ${ctx.workspaceId} AND id = ${productId} FOR UPDATE`,
    );
    const current = rows.rows[0];
    if (!current) throw notFound('Produto não encontrado.');
    if (current['deleted_at'] === null) return productView(current);

    if (ctx.plan.productLimit !== null) {
      const live = await countLiveProducts(tx, ctx.workspaceId);
      if (live + 1 > ctx.plan.productLimit) {
        throw planLimitReached({
          feature: Feature.PRODUCTS,
          limit: ctx.plan.productLimit,
          current: live + 1,
          planKey: ctx.plan.planKey,
          message: productLimitMessage(ctx.plan.productLimit, live + 1),
        });
      }
    }
    const taken = await tx.execute(sql`
      SELECT 1 FROM products WHERE workspace_id = ${ctx.workspaceId} AND deleted_at IS NULL
        AND lower(name) = lower(${current['name'] as string}) LIMIT 1
    `);
    if (taken.rows.length > 0) {
      throw conflict(ErrorCode.DUPLICATE_NAME, 'Já existe um produto com este nome nesta empresa.', {
        details: [{ field: 'name', message: 'Já existe um produto com este nome.' }],
      });
    }
    await this.ensureWritable(tx, ctx.workspaceId);
    const seq = await nextChangeSeq(tx, ctx.workspaceId);
    await tx.execute(sql`
      UPDATE products SET deleted_at = NULL, deleted_by = NULL, rev = rev + 1, change_seq = ${seq}
      WHERE workspace_id = ${ctx.workspaceId} AND id = ${productId}
    `);
    return this.getProduct(tx, ctx.workspaceId, productId);
  }

  /**
   * Campos de lote no payload da movimentação, só quando vieram preenchidos.
   *
   * Omitir em vez de mandar nulo mantém o corpo igual ao de antes para quem
   * não usa o recurso — e é o que faz o estorno copiar o lote da original sem
   * precisar saber se ela tinha algum.
   */
  private batchPayload(input: {
    batchCode?: string | null;
    manufacturedOn?: string | null;
    expiresOn?: string | null;
  }): Record<string, string> {
    const payload: Record<string, string> = {};
    const code = input.batchCode?.trim();
    if (code) payload['batchCode'] = code;
    if (input.manufacturedOn) payload['manufacturedOn'] = input.manufacturedOn;
    if (input.expiresOn) payload['expiresOn'] = input.expiresOn;
    return payload;
  }

  async createMovement(tx: Transaction, ctx: InventoryContext, body: CreateMovementBody) {
    const product = await this.lockProduct(tx, ctx.workspaceId, body.productId);
    const unit = (product['unit'] as string | null) ?? null;
    const balance = num(product['quantity_cache']);

    // A resposta da primeira tentativa se perdeu e a tela repetiu: a
    // movimentação já está gravada. Vem antes do saldo porque a própria saída
    // pode tê-lo zerado, e "quantidade insuficiente" aqui seria mentira.
    if (body.id) {
      const repeated = await tx.execute(
        sql`SELECT 1 FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND id = ${body.id} AND product_id = ${body.productId}`,
      );
      if (repeated.rows.length > 0) return { movementId: body.id, product: await this.getProduct(tx, ctx.workspaceId, body.productId) };
    }

    if (isWholeUnit(unit) && hasFraction(balance)) {
      throw new AppError(409, ErrorCode.CONFLICT, 'Este produto está com quantidade quebrada. Corrija a quantidade antes de movimentar.');
    }
    this.validateUnit(unit, body.quantity);

    const signed = body.type === 'saida' ? -body.quantity : body.quantity;
    if (balance + signed < 0) {
      throw new AppError(409, ErrorCode.CONFLICT, 'Quantidade insuficiente em estoque.', {
        extra: { available: balance },
        details: [{ field: 'quantity', message: 'Quantidade insuficiente em estoque.' }],
      });
    }

    const taker = body.type === 'saida' ? body.loanTo || body.takenBy || null : null;
    const signature = body.type === 'saida' ? (body.signature ?? null) : null;
    if (signature && !taker) throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'Informe quem está retirando para guardar a assinatura.', {
      details: [{ field: 'takenBy', message: 'Informe quem está retirando.' }],
    });

    const now = Date.now();
    const occurredAt = body.occurredAt ? Math.min(body.occurredAt.getTime(), now) : now;
    const movementId = body.id ?? randomUUID();
    const operation: Operation = {
      opId: body.id ? derivedUuid(`web:movement:${body.id}`) : randomUUID(),
      entity: 'movimentacao',
      op: 'movement',
      entityId: movementId,
      payload: {
        id: movementId,
        productId: body.productId,
        productName: product['name'],
        changeType: body.type,
        quantity: signed,
        occurredAt,
        note: body.note || null,
        ...(body.type === 'saida' && body.customerId ? await this.customerPayload(tx, ctx.workspaceId, body.customerId) : {}),
        ...(body.type === 'saida' && body.loanTo ? { loanTo: body.loanTo, loanDueOn: body.loanDueOn ?? null } : {}),
        ...(taker && !body.loanTo ? { takenBy: taker } : {}),
        ...(signature ? { signature } : {}),
        ...(body.type === 'saida' && body.vehicleId ? await this.vehiclePayload(tx, ctx.workspaceId, body.vehicleId, product, body) : {}),
        // Saída não escolhe lote: o que sai é decidido pela validade (FEFO),
        // então guardar lote numa saída só criaria um segundo saldo possível.
        ...(body.type === 'entrada' ? this.batchPayload(body) : {}),
      },
    };
    const results = await this.push(tx, ctx, [operation]);
    this.assertApplied(results.get(operation.opId));
    return { movementId, product: await this.getProduct(tx, ctx.workspaceId, body.productId) };
  }

  /** A assinatura de uma saída. Fora das listas para não pesar nelas. */
  async getSignature(tx: Transaction, workspaceId: string, movementId: string) {
    const [row] = await tx
      .select({ strokes: movementSignatures.strokes, createdAt: movementSignatures.createdAt })
      .from(movementSignatures)
      .where(and(eq(movementSignatures.workspaceId, workspaceId), eq(movementSignatures.movementId, movementId)));
    if (!row) throw notFound('Assinatura não encontrada.');
    return { movementId, strokes: row.strokes, createdAt: row.createdAt.toISOString() };
  }

  /**
   * Estorno: grava a movimentação oposta, ligada à original. A original
   * permanece no histórico — apagá-la faria o saldo deixar de ser explicável.
   */
  async cancelMovement(tx: Transaction, ctx: InventoryContext, movementId: string, note?: string) {
    const rows = await tx.execute<Row>(
      sql`SELECT * FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND id = ${movementId}`,
    );
    const original = rows.rows[0];
    if (!original) throw notFound('Movimentação não encontrada.');
    if (original['type'] === 'cancelamento') {
      throw new AppError(409, ErrorCode.CONFLICT, 'Um estorno não pode ser estornado.');
    }
    if (!original['product_id']) {
      throw new AppError(409, ErrorCode.CONFLICT, 'Movimentação sem produto vinculado.');
    }
    const product = await this.lockProduct(tx, ctx.workspaceId, original['product_id'] as string);
    // Depois do lock do produto: dois estornos simultâneos da mesma
    // movimentação ficam em fila aqui e o segundo vê o primeiro.
    const already = await tx.execute(
      sql`SELECT 1 FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND reverses_movement_id = ${movementId} LIMIT 1`,
    );
    if (already.rows.length > 0) {
      throw new AppError(409, ErrorCode.CONFLICT, 'Esta movimentação já foi cancelada.');
    }

    // Estornar a saída de algo que já voltou devolveria a mercadoria duas vezes.
    if (original['loan_to'] && !original['loan_movement_id']) {
      const returned = await tx.execute<{ total: string }>(sql`
        SELECT coalesce(sum(quantity), 0) AS total FROM stock_movements
        WHERE workspace_id = ${ctx.workspaceId} AND loan_movement_id = ${movementId}
      `);
      if (num(returned.rows[0]?.total) > 0) {
        throw new AppError(409, ErrorCode.CONFLICT, 'Este empréstimo já teve devolução. Estorne a devolução antes.');
      }
    }

    const reversal = -num(original['quantity']);
    if (num(product['quantity_cache']) + reversal < 0) {
      throw new AppError(409, ErrorCode.CONFLICT, 'O cancelamento deixaria o estoque negativo.');
    }

    const id = derivedUuid(`web:cancel:${movementId}`);
    const operation: Operation = {
      opId: derivedUuid(`web:cancel:${movementId}:op`),
      entity: 'movimentacao',
      op: 'movement',
      entityId: id,
      payload: {
        id,
        productId: original['product_id'],
        productName: product['name'],
        changeType: 'cancelamento',
        quantity: reversal,
        occurredAt: Date.now(),
        note: note || `Estorno de ${MOVEMENT_LABEL[String(original['type'])] ?? 'movimentação'}`,
        reversesMovementId: movementId,
        // O estorno de uma venda continua sendo do mesmo cliente: é o que
        // tira a compra cancelada do relatório dele.
        customerId: (original['customer_id'] as string | null) ?? null,
        customerName: (original['customer_name'] as string | null) ?? null,
        unitValue: numOrNull(original['unit_value']),
        // Empréstimo: o estorno da devolução precisa apontar para a mesma
        // saída, para o que falta devolver voltar a contar.
        loanTo: (original['loan_to'] as string | null) ?? null,
        loanDueOn: (original['loan_due_on'] as string | null) ?? null,
        loanMovementId: (original['loan_movement_id'] as string | null) ?? null,
        takenBy: (original['taken_by'] as string | null) ?? null,
        vehicleId: (original['vehicle_id'] as string | null) ?? null,
        vehicleName: (original['vehicle_name'] as string | null) ?? null,
        weightKg: numOrNull(original['weight_kg']),
        // Sem isto o estorno de uma entrada tiraria do saldo do produto sem
        // tirar do lote: a conta de validade continuaria contando mercadoria
        // que voltou para o fornecedor.
        ...this.batchPayload({
          batchCode: original['batch_code'] as string | null,
          manufacturedOn: original['manufactured_on'] as string | null,
          expiresOn: original['expires_on'] as string | null,
        }),
      },
    };
    const results = await this.push(tx, ctx, [operation]);
    this.assertApplied(results.get(operation.opId));
    return { movementId: id, product: await this.getProduct(tx, ctx.workspaceId, original['product_id'] as string) };
  }

  /** Id e nome do cliente para a saída; cliente inexistente é recusado. */
  private async customerPayload(tx: Transaction, workspaceId: string, customerId: string) {
    const rows = await tx.execute<Row>(
      sql`SELECT name FROM customers WHERE workspace_id = ${workspaceId} AND id = ${customerId} AND deleted_at IS NULL`,
    );
    const customer = rows.rows[0];
    if (!customer) throw notFound('Cliente não encontrado.');
    return { customerId, customerName: customer['name'] as string };
  }

  /**
   * Caminhão e peso da saída. Sem peso informado, calcula pelo produto; se o
   * produto também não tem peso, fica nulo — nunca zero.
   */
  private async vehiclePayload(
    tx: Transaction,
    workspaceId: string,
    vehicleId: string,
    product: Row,
    body: { quantity: number; weightKg?: number | null },
  ) {
    const rows = await tx.execute<Row>(
      sql`SELECT name FROM vehicles WHERE workspace_id = ${workspaceId} AND id = ${vehicleId} AND deleted_at IS NULL`,
    );
    const vehicle = rows.rows[0];
    if (!vehicle) throw notFound('Caminhão não encontrado.');
    const perUnit = unitWeightKg(product['unit'] as string | null, numOrNull(product['unit_weight_kg']));
    const weightKg = body.weightKg ?? (perUnit === null ? null : Math.round(perUnit * body.quantity * 10_000) / 10_000);
    return { vehicleId, vehicleName: vehicle['name'] as string, weightKg };
  }

  /**
   * Devolução: uma entrada ligada à saída do empréstimo, inteira ou em parte.
   * O nome vai copiado para o histórico dizer quem devolveu sem outra consulta.
   */
  async returnLoan(tx: Transaction, ctx: InventoryContext, loanId: string, body: ReturnLoanBody) {
    const rows = await tx.execute<Row>(
      sql`SELECT * FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND id = ${loanId}`,
    );
    const loan = rows.rows[0];
    if (!loan || !loan['loan_to'] || loan['loan_movement_id'] || num(loan['quantity']) >= 0) throw notFound('Empréstimo não encontrado.');
    if (!loan['product_id']) throw new AppError(409, ErrorCode.CONFLICT, 'O produto deste empréstimo não existe mais.');
    const productId = loan['product_id'] as string;
    // O lock do produto põe duas devoluções simultâneas em fila.
    const product = await this.lockProduct(tx, ctx.workspaceId, productId);

    const movementId = body.id ?? randomUUID();
    const repeated = await tx.execute(
      sql`SELECT 1 FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND id = ${movementId} AND loan_movement_id = ${loanId}`,
    );
    if (repeated.rows.length > 0) return { movementId, product: await this.getProduct(tx, ctx.workspaceId, productId) };

    const state = await tx.execute<Row>(sql`
      SELECT coalesce(sum(quantity) FILTER (WHERE loan_movement_id = ${loanId}), 0) AS returned,
             bool_or(reverses_movement_id = ${loanId}) AS reversed
      FROM stock_movements
      WHERE workspace_id = ${ctx.workspaceId} AND (loan_movement_id = ${loanId} OR reverses_movement_id = ${loanId})
    `);
    if (state.rows[0]?.['reversed'] === true) throw new AppError(409, ErrorCode.CONFLICT, 'Este empréstimo foi estornado.');
    const pending = Math.round((-num(loan['quantity']) - num(state.rows[0]?.['returned'])) * 10_000) / 10_000;
    if (pending <= 0) throw new AppError(409, ErrorCode.CONFLICT, 'Este empréstimo já foi devolvido.');
    const quantity = body.quantity ?? pending;
    this.validateUnit(product['unit'] as string | null, quantity);
    if (quantity > pending) {
      throw new AppError(409, ErrorCode.CONFLICT, 'A devolução é maior do que falta devolver.', {
        extra: { pending },
        details: [{ field: 'quantity', message: 'A devolução é maior do que falta devolver.' }],
      });
    }

    const now = Date.now();
    const operation: Operation = {
      opId: derivedUuid(`web:return:${movementId}`),
      entity: 'movimentacao',
      op: 'movement',
      entityId: movementId,
      payload: {
        id: movementId,
        productId,
        productName: product['name'],
        changeType: 'entrada',
        quantity,
        occurredAt: body.occurredAt ? Math.min(body.occurredAt.getTime(), now) : now,
        note: body.note || null,
        loanTo: loan['loan_to'],
        loanMovementId: loanId,
      },
    };
    const results = await this.push(tx, ctx, [operation]);
    this.assertApplied(results.get(operation.opId));
    return { movementId, product: await this.getProduct(tx, ctx.workspaceId, productId) };
  }

  /** Edição em massa: ajuste de quantidade, categoria ou fornecedor. */
  async bulk(tx: Transaction, ctx: InventoryContext, body: BulkBody) {
    const ids = [...new Set(body.productIds)];
    const operations: Operation[] = [];
    const movementIds: string[] = [];
    let repeatedCount = 0;
    const stamp = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .format(new Date())
      .replace(',', '');

    for (const productId of ids) {
      const product = await this.lockProduct(tx, ctx.workspaceId, productId);
      if (body.action.type === 'adjust') {
        const movementId = body.id ? derivedUuid(`web:bulk:${body.id}:${productId}`) : randomUUID();
        // Repetição do mesmo envio: este produto já foi ajustado e não soma de novo.
        if (body.id) {
          const repeated = await tx.execute(
            sql`SELECT 1 FROM stock_movements WHERE workspace_id = ${ctx.workspaceId} AND id = ${movementId}`,
          );
          if (repeated.rows.length > 0) {
            movementIds.push(movementId);
            repeatedCount += 1;
            continue;
          }
        }
        const current = num(product['quantity_cache']);
        // Não deixa o saldo negativo: subtrair mais do que há zera o produto.
        const target = Math.max(0, current + body.action.delta);
        const delta = Math.round((target - current) * 10_000) / 10_000;
        if (delta === 0) continue;
        movementIds.push(movementId);
        const sign = body.action.delta > 0 ? '+' : '';
        operations.push({
          opId: randomUUID(),
          entity: 'movimentacao',
          op: 'movement',
          entityId: movementId,
          payload: {
            id: movementId,
            productId,
            productName: product['name'],
            changeType: 'ajuste',
            quantity: delta,
            occurredAt: Date.now(),
            note: body.action.note || `Ajuste em massa ${stamp} (${sign}${body.action.delta})`,
          },
        });
      } else {
        const field: EditableField = body.action.type === 'category' ? 'category' : 'supplier';
        if (((product[field] as string | null) ?? '') === body.action.value) continue;
        operations.push({
          opId: randomUUID(),
          entity: 'produto',
          op: 'upsert',
          entityId: productId,
          baseRev: Number(product['rev']),
          payload: {
            ...this.productPayload(product, { [field]: body.action.value }),
            previous: { [field]: (product[field] as string | null) ?? null },
          },
        });
      }
    }

    if (operations.length === 0) return { affected: repeatedCount, movementIds, failed: [] as Array<{ id: string; message: string }> };
    const results = await this.push(tx, ctx, operations);
    const failed: Array<{ id: string; message: string }> = [];
    let affected = repeatedCount;
    for (const operation of operations) {
      const result = results.get(operation.opId);
      if (result && (result.status === 'aplicada' || result.status === 'duplicada')) affected += 1;
      else failed.push({ id: operation.entityId, message: result?.message ?? 'Alteração não aceita.' });
    }
    return { affected, movementIds, failed };
  }

  /**
   * Exclusão em massa. É a mesma exclusão de um produto (o histórico fica e o
   * produto pode voltar), só que numa rodada: quem quer recomeçar o estoque não
   * precisa excluir um a um. Produto que já tinha saído é ignorado.
   */
  async bulkDelete(tx: Transaction, ctx: InventoryContext, productIds: string[]) {
    const operations: Operation[] = [];
    for (const productId of [...new Set(productIds)]) {
      const rows = await tx.execute<Row>(
        sql`SELECT rev FROM products WHERE workspace_id = ${ctx.workspaceId} AND id = ${productId} AND deleted_at IS NULL FOR UPDATE`,
      );
      const current = rows.rows[0];
      if (!current) continue;
      operations.push({
        opId: randomUUID(),
        entity: 'produto',
        op: 'delete',
        entityId: productId,
        payload: { id: productId, deletedAt: Date.now(), rev: Number(current['rev']) },
      });
    }
    const failed: Array<{ id: string; message: string }> = [];
    const deletedIds: string[] = [];
    if (operations.length === 0) return { affected: 0, deletedIds, failed };
    const results = await this.push(tx, ctx, operations);
    for (const operation of operations) {
      const result = results.get(operation.opId);
      if (result && (result.status === 'aplicada' || result.status === 'duplicada')) deletedIds.push(operation.entityId);
      else failed.push({ id: operation.entityId, message: result?.message ?? 'Exclusão não aceita.' });
    }
    return { affected: deletedIds.length, deletedIds, failed };
  }

  /** "Desfazer" da exclusão em massa: devolve cada produto, contando os que não puderam voltar. */
  async bulkRestore(tx: Transaction, ctx: InventoryContext, productIds: string[]) {
    let restored = 0;
    const failed: Array<{ id: string; message: string }> = [];
    for (const productId of [...new Set(productIds)]) {
      try {
        await this.restoreProduct(tx, ctx, productId);
        restored += 1;
      } catch (caught) {
        // As recusas de restoreProduct (limite do plano, nome repetido) vêm
        // antes de qualquer escrita, então a transação segue válida.
        failed.push({ id: productId, message: caught instanceof Error ? caught.message : 'Não foi possível restaurar.' });
      }
    }
    return { restored, failed };
  }

  async bulkCancel(tx: Transaction, ctx: InventoryContext, movementIds: string[], note?: string) {
    let cancelled = 0;
    const failed: Array<{ id: string; message: string }> = [];
    for (const movementId of [...new Set(movementIds)]) {
      try {
        // Savepoint por estorno: um que não pode ser desfeito não derruba os demais.
        await tx.transaction(async (savepoint) => this.cancelMovement(savepoint, ctx, movementId, note));
        cancelled += 1;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        failed.push({ id: movementId, message: error.message });
      }
    }
    return { cancelled, failed };
  }

  /**
   * Importação de planilha (linhas já interpretadas pelo navegador).
   *
   * Mesmas regras do app: casa por id, depois SKU, depois código de barras,
   * depois nome; produto existente só tem os campos diferentes atualizados e
   * a diferença de quantidade vira um ajuste; produto novo nasce com a
   * movimentação de `importacao`.
   */
  async importRows(tx: Transaction, ctx: InventoryContext, rows: ImportRow[]) {
    const existing = await tx.execute<Row>(
      sql`SELECT * FROM products WHERE workspace_id = ${ctx.workspaceId} AND deleted_at IS NULL FOR UPDATE`,
    );
    const byId = new Map<string, Row>();
    const bySku = new Map<string, Row>();
    const byBarcode = new Map<string, Row>();
    const byName = new Map<string, Row>();
    for (const row of existing.rows) {
      byId.set(row['id'] as string, row);
      if (row['sku']) bySku.set(String(row['sku']), row);
      if (row['barcode']) byBarcode.set(String(row['barcode']), row);
      byName.set(String(row['name']).toLowerCase(), row);
    }

    interface Line {
      index: number;
      name: string;
      outcome: 'created' | 'updated' | 'unchanged' | 'error';
      message?: string;
      opIds: string[];
    }
    const lines: Line[] = [];
    const operations: Operation[] = [];
    const clean = (value: string | undefined): string | null => (value === undefined || value.trim() === '' ? null : value.trim());

    rows.forEach((row, index) => {
      const name = row.name?.trim() ?? '';
      const match =
        (row.id && byId.get(row.id)) ||
        (clean(row.sku) && bySku.get(clean(row.sku) as string)) ||
        (clean(row.barcode) && byBarcode.get(clean(row.barcode) as string)) ||
        (name && byName.get(name.toLowerCase())) ||
        null;

      if (!match && !name) {
        lines.push({ index, name: '', outcome: 'error', message: 'Linha sem nome, ignorada.', opIds: [] });
        return;
      }

      if (match) {
        const changes: Partial<Record<EditableField, unknown>> = {};
        const previous: Record<string, string | number | null> = {};
        const consider = (field: EditableField, incoming: string | number | null | undefined) => {
          if (incoming === undefined || incoming === null) return;
          const current = this.currentValue(match, field);
          // Custo nulo ("não informado") e custo zero são coisas diferentes:
          // `current ?? 0` faria a planilha com custo 0 parecer sem alteração.
          const same = typeof incoming === 'number' ? current !== null && Number(current) === incoming : (current ?? '') === incoming;
          if (same) return;
          changes[field] = incoming;
          previous[field] = current;
        };
        // O nome só muda se não colidir com outro produto.
        if (name && name !== match['name'] && !byName.has(name.toLowerCase())) consider('name', name);
        consider('description', clean(row.description));
        consider('unitValue', row.unitValue);
        // Coluna de custo vazia não apaga o custo cadastrado (como as demais).
        consider('unitCost', row.unitCost);
        consider('minStock', row.minStock);
        consider('unit', clean(row.unit));
        consider('category', clean(row.category));
        consider('supplier', clean(row.supplier));
        consider('location', clean(row.location));
        consider('sku', clean(row.sku));
        consider('barcode', clean(row.barcode));

        const line: Line = { index, name: String(match['name']), outcome: 'unchanged', opIds: [] };
        if (Object.keys(changes).length > 0) {
          const opId = randomUUID();
          operations.push({
            opId,
            entity: 'produto',
            op: 'upsert',
            entityId: match['id'] as string,
            baseRev: Number(match['rev']),
            payload: { ...this.productPayload(match, changes), previous },
          });
          line.opIds.push(opId);
          line.outcome = 'updated';
        }
        if (row.quantity !== undefined) {
          const delta = Math.round((row.quantity - num(match['quantity_cache'])) * 10_000) / 10_000;
          if (delta !== 0) {
            const opId = randomUUID();
            const movementId = randomUUID();
            operations.push({
              opId,
              entity: 'movimentacao',
              op: 'movement',
              entityId: movementId,
              payload: { id: movementId, productId: match['id'], productName: match['name'], changeType: 'ajuste', quantity: delta, occurredAt: Date.now(), note: 'Importação' },
            });
            line.opIds.push(opId);
            line.outcome = 'updated';
          }
        }
        lines.push(line);
        return;
      }

      const id = randomUUID();
      const quantity = row.quantity ?? 0;
      const opId = randomUUID();
      const line: Line = { index, name, outcome: 'created', opIds: [opId] };
      operations.push({
        opId,
        entity: 'produto',
        op: 'upsert',
        entityId: id,
        payload: {
          id,
          name,
          description: clean(row.description),
          quantity,
          unitValue: row.unitValue ?? 0,
          ...(row.unitCost !== undefined ? { unitCost: row.unitCost } : {}),
          minStock: row.minStock ?? 0,
          unit: clean(row.unit) ?? 'un',
          category: clean(row.category),
          supplier: clean(row.supplier),
          location: clean(row.location),
          sku: clean(row.sku),
          barcode: clean(row.barcode),
          rev: 0,
          updatedAt: Date.now(),
        },
      });
      if (quantity !== 0) {
        const movementOp = randomUUID();
        const movementId = randomUUID();
        operations.push({
          opId: movementOp,
          entity: 'movimentacao',
          op: 'movement',
          entityId: movementId,
          payload: { id: movementId, productId: id, productName: name, changeType: 'importacao', quantity, occurredAt: Date.now() },
        });
        line.opIds.push(movementOp);
      }
      // Linhas repetidas no mesmo arquivo caem no produto recém-criado.
      byName.set(name.toLowerCase(), { id, name, rev: 0, quantity_cache: quantity, unit_value: row.unitValue ?? 0, unit_cost: row.unitCost ?? null, min_stock: row.minStock ?? 0 });
      lines.push(line);
    });

    const results = operations.length > 0 ? await this.push(tx, ctx, operations) : new Map<string, OperationResult>();
    for (const line of lines) {
      for (const opId of line.opIds) {
        const result = results.get(opId);
        if (!result || (result.status !== 'aplicada' && result.status !== 'duplicada')) {
          line.outcome = 'error';
          line.message = result?.message ?? 'Linha não aceita.';
          break;
        }
      }
    }

    return {
      created: lines.filter((line) => line.outcome === 'created').length,
      updated: lines.filter((line) => line.outcome === 'updated').length,
      unchanged: lines.filter((line) => line.outcome === 'unchanged').length,
      errors: lines.filter((line) => line.outcome === 'error').length,
      lines: lines.map(({ index, name, outcome, message }) => ({ index, name, outcome, message: message ?? null })),
    };
  }
}
