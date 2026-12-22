import { Link } from 'react-router-dom';

import { Icon, type IconName } from './Icon';
import { Empty, PageHeader } from './ui';

/** Tela de um controle opcional que ainda está desligado em Opções. */
export function FeatureOff({ title, icon, children }: { title: string; icon: IconName; children: string }) {
  return (
    <div className="page">
      <PageHeader title={title} />
      <Empty icon={icon} title={`Controle de ${title.toLowerCase()} desligado`} actions={<Link to="/app/opcoes" className="btn btn--primary">Ir para Opções</Link>}>
        {children}
      </Empty>
    </div>
  );
}

/** Selo do plano ao lado do título de um controle pago. */
export function PlanTag() {
  return (
    <span className="badge badge--brand">
      <Icon name="lock" size={12} /> Plano Equipe
    </span>
  );
}
