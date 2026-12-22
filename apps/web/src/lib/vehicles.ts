import { useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import type { Product, Vehicle } from '../api/types';
import { fmtQuantity } from './format';
import { inventoryKeys } from './inventory';

export function useVehicles(workspaceId: string, base: string, enabled = true) {
  return useQuery({
    queryKey: [...inventoryKeys.vehicles(workspaceId), 'list'],
    queryFn: () => api.get<{ items: Vehicle[] }>(`${base}/vehicles`),
    enabled,
    staleTime: 15_000,
  });
}

const normalize = (unit: string | null | undefined) => (unit ?? '').trim().toLowerCase().replace(/\./g, '');

/** Produto contado por peso: a própria unidade já diz quanto pesa. */
export function soldByWeight(unit: string | null | undefined): boolean {
  return normalize(unit) === 'kg' || normalize(unit) === 'g';
}

/** Quilos de uma unidade do produto; `null` = não informado. Mesma regra da API (units.ts). */
export function unitWeightKg(product: Pick<Product, 'unit' | 'unitWeightKg'>): number | null {
  const unit = normalize(product.unit);
  if (unit === 'kg') return 1;
  if (unit === 'g') return 0.001;
  return product.unitWeightKg !== null && product.unitWeightKg > 0 ? product.unitWeightKg : null;
}

export const fmtKg = (value: number): string => `${fmtQuantity(Math.round(value * 100) / 100)} kg`;

/** Quanto a carga passa do limite (0 = cabe, ou o caminhão não tem limite). */
export function overBy(maxWeightKg: number | null, loadKg: number): number {
  return maxWeightKg === null ? 0 : Math.max(0, Math.round((loadKg - maxWeightKg) * 100) / 100);
}
