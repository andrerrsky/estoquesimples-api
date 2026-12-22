import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { track } from '../lib/analytics';
import { upgradeSlotText, upgradeSlotVisible, type UpgradeSlotScreen } from '../lib/upgrade-slot';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { Icon } from './Icon';

import '../styles/upgrade-slot.css';

/**
 * Convite do plano Equipe, sempre o último bloco da página: aparece depois do
 * conteúdo e some para quem assina sem mover nada. Conteúdo nosso, sem script
 * de terceiros. Ver docs/espaco-do-plano-equipe.md.
 */
export function UpgradeSlot({ screen }: { screen: UpgradeSlotScreen }) {
  const { entitlement, workspace, can } = useWorkspace();
  const visible = upgradeSlotVisible({
    screen,
    entitlement,
    canSubscribe: can('assinatura.gerenciar'),
    workspaceCreatedAt: workspace?.createdAt ?? null,
  });
  const box = useRef<HTMLElement>(null);

  // Fica no fim da página: só conta como visto quando metade dele entra na tela.
  useEffect(() => {
    const element = box.current;
    if (!visible || !element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        track('upgrade_slot.viewed', { screen });
      },
      { threshold: 0.5 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, screen]);

  if (!visible) return null;
  const { title, text } = upgradeSlotText(screen, entitlement?.limits.products ?? null);

  return (
    <aside ref={box} className="upgrade-slot no-print" aria-label="Conheça o plano Equipe">
      <span className="upgrade-slot__icon" aria-hidden="true">
        <Icon name={screen === 'estoque' ? 'box' : 'trend'} size={20} />
      </span>
      <div className="upgrade-slot__body">
        <p className="upgrade-slot__title">{title}</p>
        <p className="upgrade-slot__text">{text}</p>
        <p className="upgrade-slot__note">Quem assina não vê este aviso.</p>
        <Link to={`/app/plano?origem=espaco_${screen}`} className="btn btn--secondary btn--sm" onClick={() => track('upgrade_slot.clicked', { screen })}>
          Conhecer o plano
        </Link>
      </div>
    </aside>
  );
}
