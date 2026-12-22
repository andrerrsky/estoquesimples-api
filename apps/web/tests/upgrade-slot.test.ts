import { describe, expect, it } from 'vitest';

import type { Entitlement, SubscriptionState } from '../src/api/types';
import { upgradeSlotText, upgradeSlotVisible, type UpgradeSlotInput } from '../src/lib/upgrade-slot';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

function plan(over: Partial<Entitlement> = {}, products = 5): UpgradeSlotInput['entitlement'] {
  return {
    active: false,
    state: 'sem_assinatura' as SubscriptionState,
    limits: { products: 30, members: 1, images: 100 },
    usage: { products, members: 1, images: 0 },
    ...over,
  };
}

const base: UpgradeSlotInput = { screen: 'historico', entitlement: plan(), canSubscribe: true, workspaceCreatedAt: daysAgo(30), now: NOW };

describe('espaço do plano Equipe', () => {
  it('aparece para o gratuito com mais de 7 dias', () => {
    expect(upgradeSlotVisible(base)).toBe(true);
    expect(upgradeSlotVisible({ ...base, workspaceCreatedAt: daysAgo(7) })).toBe(true);
  });

  it('nunca aparece para quem assina, nem durante problema de pagamento', () => {
    expect(upgradeSlotVisible({ ...base, entitlement: plan({ active: true, state: 'ativa' }) })).toBe(false);
    for (const state of ['carencia', 'suspensa', 'cancelada_mas_ativa'] as SubscriptionState[]) {
      expect(upgradeSlotVisible({ ...base, entitlement: plan({ state }) })).toBe(false);
    }
  });

  it('some na primeira semana, sem permissão de assinar e enquanto o plano carrega', () => {
    expect(upgradeSlotVisible({ ...base, workspaceCreatedAt: daysAgo(6.9) })).toBe(false);
    expect(upgradeSlotVisible({ ...base, canSubscribe: false })).toBe(false);
    expect(upgradeSlotVisible({ ...base, entitlement: null })).toBe(false);
    expect(upgradeSlotVisible({ ...base, workspaceCreatedAt: null })).toBe(false);
  });

  it('no Estoque dá lugar ao aviso do limite (80%); nas outras telas continua', () => {
    expect(upgradeSlotVisible({ ...base, screen: 'estoque', entitlement: plan({}, 23) })).toBe(true);
    expect(upgradeSlotVisible({ ...base, screen: 'estoque', entitlement: plan({}, 24) })).toBe(false);
    expect(upgradeSlotVisible({ ...base, screen: 'relatorios', entitlement: plan({}, 30) })).toBe(true);
  });

  it('o limite no texto vem do plano da empresa', () => {
    expect(upgradeSlotText('estoque', 50).text).toContain('cabem 50 produtos');
    expect(upgradeSlotText('estoque', null).text).not.toContain('null');
  });
});
