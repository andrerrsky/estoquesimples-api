import { describe, expect, it } from 'vitest';

import type { Product } from '../src/api/types';
import { exitWeight } from '../src/components/stock/VehicleFields';
import { parseKg } from '../src/lib/format';
import { movementTitle } from '../src/lib/labels';
import { dueLabel } from '../src/lib/loans';
import { fmtKg, overBy, soldByWeight, unitWeightKg } from '../src/lib/vehicles';

const product = (unit: string | null, weight: number | null = null) => ({ unit, unitWeightKg: weight }) as Product;

describe('prazo do empréstimo', () => {
  it('diz o prazo em palavras e nunca acusa atraso do que voltou ou não tem data', () => {
    expect(dueLabel({ daysLeft: -1, pending: 1 })).toEqual({ label: 'Atrasado 1 dia', tone: 'error' });
    expect(dueLabel({ daysLeft: -12, pending: 1 }).label).toBe('Atrasado 12 dias');
    expect(dueLabel({ daysLeft: 0, pending: 1 }).label).toBe('Volta hoje');
    expect(dueLabel({ daysLeft: 1, pending: 1 }).label).toBe('Volta amanhã');
    expect(dueLabel({ daysLeft: null, pending: 1 })).toEqual({ label: 'Sem prazo', tone: 'neutral' });
    expect(dueLabel({ daysLeft: -12, pending: 0 }).label).toBe('Devolvido');
  });

  it('só empréstimo e devolução ganham nome próprio', () => {
    expect(movementTitle({ type: 'saida' })).toBe('Saída');
    expect(movementTitle({ type: 'saida', loanTo: 'João' })).toBe('Empréstimo');
    expect(movementTitle({ type: 'entrada', loanTo: 'João', loanMovementId: 'x' })).toBe('Devolução');
    expect(movementTitle({ type: 'cancelamento', loanTo: 'João' })).toBe('Estorno');
  });
});

describe('peso da carga', () => {
  it('usa a unidade quando o produto é vendido por peso', () => {
    expect(unitWeightKg(product('kg', 99))).toBe(1);
    expect(unitWeightKg(product('G.'))).toBe(0.001);
    expect(unitWeightKg(product('un', 12.5))).toBe(12.5);
    expect(unitWeightKg(product('un', 0))).toBeNull();
    expect(unitWeightKg(product(null))).toBeNull();
    expect(soldByWeight('Kg')).toBe(true);
  });

  it('peso desconhecido fica desconhecido, não vira zero', () => {
    expect(exitWeight(product('un', 10), 4, '')).toBe(40);
    expect(exitWeight(product('un', 10), null, '')).toBeNull();
    expect(exitWeight(product('saco'), 4, '')).toBeNull();
    expect(exitWeight(product('saco'), 4, '100,5')).toBe(100.5);
  });

  it('lê o ponto como milhar no peso', () => {
    expect(parseKg('8.000')).toBe(8000);
    expect(parseKg('1.250.000')).toBe(1_250_000);
    expect(parseKg('8000')).toBe(8000);
    expect(parseKg('1.250,5')).toBe(1250.5);
    expect(parseKg('2.5')).toBe(2.5);
    expect(parseKg('0.250')).toBe(0.25);
    expect(parseKg('')).toBeNull();
  });

  it('acusa só o que passa do limite', () => {
    expect(overBy(8000, 8000)).toBe(0);
    expect(overBy(8000, 8500.5)).toBe(500.5);
    expect(overBy(null, 99999)).toBe(0);
    expect(fmtKg(1250.456)).toBe('1.250,46 kg');
  });
});
