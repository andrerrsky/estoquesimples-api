import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type PointerEvent } from 'react';

import { api } from '../../api/client';
import { fmtDateTime } from '../../lib/format';
import { extendStroke, SIGNATURE_HEIGHT, SIGNATURE_WIDTH, startStroke, strokePath, toPoint, type Strokes } from '../../lib/signature';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { Icon } from '../Icon';
import { Modal, QueryState } from '../ui';

import '../../styles/signature.css';

const VIEW_BOX = `0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`;

/** Quadro para assinar com o dedo, a caneta ou o mouse. */
export function SignaturePad({ value, onChange }: { value: Strokes; onChange: (update: (strokes: Strokes) => Strokes) => void }) {
  // Só o dedo que começou desenha: a palma apoiada na tela não risca.
  const pointer = useRef<number | null>(null);

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (pointer.current !== null || event.button !== 0) return;
    event.preventDefault();
    // Fecha o teclado do celular, que cobriria metade do quadro.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    onChange((strokes) => startStroke(strokes, point));
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== pointer.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    // O navegador junta vários pontos num evento só; sem eles a curva fica quadrada.
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const points = (coalesced.length > 0 ? coalesced : [event.nativeEvent]).map((item) => toPoint(item.clientX, item.clientY, box));
    onChange((strokes) => points.reduce(extendStroke, strokes));
  };
  const stop = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId === pointer.current) pointer.current = null;
  };

  return (
    <div className="signature-pad">
      <svg
        className="signature"
        viewBox={VIEW_BOX}
        role="img"
        aria-label={value.length > 0 ? 'Assinatura feita' : 'Quadro para assinar com o dedo ou o mouse'}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <Ink strokes={value} />
      </svg>
      {value.length === 0 ? (
        <span className="signature-pad__hint" aria-hidden="true">Assine aqui com o dedo ou o mouse</span>
      ) : (
        <button type="button" className="btn btn--ghost btn--sm signature-pad__clear" onClick={() => onChange(() => [])}>
          Limpar
        </button>
      )}
    </div>
  );
}

function Ink({ strokes }: { strokes: Strokes }) {
  return (
    <>
      <line className="signature__line" x1="40" x2="560" y1="190" y2="190" />
      {strokes.map((stroke, index) => (
        <path key={index} className="signature__ink" d={strokePath(stroke)} />
      ))}
    </>
  );
}

export interface SignedMovement {
  id: string;
  productName: string;
  /** Quantidade já com a unidade. */
  amount: string;
  person: string;
  occurredAt: string;
}

/** "Ver assinatura": busca o desenho só quando alguém quer ver. */
export function SignatureLink({ movement }: { movement: SignedMovement }) {
  const { workspaceId, base } = useCurrentWorkspace();
  const [open, setOpen] = useState(false);
  const signature = useQuery({
    queryKey: ['signature', workspaceId, movement.id],
    queryFn: () => api.get<{ strokes: Strokes }>(`${base}/movements/${movement.id}/signature`),
    enabled: open,
    staleTime: Infinity,
  });

  return (
    <>
      <button type="button" className="signature-link" onClick={() => setOpen(true)} aria-label={`Ver assinatura de ${movement.person}`}>
        <Icon name="edit" size={13} /> Ver assinatura
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Assinatura de ${movement.person}`}
        description={<><strong>{movement.productName}</strong> · {movement.amount} · {fmtDateTime(movement.occurredAt)}</>}
      >
        {signature.data ? (
          <svg className="signature signature--view" viewBox={VIEW_BOX} role="img" aria-label={`Assinatura de ${movement.person}`}>
            <Ink strokes={signature.data.strokes} />
          </svg>
        ) : (
          <QueryState loading={signature.isLoading} error={signature.error} onRetry={() => void signature.refetch()} />
        )}
      </Modal>
    </>
  );
}
