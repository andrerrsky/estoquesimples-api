import { useEffect, useRef } from 'react';

import { periodOptions, shiftDay, todayDay, type Period, type PeriodKey } from '../lib/period';

/**
 * Atalhos de período numa fila (no celular, rola para o lado em vez de
 * quebrar em várias linhas) e, em "Datas", os campos de início e fim.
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
  const today = todayDay();
  const row = useRef<HTMLDivElement>(null);

  // No celular a fila rola: o período escolhido precisa estar à vista.
  useEffect(() => {
    const container = row.current;
    const active = container?.querySelector<HTMLElement>('.chip.active');
    if (!container || !active) return;
    const left = active.offsetLeft - container.offsetLeft;
    if (left < container.scrollLeft || left + active.offsetWidth > container.scrollLeft + container.clientWidth) {
      container.scrollLeft = left - (container.clientWidth - active.offsetWidth) / 2;
    }
  }, [value.key]);

  const pick = (key: PeriodKey) => {
    if (key === value.key) return;
    // Ao abrir "Datas", começa nos últimos 30 dias: dá para ajustar só uma ponta.
    onChange(key === 'custom' ? { key, from: shiftDay(today, -29), to: today } : { key });
  };

  return (
    <div className="period no-print">
      <div ref={row} className="chips chips--scroll" role="radiogroup" aria-label={label}>
        {periodOptions(withToday).map((item) => (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={item.key === value.key}
            className={`chip ${item.key === value.key ? 'active' : ''}`}
            onClick={() => pick(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {value.key === 'custom' && (
        <div className="period__dates">
          <label className="period__date">
            <span>De</span>
            <input
              type="date"
              className="input"
              value={value.from ?? ''}
              max={value.to ?? today}
              onChange={(event) => onChange({ ...value, from: event.target.value || undefined })}
            />
          </label>
          <label className="period__date">
            <span>Até</span>
            <input
              type="date"
              className="input"
              value={value.to ?? ''}
              min={value.from}
              max={today}
              onChange={(event) => onChange({ ...value, to: event.target.value || undefined })}
            />
          </label>
        </div>
      )}
    </div>
  );
}
