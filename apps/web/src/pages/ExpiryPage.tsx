import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import { api } from '../api/client';
import type { BatchPage } from '../api/types';
import { Badge, Card, Chips, Empty, Notice, PageHeader, Pagination, QueryState, Tile } from '../components/ui';
import { fmtDate, fmtStock } from '../lib/format';
import { inventoryKeys } from '../lib/inventory';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

const JANELAS = { '7': 7, '30': 30, '90': 90 } as const;
type Janela = keyof typeof JANELAS;

/** Quanto falta, em palavras de prateleira. */
function prazo(days: number | null): { label: string; tone: 'error' | 'warning' | 'neutral' } {
  if (days === null) return { label: 'Sem validade', tone: 'neutral' };
  if (days < 0) return { label: days === -1 ? 'Venceu ontem' : `Venceu há ${Math.abs(days)} dias`, tone: 'error' };
  if (days === 0) return { label: 'Vence hoje', tone: 'error' };
  if (days === 1) return { label: 'Vence amanhã', tone: 'warning' };
  return { label: `Faltam ${days} dias`, tone: days <= 30 ? 'warning' : 'neutral' };
}

/**
 * Validades: os lotes em estoque, o que vence primeiro na frente.
 *
 * Nada aqui é editável — lote não é cadastro, é o que as entradas contaram.
 * Para corrigir, a pessoa estorna a entrada e lança de novo, que é a mesma
 * regra do resto do estoque: movimentação é fato, não campo.
 */
export function ExpiryPage() {
  const { workspaceId, base, tracksBatches } = useCurrentWorkspace();
  // Na URL, para o Voltar devolver a mesma lista.
  const [params, setParams] = useSearchParams();
  const prazoUrl = params.get('prazo');
  const janela: Janela = prazoUrl === '7' || prazoUrl === '90' ? prazoUrl : '30';
  const somenteProximos = params.get('mostrar') !== 'todos';
  const page = Math.max(1, Number(params.get('pagina')) || 1);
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

  const list = useQuery({
    queryKey: [...inventoryKeys.batches(workspaceId), janela, somenteProximos, page],
    queryFn: () =>
      api.get<BatchPage>(
        `${base}/batches?window=${JANELAS[janela]}&filter=${somenteProximos ? 'expiring' : 'all'}&page=${page}&pageSize=50`,
      ),
    placeholderData: (previous) => previous,
  });

  if (!tracksBatches) {
    return (
      <div className="page">
        <PageHeader title="Validades" />
        <Empty
          icon="box"
          title="Controle de lote e validade desligado"
          actions={<Link to="/app/opcoes" className="btn btn--primary">Ir para Opções</Link>}
        >
          Ligue em Opções para registrar lote, fabricação e validade nas entradas e acompanhar aqui o que vence primeiro.
        </Empty>
      </div>
    );
  }

  const items = list.data?.items ?? [];
  const resumo = list.data?.summary;

  return (
    <div className="page">
      <PageHeader title="Validades" subtitle="Lotes em estoque, o que vence primeiro na frente" />

      {/* Enquanto carrega, os quadros já ocupam o lugar: a lista não desce quando os números chegam. */}
      {(resumo || list.isLoading) && (
        <div className="grid grid--tiles" aria-busy={!resumo || undefined}>
          <Tile label="Vencidos" value={resumo ? String(resumo.expired) : '…'} foot={resumo && resumo.expiredQuantity > 0 ? `${fmtStock(resumo.expiredQuantity, null)} em estoque` : undefined} alert={(resumo?.expired ?? 0) > 0} />
          <Tile label={`Vencem em ${JANELAS[janela]} dias`} value={resumo ? String(resumo.expiringSoon) : '…'} alert={(resumo?.expiringSoon ?? 0) > 0} />
          <Tile label="Lotes acompanhados" value={resumo ? String(resumo.tracked) : '…'} foot={resumo ? `${fmtStock(resumo.trackedQuantity, null)} em estoque` : '\u00a0'} />
        </div>
      )}

      {resumo && resumo.withoutBatch > 0 && (
        <Notice tone="info">
          {fmtStock(resumo.withoutBatch, null)} em estoque entraram sem lote informado e não aparecem na lista. As próximas
          entradas com lote passam a ser acompanhadas.
        </Notice>
      )}

      <div className="row row--wrap">
        <Chips
          label="Prazo"
          value={janela}
          onChange={(value) => update({ prazo: value === '30' ? '' : value, pagina: '' })}
          items={[
            { key: '7', label: '7 dias' },
            { key: '30', label: '30 dias' },
            { key: '90', label: '90 dias' },
          ]}
        />
        <Chips
          label="Mostrar"
          value={somenteProximos ? 'proximos' : 'todos'}
          onChange={(value) => update({ mostrar: value === 'todos' ? 'todos' : '', pagina: '' })}
          items={[
            { key: 'proximos', label: 'Só o que vence' },
            { key: 'todos', label: 'Todos os lotes' },
          ]}
        />
      </div>

      <Card flush>
        {list.isLoading || (list.error && !list.data) ? (
          <QueryState loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 && (list.data?.total ?? 0) > 0 ? (
          <>
            <QueryState loading error={null} />
            <Pagination page={page} pageSize={50} total={list.data?.total ?? 0} onPage={setPage} />
          </>
        ) : items.length === 0 ? (
          <Empty icon="box" title={somenteProximos ? 'Nada vencendo nesse prazo' : 'Nenhum lote em estoque'}>
            {somenteProximos
              ? 'Aumente o prazo ou veja todos os lotes.'
              : 'Registre o lote e a validade nas entradas de estoque para acompanhar aqui.'}
          </Empty>
        ) : (
          <>
            <div className="table-wrap" style={{ opacity: list.isPlaceholderData ? 0.6 : 1 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Validade</th>
                    <th>Produto</th>
                    <th>Lote</th>
                    <th>Fabricação</th>
                    <th className="num">Em estoque</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((batch) => {
                    const quanto = prazo(batch.daysToExpire);
                    return (
                      <tr key={`${batch.productId}-${batch.batchCode ?? ''}-${batch.expiresOn ?? ''}`}>
                        <td className="nowrap">
                          <div>{fmtDate(batch.expiresOn)}</div>
                          <Badge tone={quanto.tone}>{quanto.label}</Badge>
                        </td>
                        <td>
                          <Link to={`/app/historico?produto=${batch.productId}`}>{batch.productName ?? '—'}</Link>
                        </td>
                        <td>{batch.batchCode ?? '—'}</td>
                        <td className="nowrap">{fmtDate(batch.manufacturedOn)}</td>
                        <td className="num nowrap">{fmtStock(batch.quantity, batch.unit)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={list.data?.pageSize ?? 50} total={list.data?.total ?? 0} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
