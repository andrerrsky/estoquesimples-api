import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

/**
 * Período dos relatórios e da ficha do cliente.
 *
 * Atalhos (`period`) ou um intervalo de datas (`from`/`to`, dias inteiros no
 * fuso da loja, ambos inclusivos). Quando vem data, ela manda e `period` é
 * ignorado. Os atalhos antigos (today/7d/30d/90d/all) continuam iguais: o app
 * 54 e quem já tinha o link salvo recebem os mesmos números de antes.
 */
export const TIME_ZONE = 'America/Sao_Paulo';

export const PERIOD_KEYS = ['today', '7d', '30d', '90d', 'year', 'lastYear', 'all'] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato AAAA-MM-DD.');

export function rangeQuery(defaultPeriod: PeriodKey) {
  return z.object({ period: z.enum(PERIOD_KEYS).default(defaultPeriod), from: day.optional(), to: day.optional() }).strict();
}

export type RangeQuery = { period: PeriodKey; from?: string | undefined; to?: string | undefined };

export interface Range {
  /** `custom` quando veio intervalo de datas. */
  period: PeriodKey | 'custom';
  /** Início (inclusivo) e fim (exclusivo) para comparar com `occurred_at`. */
  from: SQL;
  to: SQL;
  /** Mesmo intervalo em dias da loja, para a tela preencher o gráfico. null = desde sempre. */
  fromDay: string | null;
  toDay: string;
  /** Sem início: "desde sempre". */
  open: boolean;
}

/** Hoje (AAAA-MM-DD) no fuso da loja. */
export function todayInStore(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

export function addDays(dayText: string, amount: number): string {
  const date = new Date(`${dayText}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Meia-noite de um dia da loja, como timestamptz. */
const startOf = (dayText: string): SQL => sql`(${dayText}::date::timestamp AT TIME ZONE ${TIME_ZONE})`;
const NEVER = sql`'-infinity'::timestamptz`;
const FOREVER = sql`'infinity'::timestamptz`;

export function resolveRange(query: RangeQuery, now = new Date()): Range {
  const today = todayInStore(now);
  if (query.from || query.to) {
    // Datas trocadas (fim antes do início) valem como o mesmo intervalo.
    if (query.from && query.to && query.from > query.to) query = { ...query, from: query.to, to: query.from };
    // O gráfico vai até hoje, mesmo que o fim escolhido seja no futuro.
    const toDay = query.to && query.to < today ? query.to : today;
    return {
      period: 'custom',
      from: query.from ? startOf(query.from) : NEVER,
      to: query.to ? startOf(addDays(query.to, 1)) : FOREVER,
      fromDay: query.from ?? null,
      toDay,
      open: !query.from,
    };
  }
  const year = today.slice(0, 4);
  switch (query.period) {
    case 'today':
      return { period: 'today', from: startOf(today), to: FOREVER, fromDay: today, toDay: today, open: false };
    case 'year':
      return { period: 'year', from: startOf(`${year}-01-01`), to: FOREVER, fromDay: `${year}-01-01`, toDay: today, open: false };
    case 'lastYear': {
      const last = String(Number(year) - 1);
      return { period: 'lastYear', from: startOf(`${last}-01-01`), to: startOf(`${year}-01-01`), fromDay: `${last}-01-01`, toDay: `${last}-12-31`, open: false };
    }
    case 'all':
      return { period: 'all', from: NEVER, to: FOREVER, fromDay: null, toDay: today, open: true };
    default: {
      // Janela móvel, como sempre foi: agora menos N dias.
      const days = query.period === '7d' ? 7 : query.period === '30d' ? 30 : 90;
      return {
        period: query.period,
        from: sql`now() - ${`${days} days`}::interval`,
        to: FOREVER,
        fromDay: addDays(today, -(days - 1)),
        toDay: today,
        open: false,
      };
    }
  }
}

/** `occurred_at` dentro do período. */
export function inRange(column: SQL, range: Range): SQL {
  return sql`${column} >= ${range.from} AND ${column} < ${range.to}`;
}

/**
 * Recorte do gráfico diário: o período, limitado aos últimos 366 dias dele
 * (um ano cabe inteiro; "desde sempre" mostra o último ano).
 */
export function chartRange(column: SQL, range: Range): SQL {
  const floor = startOf(addDays(range.toDay, -365));
  return sql`${column} >= greatest(${range.from}, ${floor}) AND ${column} < ${range.to}`;
}

/** O que a resposta devolve sobre o período, para a tela escrever e desenhar. */
export function rangeView(range: Range) {
  return { period: range.period, from: range.fromDay, to: range.toDay };
}
