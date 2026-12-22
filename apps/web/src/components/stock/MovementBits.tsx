import type { Movement } from '../../api/types';
import { fmtDate, fmtQuantity } from '../../lib/format';
import { movementTitle } from '../../lib/labels';
import { fmtKg } from '../../lib/vehicles';
import { Icon } from '../Icon';

type Tone = 'in' | 'out' | 'neutral';

/** Cor da movimentação, como no app: verde entra, vermelho sai, azul corrige. */
export function movementTone(movement: Pick<Movement, 'type' | 'quantity'>): Tone {
  if (movement.type === 'ajuste' || movement.type === 'edicao' || movement.type === 'cancelamento') return 'neutral';
  return movement.quantity >= 0 ? 'in' : 'out';
}

export function TypeBadge({ movement }: { movement: Pick<Movement, 'type' | 'quantity' | 'loanTo' | 'loanMovementId'> }) {
  return <span className={`type-badge type-badge--${movementTone(movement)}`}>{movementTitle(movement)}</span>;
}

export function MovementAmount({ movement }: { movement: Pick<Movement, 'type' | 'quantity' | 'unit'> }) {
  return (
    <span className={`movement movement--${movementTone(movement)}`}>
      {movement.quantity > 0 ? '+' : ''}
      {fmtQuantity(movement.quantity)} <span className="qty__unit">{movement.unit && movement.unit.trim() !== '' ? movement.unit : 'un'}</span>
    </span>
  );
}

/** Linhas de empréstimo e de caminhão de uma movimentação; nada para quem não usa. */
export function MovementExtras({ movement, className }: { movement: Movement; className: string }) {
  return (
    <>
      {movement.loanTo && (
        <div className={className} style={{ display: 'block' }}>
          <Icon name="tool" size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {movement.loanMovementId ? 'Devolvido por' : 'Emprestado para'} {movement.loanTo}
          {movement.loanDueOn && !movement.loanMovementId && ` · até ${fmtDate(movement.loanDueOn)}`}
        </div>
      )}
      {movement.vehicleName && (
        <div className={className} style={{ display: 'block' }}>
          <Icon name="truck" size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {movement.vehicleName}
          {movement.weightKg != null && ` · ${fmtKg(movement.weightKg)}`}
        </div>
      )}
    </>
  );
}
