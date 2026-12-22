import { randomUUID } from 'node:crypto';

import { sql, type SQL } from 'drizzle-orm';

import type { Transaction } from '../../platform/db/client.js';
import { AppError, ErrorCode, notFound } from '../../platform/http/errors.js';
import type { Operation } from '../sync/sync.schemas.js';
import { SyncService } from '../sync/sync.service.js';
import type { CreateVehicleBody, UpdateVehicleBody } from './inventory.schemas.js';
import type { InventoryContext } from './inventory.service.js';

type Row = Record<string, unknown>;

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));
const iso = (value: unknown): string | null => (value ? new Date(value as string).toISOString() : null);

/**
 * Início da carga em aberto: o último "Começar nova carga" ou a meia-noite de
 * hoje na loja, o que for mais recente (ver a migration 0045).
 */
const LOAD_START = sql`greatest(
  coalesce(v.load_started_at, '-infinity'::timestamptz),
  date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
)`;

/**
 * Saídas da carga em aberto do caminhão `v`. Saída estornada não está mais em
 * cima do caminhão; por isso some ela e o estorno, em vez de somar e subtrair
 * (o estorno de uma saída de ontem descontaria da carga de hoje).
 */
const LOAD_WHERE: SQL = sql`
  m.workspace_id = v.workspace_id AND m.vehicle_id = v.id
  AND m.type IN ('saida', 'venda') AND m.occurred_at >= ${LOAD_START}
  AND NOT EXISTS (
    SELECT 1 FROM stock_movements r
    WHERE r.workspace_id = m.workspace_id AND r.reverses_movement_id = m.id
  )`;

function vehicleView(row: Row) {
  const max = numOrNull(row['max_weight_kg']);
  const load = num(row['load_kg']);
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    plate: text(row['plate']),
    maxWeightKg: max,
    note: text(row['note']),
    load: {
      startedAt: iso(row['load_start']),
      items: num(row['load_items']),
      weightKg: load,
      /** Saídas da carga sem peso conhecido: o total é "pelo menos". */
      itemsWithoutWeight: num(row['load_without_weight']),
      overweight: max !== null && load > max,
    },
  };
}

export type VehicleView = ReturnType<typeof vehicleView>;

/** Caminhões: cadastro opcional ligado às saídas; grava pelo protocolo de sincronização. */
export class VehiclesService {
  private readonly sync = new SyncService();

  private select(workspaceId: string, where: SQL): SQL {
    return sql`
      SELECT v.*, ${LOAD_START} AS load_start, c.load_kg, c.load_items, c.load_without_weight
      FROM vehicles v
      LEFT JOIN LATERAL (
        SELECT sum(m.weight_kg) AS load_kg, count(*)::int AS load_items,
               count(*) FILTER (WHERE m.weight_kg IS NULL)::int AS load_without_weight
        FROM stock_movements m WHERE ${LOAD_WHERE}
      ) c ON true
      WHERE v.workspace_id = ${workspaceId} AND v.deleted_at IS NULL AND ${where}
      ORDER BY lower(v.name), v.id LIMIT 500`;
  }

  async list(tx: Transaction, workspaceId: string) {
    const rows = await tx.execute<Row>(this.select(workspaceId, sql`true`));
    return { items: rows.rows.map(vehicleView) };
  }

  /** O caminhão e o que está na carga em aberto. */
  async get(tx: Transaction, workspaceId: string, vehicleId: string) {
    const rows = await tx.execute<Row>(this.select(workspaceId, sql`v.id = ${vehicleId}`));
    const row = rows.rows[0];
    if (!row) throw notFound('Caminhão não encontrado.');
    const items = await tx.execute<Row>(sql`
      SELECT m.id, coalesce(p.name, m.product_name) AS product_name, p.unit, -m.quantity AS quantity,
             m.weight_kg, m.occurred_at, m.customer_name
      FROM vehicles v
      JOIN stock_movements m ON ${LOAD_WHERE}
      LEFT JOIN products p ON p.workspace_id = m.workspace_id AND p.id = m.product_id
      WHERE v.workspace_id = ${workspaceId} AND v.id = ${vehicleId}
      ORDER BY m.occurred_at DESC, m.change_seq DESC LIMIT 200
    `);
    return {
      ...vehicleView(row),
      loadItems: items.rows.map((item) => ({
        id: item['id'] as string,
        productName: text(item['product_name']) ?? '(produto removido)',
        unit: text(item['unit']),
        quantity: num(item['quantity']),
        weightKg: numOrNull(item['weight_kg']),
        customerName: text(item['customer_name']),
        occurredAt: iso(item['occurred_at']),
      })),
    };
  }

  async create(tx: Transaction, ctx: InventoryContext, body: CreateVehicleBody) {
    const id = body.id ?? randomUUID();
    await this.upsert(tx, ctx, id, { name: body.name, plate: body.plate ?? null, maxWeightKg: body.maxWeightKg ?? null, note: body.note ?? null });
    return this.get(tx, ctx.workspaceId, id);
  }

  async update(tx: Transaction, ctx: InventoryContext, vehicleId: string, body: UpdateVehicleBody) {
    const current = await this.get(tx, ctx.workspaceId, vehicleId);
    await this.upsert(tx, ctx, vehicleId, {
      name: body.name ?? current.name,
      plate: body.plate !== undefined ? body.plate : current.plate,
      maxWeightKg: body.maxWeightKg !== undefined ? body.maxWeightKg : current.maxWeightKg,
      note: body.note !== undefined ? body.note : current.note,
    });
    return this.get(tx, ctx.workspaceId, vehicleId);
  }

  /** O caminhão saiu: as próximas saídas contam numa carga nova. */
  async startLoad(tx: Transaction, ctx: InventoryContext, vehicleId: string) {
    const current = await this.get(tx, ctx.workspaceId, vehicleId);
    await this.upsert(tx, ctx, vehicleId, {
      name: current.name,
      plate: current.plate,
      maxWeightKg: current.maxWeightKg,
      note: current.note,
      loadStartedAt: Date.now(),
    });
    return this.get(tx, ctx.workspaceId, vehicleId);
  }

  async remove(tx: Transaction, ctx: InventoryContext, vehicleId: string): Promise<void> {
    await this.get(tx, ctx.workspaceId, vehicleId);
    await this.apply(tx, ctx, {
      opId: randomUUID(),
      entity: 'veiculo',
      op: 'delete',
      entityId: vehicleId,
      payload: { id: vehicleId, deletedAt: Date.now() },
    });
  }

  private async upsert(
    tx: Transaction,
    ctx: InventoryContext,
    id: string,
    fields: { name: string; plate?: string | null; maxWeightKg?: number | null; note?: string | null; loadStartedAt?: number },
  ): Promise<void> {
    await this.apply(tx, ctx, {
      opId: randomUUID(),
      entity: 'veiculo',
      op: 'upsert',
      entityId: id,
      payload: {
        id,
        name: fields.name,
        plate: fields.plate || null,
        maxWeightKg: fields.maxWeightKg ?? null,
        note: fields.note || null,
        ...(fields.loadStartedAt !== undefined ? { loadStartedAt: fields.loadStartedAt } : {}),
      },
    });
  }

  private async apply(tx: Transaction, ctx: InventoryContext, operation: Operation): Promise<void> {
    const { results } = await this.sync.push(tx, ctx.workspaceId, ctx.userId, null, ctx.permissions, { operations: [operation] }, ctx.plan);
    const result = results[0];
    if (!result) throw new AppError(500, ErrorCode.INTERNAL, 'A alteração não foi processada.');
    if (result.status === 'aplicada' || result.status === 'duplicada') return;
    const status = result.code === ErrorCode.MISSING_PERMISSION ? 403 : result.code === ErrorCode.VALIDATION_FAILED ? 400 : 409;
    throw new AppError(status, (result.code as never) ?? ErrorCode.CONFLICT, result.message ?? 'A alteração não foi aceita.');
  }
}
