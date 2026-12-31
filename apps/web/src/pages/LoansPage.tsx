import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { api } from '../api/client';
import type { Loan, LoanPage, Product } from '../api/types';
import { FeatureOff } from '../components/FeatureOffer';
import { SignatureLink } from '../components/stock/Signature';
import { Badge, Card, Chips, ConfirmDialog, Empty, Field, FieldRefused, Notice, PageHeader, Pagination, QueryState, SearchInput, Tile, useToast } from '../components/ui';
import { track } from '../lib/analytics';
import { newId } from '../lib/device';
import { focusFirstError } from '../lib/form-errors';
import { fmtDate, fmtInteger, fmtStock, numberInput, parseNumber } from '../lib/format';
import { inventoryKeys, useDebounced, useInvalidateInventory } from '../lib/inventory';
import { dueLabel } from '../lib/loans';
import { fractionMessage, hasFraction, isWholeUnit } from '../lib/units';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-stock.css';

type Filter = 'open' | 'overdue' | 'closed';
const PAGE_SIZE = 50;

/**
 * Empréstimos: o que está com alguém e ainda não voltou.
 *
 * A lista é uma conta sobre o histórico (saída emprestada menos devoluções),
 * então aqui só se faz uma coisa: dar baixa. Emprestar é uma saída, feita no
 * Estoque como qualquer outra.
 */
export function LoansPage() {
  const { workspaceId, base, tracksLoans, loansEnabled, can } = useCurrentWorkspace();
  const invalidate = useInvalidateInventory(workspaceId);
  const toast = useToast();
  // Na URL, para o Voltar devolver a mesma lista.
  const [params, setParams] = useSearchParams();
  const urlFilter = params.get('mostrar');
  const filter: Filter = urlFilter === 'overdue' || urlFilter === 'closed' ? urlFilter : 'open';
  const page = Math.max(1, Number(params.get('pagina')) || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const update = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  const setPage = (value: number) => update({ pagina: value > 1 ? String(value) : '' });
  const [returning, setReturning] = useState<Loan | null>(null);
  const q = useDebounced(search.trim());
  useEffect(() => {
    if (q !== (params.get('q') ?? '')) update({ q, pagina: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const list = useQuery({
    queryKey: [...inventoryKeys.loans(workspaceId), 'list', filter, q, page],
    queryFn: () => api.get<LoanPage>(`${base}/loans`, { filter, q: q || undefined, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    enabled: tracksLoans,
  });
  const summary = list.data?.summary;

  const viewed = useRef(false);
  useEffect(() => {
    if (!summary || viewed.current) return;
    viewed.current = true;
    track('loans.viewed', { open: summary.open, overdue: summary.overdue });
  }, [summary]);

  const undo = useMutation({
    mutationFn: (id: string) => api.post(`${base}/movements/${id}/cancel`, { note: 'Devolução desfeita logo após o registro' }),
    onSuccess: () => {
      invalidate();
      toast.push('Devolução desfeita.');
    },
    onError: (caught) => toast.error(caught),
  });

  if (!tracksLoans) {
    return (
      <FeatureOff title="Empréstimos" icon="tool">
        Ligue em Opções para marcar saídas que vão voltar, saber com quem está cada item e dar baixa na devolução.
      </FeatureOff>
    );
  }

  const items = list.data?.items ?? [];
  const canReturn = can('movimentacoes.entrada');
  const none = summary !== undefined && summary.total === 0;

  const onReturned = (loan: Loan, quantity: number, result: { movementId: string; product: Product }) => {
    invalidate();
    track('loan.returned', { partial: quantity < loan.pending });
    toast.push(`${loan.loanTo} devolveu ${fmtStock(quantity, loan.unit)} de “${loan.productName}”. Estoque agora: ${fmtStock(result.product.quantity, result.product.unit)}.`, {
      ...(can('movimentacoes.cancelar') ? { action: { label: 'Desfazer', onClick: () => undo.mutate(result.movementId) } } : {}),
    });
  };

  return (
    <div className="page">
      <PageHeader
        title="Empréstimos"
        subtitle="Com quem está cada item e o que falta devolver"
        actions={!none && loansEnabled ? <Link to="/app/estoque" className="btn btn--primary">Emprestar um item</Link> : undefined}
      />

      {!loansEnabled && (
        <Notice tone="info" action={<Link to="/app/plano?origem=emprestimos" className="btn btn--secondary btn--sm">Ver o plano</Link>}>
          Novos empréstimos fazem parte do plano Equipe. As devoluções do que já saiu continuam funcionando.
        </Notice>
      )}

      {none ? (
        <Card>
          <Empty icon="tool" title="Nada emprestado ainda" actions={loansEnabled ? <Link to="/app/estoque" className="btn btn--primary">Ir para o estoque</Link> : undefined}>
            No Estoque, dê saída no item e marque <strong>Vai ser devolvido</strong>. Ele aparece aqui até voltar.
          </Empty>
        </Card>
      ) : (
        <>
          {summary && (
            <div className="grid grid--tiles">
              <Tile label="Falta devolver" value={fmtInteger(summary.open)} foot={summary.open === 0 ? 'tudo de volta' : summary.people === 1 ? 'com 1 pessoa' : `com ${fmtInteger(summary.people)} pessoas`} />
              <Tile label="Atrasados" value={fmtInteger(summary.overdue)} foot={summary.overdue > 0 ? 'passou da data combinada' : 'tudo em dia'} alert={summary.overdue > 0} />
            </div>
          )}

          <div className="toolbar">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Buscar por pessoa ou item"
            />
          </div>
          <Chips<Filter>
            label="Mostrar"
            value={filter}
            onChange={(value) => update({ mostrar: value === 'open' ? '' : value, pagina: '' })}
            items={[
              { key: 'open', label: 'Falta devolver', count: summary?.open },
              { key: 'overdue', label: 'Atrasados', count: summary?.overdue },
              { key: 'closed', label: 'Devolvidos' },
            ]}
          />

          <Card flush>
            {list.isLoading || (list.error && !list.data) ? (
              <QueryState loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()} />
            ) : items.length === 0 && (list.data?.total ?? 0) > 0 ? (
              <>
                <QueryState loading error={null} />
                <Pagination page={page} pageSize={PAGE_SIZE} total={list.data?.total ?? 0} onPage={setPage} />
              </>
            ) : items.length === 0 ? (
              <Empty icon={q ? 'search' : 'check'} title={q ? 'Nada encontrado' : filter === 'closed' ? 'Nenhuma devolução ainda' : filter === 'overdue' ? 'Nada atrasado' : 'Tudo devolvido'}>
                {q ? 'Confira a busca.' : filter === 'closed' ? 'O que voltar por inteiro aparece aqui.' : 'Não há item pendente nesta lista.'}
              </Empty>
            ) : (
              <>
                <div className="table-wrap hide-mobile" style={{ opacity: list.isPlaceholderData ? 0.6 : 1 }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Com quem</th>
                        <th>Item</th>
                        <th className="num">{filter === 'closed' ? 'Quantidade' : 'Falta devolver'}</th>
                        <th>Saiu em</th>
                        <th>{filter === 'closed' ? 'Voltou em' : 'Devolver até'}</th>
                        <th aria-label="Ações" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((loan) => (
                        <tr key={loan.id}>
                          <td>
                            <div className="strong">{loan.loanTo}</div>
                            {loan.signed && <div className="caption"><SignatureLink movement={{ id: loan.id, productName: loan.productName, amount: fmtStock(loan.quantity, loan.unit), person: loan.loanTo, occurredAt: loan.occurredAt }} /></div>}
                          </td>
                          <td style={{ maxWidth: 320 }}>
                            {loan.productId ? <Link to={`/app/historico?produto=${loan.productId}`}>{loan.productName}</Link> : loan.productName}
                            {loan.note && <div className="caption">{loan.note}</div>}
                          </td>
                          <td className="num nowrap">
                            {fmtStock(filter === 'closed' ? loan.quantity : loan.pending, loan.unit)}
                            {loan.returned > 0 && loan.pending > 0 && <div className="caption">de {fmtStock(loan.quantity, loan.unit)}</div>}
                          </td>
                          <td className="nowrap">{fmtDate(loan.occurredAt)}</td>
                          <td className="nowrap">
                            {filter === 'closed' ? fmtDate(loan.lastReturnAt) : <DueCell loan={loan} />}
                          </td>
                          <td>
                            <div className="row-actions">
                              {canReturn && loan.canReturn && (
                                <button type="button" className="btn btn--secondary btn--sm" onClick={() => setReturning(loan)} aria-label={`Registrar devolução de ${loan.productName} por ${loan.loanTo}`}>
                                  Devolver
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="list show-mobile" style={{ opacity: list.isPlaceholderData ? 0.6 : 1 }}>
                  {items.map((loan) => (
                    <div key={loan.id} className="list__item loan-item">
                      <div className="list__main">
                        <div className="list__title">{loan.productName}</div>
                        <div className="list__sub"><strong>{loan.loanTo}</strong> · saiu em {fmtDate(loan.occurredAt)}</div>
                        {loan.note && <div className="list__sub">{loan.note}</div>}
                        {loan.signed && <div className="list__sub"><SignatureLink movement={{ id: loan.id, productName: loan.productName, amount: fmtStock(loan.quantity, loan.unit), person: loan.loanTo, occurredAt: loan.occurredAt }} /></div>}
                        <div className="row row--wrap" style={{ gap: 6, marginTop: 6 }}>
                          <Badge tone={dueLabel(loan).tone}>{filter === 'closed' ? `Voltou em ${fmtDate(loan.lastReturnAt)}` : dueLabel(loan).label}</Badge>
                        </div>
                      </div>
                      <div className="list__meta loan-item__side">
                        <strong className="nowrap">{fmtStock(filter === 'closed' ? loan.quantity : loan.pending, loan.unit)}</strong>
                        {loan.returned > 0 && loan.pending > 0 && <span className="caption nowrap">de {fmtStock(loan.quantity, loan.unit)}</span>}
                        {canReturn && loan.canReturn && (
                          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setReturning(loan)} aria-label={`Registrar devolução de ${loan.productName} por ${loan.loanTo}`}>
                            Devolver
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <Pagination page={page} pageSize={PAGE_SIZE} total={list.data?.total ?? 0} onPage={setPage} />
              </>
            )}
          </Card>
        </>
      )}

      <ReturnDialog loan={returning} base={base} onClose={() => setReturning(null)} onReturned={onReturned} />
    </div>
  );
}

function DueCell({ loan }: { loan: Loan }) {
  const due = dueLabel(loan);
  return (
    <>
      {loan.dueOn && <div>{fmtDate(loan.dueOn)}</div>}
      <Badge tone={due.tone}>{due.label}</Badge>
    </>
  );
}

/** Devolução: já vem com tudo o que falta; mudar o número devolve em parte. */
function ReturnDialog({
  loan,
  base,
  onClose,
  onReturned,
}: {
  loan: Loan | null;
  base: string;
  onClose: () => void;
  onReturned: (loan: Loan, quantity: number, result: { movementId: string; product: Product }) => void;
}) {
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [id, setId] = useState(newId);
  const [quantityError, setQuantityError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!loan) return;
    setQuantityError(undefined);
    setQuantity(numberInput(loan.pending));
    setNote('');
    setId(newId());
  }, [loan]);

  const confirm = async () => {
    if (!loan) return;
    const amount = parseNumber(quantity);
    const refuse = (message: string): never => {
      setQuantityError(message);
      focusFirstError();
      throw new FieldRefused();
    };
    if (amount === null || Number.isNaN(amount) || amount <= 0) return refuse('Informe uma quantidade maior que zero.');
    if (isWholeUnit(loan.unit) && hasFraction(amount)) return refuse(fractionMessage(loan.unit));
    if (amount > loan.pending) return refuse(`Só falta devolver ${fmtStock(loan.pending, loan.unit)}.`);
    setQuantityError(undefined);
    const result = await api.post<{ movementId: string; product: Product }>(`${base}/loans/${loan.id}/return`, {
      id,
      quantity: amount,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    onReturned(loan, amount, result);
  };

  return (
    <ConfirmDialog
      open={loan !== null}
      onClose={onClose}
      title="Registrar devolução"
      description={loan ? <><strong>{loan.productName}</strong> · com {loan.loanTo} · falta {fmtStock(loan.pending, loan.unit)}</> : undefined}
      confirmLabel="Registrar devolução"
      onConfirm={confirm}
    >
      <Field label="Quantidade devolvida" error={quantityError} hint="Voltou só uma parte? Mude o número: o resto continua na lista.">
        <input className="input num" value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="decimal" style={{ fontSize: 20, fontWeight: 700 }} />
      </Field>
      <Field label="Observação" optional>
        <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="Ex.: voltou sem a maleta" />
      </Field>
    </ConfirmDialog>
  );
}
