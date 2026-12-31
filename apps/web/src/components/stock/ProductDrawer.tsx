import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { api } from '../../api/client';
import type { BatchPage, Movement, Page, Product } from '../../api/types';
import { fmtDate, fmtDateTime, fmtMoney, fmtQuantity, fmtStock } from '../../lib/format';
import { inventoryKeys } from '../../lib/inventory';
import { ProductImage } from '../../lib/product-image';
import { fmtMargin, unitMargin } from '../../lib/profit';
import { fmtKg } from '../../lib/vehicles';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { Icon } from '../Icon';
import { Badge, Drawer, KeyValue, Notice, QueryState, Time } from '../ui';
import { MovementAmount, MovementExtras, TypeBadge } from './MovementBits';

/** Detalhe do produto: saldo, cadastro e as últimas movimentações. */
export function ProductDrawer({
  productId,
  onClose,
  onEdit,
  onMove,
}: {
  productId: string | null;
  onClose: () => void;
  onEdit: (product: Product) => void;
  onMove: (product: Product, type: 'entrada' | 'saida') => void;
}) {
  const { workspaceId, base, can, currency, tracksBatches } = useCurrentWorkspace();
  const open = productId !== null;

  const product = useQuery({
    queryKey: inventoryKeys.product(workspaceId, productId ?? ''),
    queryFn: () => api.get<Product>(`${base}/products/${productId}`),
    enabled: open,
  });
  const movements = useQuery({
    queryKey: [...inventoryKeys.movements(workspaceId), 'recent', productId],
    queryFn: () => api.get<Page<Movement>>(`${base}/movements`, { productId, pageSize: 8 }),
    enabled: open && can('movimentacoes.ver'),
  });

  const batches = useQuery({
    queryKey: [...inventoryKeys.batches(workspaceId), productId],
    queryFn: () => api.get<BatchPage>(`${base}/batches?productId=${productId}&pageSize=50`),
    enabled: open && tracksBatches,
  });

  const item = product.data;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={item?.name ?? 'Produto'}
      subtitle={item?.category ?? undefined}
      footer={
        item && (
          <>
            {can('produtos.editar') && (
              <button type="button" className="btn btn--ghost" onClick={() => onEdit(item)}>
                <Icon name="edit" size={16} /> Editar
              </button>
            )}
            <span className="spacer" />
            {can('movimentacoes.saida') && (
              <button type="button" className="btn btn--out" onClick={() => onMove(item, 'saida')} disabled={item.quantity <= 0}>
                <Icon name="minus" size={16} /> Saída
              </button>
            )}
            {can('movimentacoes.entrada') && (
              <button type="button" className="btn btn--in" onClick={() => onMove(item, 'entrada')}>
                <Icon name="plus" size={16} /> Entrada
              </button>
            )}
          </>
        )
      }
    >
      {!item ? (
        <QueryState loading={product.isLoading} error={product.error} onRetry={() => void product.refetch()} />
      ) : (
        <div className="stack stack--loose">
          {item.photoHash && <ProductImage workspaceId={workspaceId} hash={item.photoHash} name={item.name} size={260} className="pimg--hero" zoomable />}
          <div className="row row--between" style={{ alignItems: 'flex-end' }}>
            <div>
              <div className="caption">Em estoque</div>
              <div className={`qty ${item.lowStock ? 'qty--low' : ''}`} style={{ fontSize: 30, lineHeight: 1.1 }}>
                {fmtQuantity(item.quantity)} <span className="qty__unit" style={{ fontSize: 15 }}>{item.unit || 'un'}</span>
              </div>
            </div>
            {item.outOfStock ? <Badge tone="error">Sem estoque</Badge> : item.lowStock ? <Badge tone="warning">Estoque baixo</Badge> : null}
          </div>

          <KeyValue
            items={[
              { label: 'Valor unitário', value: fmtMoney(item.unitValue, currency) },
              { label: 'Valor em estoque', value: fmtMoney(item.unitValue * item.quantity, currency) },
              { label: 'Preço de custo', value: item.unitCost !== null ? fmtMoney(item.unitCost, currency) : <span className="faint">Não informado</span> },
              { label: 'Margem', value: marginText(item.unitValue, item.unitCost, currency) },
              { label: 'Estoque mínimo', value: item.minStock > 0 ? fmtStock(item.minStock, item.unit) : '—' },
              ...(item.unitWeightKg ? [{ label: 'Peso por unidade', value: fmtKg(item.unitWeightKg) }] : []),
              { label: 'SKU / código', value: item.sku ?? '—' },
              { label: 'Código de barras', value: item.barcode ? <span className="mono">{item.barcode}</span> : '—' },
              { label: 'Fornecedor', value: item.supplier ?? '—' },
              { label: 'Localização', value: item.location ?? '—' },
              { label: 'Atualizado', value: <Time value={item.updatedAt} /> },
            ]}
          />

          {item.description && (
            <div>
              <div className="caption">Descrição</div>
              <p style={{ whiteSpace: 'pre-wrap' }}>{item.description}</p>
            </div>
          )}

          {tracksBatches && batches.isError && !batches.data && (
            <Notice tone="warning" action={<button type="button" className="btn btn--secondary btn--sm" onClick={() => void batches.refetch()}>Tentar de novo</button>}>
              Não foi possível carregar os lotes deste produto.
            </Notice>
          )}
          {tracksBatches && batches.data && batches.data.items.length > 0 && (
            <div>
              <div className="form-section" style={{ margin: '0 0 8px' }}>Lotes em estoque</div>
              <div className="list" style={{ margin: '0 calc(var(--card-padding) * -1)' }}>
                {batches.data.items.map((batch) => (
                  <div key={`${batch.batchCode ?? ''}-${batch.expiresOn ?? ''}`} className="list__item">
                    <div className="list__main">
                      <div className="row" style={{ gap: 8 }}>
                        <strong>{batch.batchCode ?? 'Sem lote'}</strong>
                        {batch.expired && <Badge tone="error">Vencido</Badge>}
                      </div>
                      <div className="list__sub">
                        {batch.expiresOn ? `Vence em ${fmtDate(batch.expiresOn)}` : 'Sem validade informada'}
                        {batch.manufacturedOn ? ` · fabricado em ${fmtDate(batch.manufacturedOn)}` : ''}
                      </div>
                    </div>
                    <div className="list__meta">{fmtStock(batch.quantity, batch.unit ?? item.unit)}</div>
                  </div>
                ))}
              </div>
              {batches.data.summary.withoutBatch > 0 && (
                <p className="muted" style={{ marginTop: 8 }}>
                  {fmtStock(batches.data.summary.withoutBatch, item.unit)} entraram sem lote informado.
                </p>
              )}
            </div>
          )}

          {can('movimentacoes.ver') && (
            <div>
              <div className="row row--between" style={{ marginBottom: 8 }}>
                <div className="form-section" style={{ margin: 0 }}>Últimas movimentações</div>
                <Link to={`/app/historico?produto=${item.id}`} onClick={onClose} style={{ fontSize: 'var(--fs-label)' }}>
                  Ver todas
                </Link>
              </div>
              {movements.data && movements.data.items.length > 0 ? (
                <div className="list" style={{ margin: '0 calc(var(--card-padding) * -1)' }}>
                  {movements.data.items.map((movement) => (
                    <div key={movement.id} className="list__item">
                      <div className="list__main">
                        <div className="row" style={{ gap: 8 }}>
                          <TypeBadge movement={movement} />
                          <span className="list__sub">{fmtDateTime(movement.occurredAt)}</span>
                        </div>
                        <MovementExtras movement={movement} className="list__sub" />
                        {movement.note && <div className="list__sub truncate">{movement.note}</div>}
                      </div>
                      <div className="list__meta">
                        <MovementAmount movement={movement} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : !movements.data ? (
                <QueryState loading={movements.isLoading} error={movements.error} onRetry={() => void movements.refetch()} />
              ) : (
                <p className="muted">Nenhuma movimentação ainda.</p>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

/** "40% · R$ 8,00 por unidade"; sem custo (ou sem preço de venda) não há margem para mostrar. */
function marginText(unitValue: number, unitCost: number | null, currency: string): ReactNode {
  const result = unitMargin(unitValue, unitCost);
  if (!result) return <span className="faint">—</span>;
  return (
    <span style={result.profit < 0 ? { color: 'var(--error)' } : undefined}>
      {fmtMargin(result.margin)} · {fmtMoney(result.profit, currency)} por unidade
    </span>
  );
}
