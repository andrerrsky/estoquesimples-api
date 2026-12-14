import { useSearchParams } from 'react-router-dom';

import { fmtDate } from './format';

/**
 * Período dos relatórios e da ficha do cliente: atalhos ou um intervalo de
 * datas escolhido à mão. Vive na URL (`periodo`, `de`, `ate`) para o link e o
 * botão de voltar guardarem a escolha. A API entende os mesmos atalhos e,
 * quando recebe `from`/`to`, usa as datas.
 */
export type PeriodKey = 'today' | '7d' | '30d' | '90d' | 'year' | 'lastYear' | 'all' | 'custom';

export interface Period {
  key: PeriodKey;
  /** Só em `custom`: dias (AAAA-MM-DD), ambos inclusivos. */
  from?: string;
  to?: string;
}

/** Na URL, os atalhos novos ganham nome em português; os antigos ficam como eram. */
const URL_KEYS: Record<Exclude<PeriodKey, 'custom'>, string> = {
  today: 'today',
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  year: 'ano',
  lastYear: 'ano-passado',
  all: 'all',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function todayDay(): string {
  return new Date().toLocaleDateString('en-CA');
}

export function shiftDay(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function periodOptions(withToday: boolean): Array<{ key: PeriodKey; label: string }> {
  return [
    ...(withToday ? [{ key: 'today' as const, label: 'Hoje' }] : []),
    { key: '7d', label: '7 dias' },
    { key: '30d', label: '30 dias' },
    { key: '90d', label: '90 dias' },
    { key: 'year', label: 'Este ano' },
    { key: 'lastYear', label: 'Ano passado' },
    { key: 'all', label: 'Tudo' },
    { key: 'custom', label: 'Datas' },
  ];
}

/** Parâmetros da API (`/reports/*`, `/customers/:id`). */
export function periodParams(period: Period): Record<string, string | undefined> {
  if (period.key === 'custom') return { from: period.from, to: period.to };
  return { period: period.key };
}

/** Limites para a lista de movimentações (`/movements?from&to`). */
export function periodBounds(period: Period): { from?: Date; to?: Date } {
  const today = todayDay();
  const start = (day: string) => new Date(`${day}T00:00:00`);
  const end = (day: string) => new Date(`${day}T23:59:59.999`);
  const year = Number(today.slice(0, 4));
  switch (period.key) {
    case 'today':
      return { from: start(today) };
    case '7d':
    case '30d':
    case '90d': {
      const days = period.key === '7d' ? 7 : period.key === '30d' ? 30 : 90;
      return { from: new Date(Date.now() - days * 86_400_000) };
    }
    case 'year':
      return { from: start(`${year}-01-01`) };
    case 'lastYear':
      return { from: start(`${year - 1}-01-01`), to: end(`${year - 1}-12-31`) };
    case 'custom':
      return { from: period.from ? start(period.from) : undefined, to: period.to ? end(period.to) : undefined };
    default:
      return {};
  }
}

/** Para encaixar numa frase: "Vendas {texto}". */
export function periodText(period: Period): string {
  const year = Number(todayDay().slice(0, 4));
  switch (period.key) {
    case 'today':
      return 'hoje';
    case '7d':
      return 'nos últimos 7 dias';
    case '30d':
      return 'nos últimos 30 dias';
    case '90d':
      return 'nos últimos 90 dias';
    case 'year':
      return `em ${year}`;
    case 'lastYear':
      return `em ${year - 1}`;
    case 'all':
      return 'desde o início';
    case 'custom':
      if (period.from && period.to) return period.from === period.to ? `em ${fmtDate(period.from)}` : `de ${fmtDate(period.from)} a ${fmtDate(period.to)}`;
      if (period.from) return `desde ${fmtDate(period.from)}`;
      if (period.to) return `até ${fmtDate(period.to)}`;
      return 'desde o início';
  }
}

/** Período guardado na URL. */
export function usePeriodParam(fallback: Exclude<PeriodKey, 'custom'>): [Period, (next: Period) => void] {
  const [params, setParams] = useSearchParams();
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const raw = params.get('periodo');
  let period: Period;
  if (DAY.test(from) || DAY.test(to)) {
    period = { key: 'custom', from: DAY.test(from) ? from : undefined, to: DAY.test(to) ? to : undefined };
  } else {
    const key = (Object.keys(URL_KEYS) as Array<keyof typeof URL_KEYS>).find((candidate) => URL_KEYS[candidate] === raw);
    period = { key: key ?? fallback };
  }

  const set = (next: Period) => {
    setParams(
      (current) => {
        const out = new URLSearchParams(current);
        out.delete('periodo');
        out.delete('de');
        out.delete('ate');
        if (next.key === 'custom') {
          if (next.from) out.set('de', next.from);
          if (next.to) out.set('ate', next.to);
        } else if (next.key !== fallback) {
          out.set('periodo', URL_KEYS[next.key]);
        }
        return out;
      },
      { replace: true },
    );
  };
  return [period, set];
}

/** Chave estável para o cache das consultas. */
export function periodKey(period: Period): string {
  return period.key === 'custom' ? `custom:${period.from ?? ''}:${period.to ?? ''}` : period.key;
}
