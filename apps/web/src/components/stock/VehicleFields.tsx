import { Link } from 'react-router-dom';

import type { Product, Vehicle } from '../../api/types';
import { fmtStock, parseKg } from '../../lib/format';
import { fmtKg, overBy, unitWeightKg } from '../../lib/vehicles';
import { Field, Meter, Notice } from '../ui';

export interface VehicleInput {
  vehicleId: string;
  /** Peso digitado quando o produto não tem peso cadastrado. */
  weight: string;
}

export const EMPTY_VEHICLE: VehicleInput = { vehicleId: '', weight: '' };

/** Peso desta saída: do produto ou, sem ele, o que a pessoa digitou. */
export function exitWeight(product: Product, amount: number | null, typed: string): number | null {
  const perUnit = unitWeightKg(product);
  if (perUnit !== null) return amount !== null && !Number.isNaN(amount) && amount > 0 ? perUnit * amount : null;
  const weight = parseKg(typed);
  return weight !== null && !Number.isNaN(weight) && weight > 0 ? weight : null;
}

/**
 * Caminhão da saída, com a carga do dia e como ela fica com este item.
 *
 * Passar do limite avisa e não bloqueia: quem está no pátio pode ter motivo
 * (peso cadastrado errado, item que ainda vai descer), e impedir a saída
 * deixaria o estoque diferente da realidade.
 */
export function VehicleFields({
  vehicles,
  product,
  amount,
  value,
  onChange,
  weightError,
  countsToday,
  onLeave,
}: {
  vehicles: Vehicle[];
  product: Product;
  amount: number | null;
  value: VehicleInput;
  onChange: (value: VehicleInput) => void;
  weightError?: string | undefined;
  /** Saída lançada em outro dia não entra na carga de hoje. */
  countsToday: boolean;
  onLeave: () => void;
}) {
  if (vehicles.length === 0) {
    return (
      <p className="field__hint">
        Para escolher o caminhão da saída, <Link to="/app/caminhoes" onClick={onLeave}>cadastre o primeiro</Link>.
      </p>
    );
  }

  const vehicle = vehicles.find((item) => item.id === value.vehicleId) ?? null;
  const perUnit = unitWeightKg(product);
  const weight = exitWeight(product, amount, value.weight);
  const after = (vehicle?.load.weightKg ?? 0) + (weight ?? 0);
  const over = vehicle && countsToday ? overBy(vehicle.maxWeightKg, after) : 0;

  return (
    <>
      <Field label="Caminhão" optional>
        <select className="select" value={value.vehicleId} onChange={(event) => onChange({ ...value, vehicleId: event.target.value })}>
          <option value="">Sem caminhão</option>
          {vehicles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.plate ? ` · ${item.plate}` : ''}
              {item.maxWeightKg !== null ? ` · até ${fmtKg(item.maxWeightKg)}` : ''}
            </option>
          ))}
        </select>
      </Field>
      {vehicle && (
        <>
          {perUnit === null && (
            <Field label="Peso desta saída (kg)" error={weightError} optional hint="Para calcular sozinho, informe o peso por unidade no cadastro do produto.">
              <input className="input num" value={value.weight} onChange={(event) => onChange({ ...value, weight: event.target.value })} inputMode="decimal" placeholder="0" />
            </Field>
          )}
          {countsToday && (
            <div className="load-preview" aria-live="polite">
              <div className="load-preview__row">
                <span>Já na carga</span>
                <strong>{fmtKg(vehicle.load.weightKg)}</strong>
              </div>
              <div className="load-preview__row">
                <span>
                  Esta saída
                  {perUnit !== null && amount ? <span className="faint"> · {fmtStock(amount, product.unit)}</span> : null}
                </span>
                <strong>{weight === null ? '—' : `+ ${fmtKg(weight)}`}</strong>
              </div>
              <div className="load-preview__row load-preview__row--total">
                <span>Total</span>
                <strong>
                  {fmtKg(after)}
                  {vehicle.maxWeightKg !== null && <span className="muted"> de {fmtKg(vehicle.maxWeightKg)}</span>}
                </strong>
              </div>
              {vehicle.maxWeightKg !== null && <Meter value={after} max={vehicle.maxWeightKg} label="Carga do caminhão" />}
            </div>
          )}
          {over > 0 && (
            <Notice tone="error" title={`Passa ${fmtKg(over)} do limite`}>
              {vehicle.name} aguenta {fmtKg(vehicle.maxWeightKg ?? 0)}. Diminua a quantidade ou escolha outro caminhão.
            </Notice>
          )}
        </>
      )}
    </>
  );
}
