import type { Entitlement } from '../api/types';
import { blocksPromo } from './promo';

/**
 * Espaço do plano Equipe no fim das telas de consulta, só para o plano
 * gratuito (docs/espaco-do-plano-equipe.md). Regras puras, sem React, para
 * testar sem navegador.
 */

export type UpgradeSlotScreen = 'estoque' | 'historico' | 'relatorios';

/** Empresa nova não vê: a primeira semana é para cadastrar, não para vender. */
export const UPGRADE_SLOT_GRACE_DAYS = 7;

/** A partir daqui o Estoque já mostra o aviso do limite; dois convites na mesma tela cansam. */
const LIMIT_NOTICE_RATIO = 0.8;

export interface UpgradeSlotInput {
  screen: UpgradeSlotScreen;
  /** `null` enquanto carrega ou se falhou: na dúvida, nada aparece. */
  entitlement: Pick<Entitlement, 'active' | 'state' | 'limits' | 'usage'> | null;
  /** Só quem pode assinar vê o convite. */
  canSubscribe: boolean;
  workspaceCreatedAt: string | null;
  now?: number;
}

export function upgradeSlotVisible({ screen, entitlement, canSubscribe, workspaceCreatedAt, now = Date.now() }: UpgradeSlotInput): boolean {
  if (!entitlement || !canSubscribe || !workspaceCreatedAt) return false;
  if (entitlement.active || blocksPromo(entitlement.state)) return false;
  const created = Date.parse(workspaceCreatedAt);
  if (!Number.isFinite(created) || now - created < UPGRADE_SLOT_GRACE_DAYS * 86_400_000) return false;
  const limit = entitlement.limits.products;
  if (screen === 'estoque' && limit !== null && entitlement.usage.products >= limit * LIMIT_NOTICE_RATIO) return false;
  return true;
}

export interface UpgradeSlotText {
  title: string;
  text: string;
}

/** Cada tela fala do que a pessoa está olhando. Sem preço: ele vive no Painel › Planos. */
export function upgradeSlotText(screen: UpgradeSlotScreen, productLimit: number | null): UpgradeSlotText {
  switch (screen) {
    case 'estoque':
      return {
        title: 'Cadastre tudo o que você vende',
        text: productLimit === null ? 'No plano Equipe, os produtos não têm limite.' : `No plano gratuito cabem ${productLimit} produtos. No Equipe, não há limite.`,
      };
    case 'historico':
      return { title: 'Saiba o que mais vende e o que está parado', text: 'A Análise Avançada usa as suas movimentações para mostrar. Vem no plano Equipe.' };
    case 'relatorios':
      return { title: 'Saiba quando cada produto vai acabar', text: 'A Análise Avançada calcula pelas suas saídas. Vem no plano Equipe.' };
  }
}
