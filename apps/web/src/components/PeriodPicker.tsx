import { useEffect, useMemo, useRef, useState } from 'react';

import { periodOptions, shiftDay, todayDay, type Period, type PeriodKey } from '../lib/period';
import { Icon } from './Icon';
import { moveFocusWithArrows } from './ui';

/**
 * Atalhos de período numa fila (no celular, rola para o lado em vez de
 * quebrar em várias linhas) e, em "Datas", um calendário de intervalo: um
 * toque no primeiro dia, outro no último, "Aplicar". Os dois campos de data
 * soltos de antes exigiam abrir e acertar cada um; o calendário mostra o
 * intervalo pintado e diz quantos dias são.
 */
export function PeriodPicker({
  value,
  onChange,
  withToday = false,
  label = 'Período',
}: {
  value: Period;
  onChange: (next: Period) => void;
  withToday?: boolean;
  label?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // No celular a fila rola: o período escolhido precisa estar à vista.
  useEffect(() => {
    const container = row.current;
    const active = container?.querySelector<HTMLElement>('.chip.active');
    if (!container || !active) return;
    const left = active.offsetLeft - container.offsetLeft;
    if (left < container.scrollLeft || left + active.offsetWidth > container.scrollLeft + container.clientWidth) {
      container.scrollLeft = left - (container.clientWidth - active.offsetWidth) / 2;
    }
  }, [value.key, value.from, value.to]);

  const pick = (key: PeriodKey) => {
    if (key === 'custom') {
      setOpen((current) => !current);
      return;
    }
    setOpen(false);
    if (key !== value.key) onChange({ key });
  };

  const custom = value.key === 'custom' && value.from && value.to;

  return (
    <div className="period no-print">
      <div ref={row} className="chips chips--scroll" role="radiogroup" aria-label={label} onKeyDown={(event) => moveFocusWithArrows(event, '[role="radio"]')}>
        {periodOptions(withToday).map((item) => {
          const active = item.key === value.key;
          const isDates = item.key === 'custom';
          return (
            <button
              key={item.key}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              className={`chip ${active ? 'active' : ''} ${isDates ? 'chip--dates' : ''}`}
              onClick={() => pick(item.key)}
            >
              {isDates && <Icon name="calendar" size={15} />}
              {isDates && custom ? rangeLabel(value.from!, value.to!) : isDates ? 'Escolher datas' : item.label}
            </button>
          );
        })}
      </div>
      {open && (
        <RangeCalendar
          initialFrom={value.key === 'custom' ? value.from : undefined}
          initialTo={value.key === 'custom' ? value.to : undefined}
          onCancel={() => setOpen(false)}
          onApply={(from, to) => {
            setOpen(false);
            onChange({ key: 'custom', from, to });
          }}
        />
      )}
    </div>
  );
}

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "10/12 – 25/12" (com ano quando não é o atual). */
function rangeLabel(from: string, to: string): string {
  const year = todayDay().slice(0, 4);
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year;
  const short = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}${withYear ? `/${day.slice(2, 4)}` : ''}`;
  return from === to ? short(from) : `${short(from)} – ${short(to)}`;
}

/** "Dezembro de 2026". */
function monthLabel(month: string): string {
  const text = MONTH.format(new Date(`${month}T00:00:00Z`));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function fullDate(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Primeiro dia do mês de `day` (AAAA-MM-01). */
function monthOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

function addMonths(month: string, amount: number): string {
  const date = new Date(`${month}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 10);
}

function RangeCalendar({
  initialFrom,
  initialTo,
  onApply,
  onCancel,
}: {
  initialFrom?: string;
  initialTo?: string;
  onApply: (from: string, to: string) => void;
  onCancel: () => void;
}) {
  const today = todayDay();
  const [from, setFrom] = useState<string | null>(initialFrom ?? null);
  const [to, setTo] = useState<string | null>(initialTo ?? null);
  const [month, setMonth] = useState(monthOf(initialTo ?? today));
  const [hover, setHover] = useState<string | null>(null);

  const days = useMemo(() => {
    const first = new Date(`${month}T00:00:00Z`);
    const lead = first.getUTCDay();
    const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const cells: Array<string | null> = Array.from({ length: lead }, () => null);
    for (let index = 0; index < count; index += 1) cells.push(shiftDay(month, index));
    return cells;
  }, [month]);

  const choose = (day: string) => {
    // Primeiro toque (ou recomeço depois de um intervalo completo): início.
    if (!from || to) {
      setFrom(day);
      setTo(null);
      return;
    }
    // Segundo toque: fim; antes do início, os dois trocam de lugar.
    if (day < from) {
      setTo(from);
      setFrom(day);
    } else {
      setTo(day);
    }
  };

  // Enquanto escolhe o fim, o intervalo acompanha o mouse.
  const end = to ?? (from && hover && hover >= from ? hover : null);
  const inRange = (day: string) => Boolean(from && end && day > from && day < end);
  const canGoForward = addMonths(month, 1) <= today;

  return (
    <div className="range-cal" role="group" aria-label="Escolher datas">
      <div className="range-cal__head">
        <button type="button" className="range-cal__nav" onClick={() => setMonth(addMonths(month, -1))} aria-label="Mês anterior">
          <Icon name="chevronLeft" size={18} />
        </button>
        <strong className="range-cal__month">{monthLabel(month)}</strong>
        <button type="button" className="range-cal__nav" onClick={() => setMonth(addMonths(month, 1))} disabled={!canGoForward} aria-label="Próximo mês">
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="range-cal__grid" onMouseLeave={() => setHover(null)}>
        {WEEKDAYS.map((weekday, index) => (
          <span key={`w${index}`} className="range-cal__weekday" aria-hidden="true">
            {weekday}
          </span>
        ))}
        {days.map((day, index) =>
          day === null ? (
            <span key={`e${index}`} />
          ) : (
            <button
              key={day}
              type="button"
              disabled={day > today}
              className={['range-cal__day', day === from || day === end ? 'is-edge' : '', inRange(day) ? 'is-in' : '', day === today ? 'is-today' : '']
                .filter(Boolean)
                .join(' ')}
              aria-pressed={day === from || day === to}
              aria-label={fullDate(day)}
              onClick={() => choose(day)}
              onMouseEnter={() => setHover(day)}
            >
              {Number(day.slice(8, 10))}
            </button>
          ),
        )}
      </div>
      <p className="range-cal__summary" aria-live="polite">
        {!from
          ? 'Toque no primeiro dia.'
          : !to
            ? `Início ${fullDate(from)}. Agora toque no último dia.`
            : `${fullDate(from)} a ${fullDate(to)} · ${daysBetween(from, to)} ${daysBetween(from, to) === 1 ? 'dia' : 'dias'}`}
      </p>
      <div className="range-cal__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" className="btn btn--primary btn--sm" disabled={!from} onClick={() => from && onApply(from, to ?? from)}>
          Aplicar
        </button>
      </div>
    </div>
  );
}
