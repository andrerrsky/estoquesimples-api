import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { FinancePanel } from '../components/FinancePanel';
import { Badge, Card, Chips, type Column, DataTable, Empty, errorMessage, InfoTip, NoResults, Notice, PageHeader, Pagination, ProviderBadge, QueryError, StatTile, Tabs, Time, useToast } from '../components/ui';
import { useDebouncedSearch, useListParams, useSort } from '../lib/hooks';
import { fmtCents, fmtNumber } from '../lib/format';
import { ASAAS_EVENT, PLAN_LABEL, SUBSCRIPTION_PROVIDER, SUBSCRIPTION_STATE } from '../lib/labels';

interface SubscriptionRow {
  id: string;
  workspaceId: string;
  workspaceName: string;
  ownerEmail: string;
  purchaserEmail: string | null;
  planKey: string;
  /** `google_play` (app Android) ou `asaas` (web). */
  provider: string;
  state: string;
  autoRenewing: boolean;
  acknowledged: boolean;
  billingCycle: string | null;
  priceCents: number | null;
  startedAt: string | null;
  currentPeriodEnd: string | null;
  lastVerifiedAt: string;
  latestNotificationLabel: string | null;
  createdAt: string;
}

interface ProviderStats {
  provider: string;
  total: number;
  entitled: number;
  problem: number;
  eventsPending: number;
  /** Receita recorrente mensal em centavos; só existe para a web (Asaas). */
  mrrCents: number | null;
}

interface Stats {
  byState: Array<{ state: string; count: number }>;
  byProvider: ProviderStats[];
  expiring7d: number;
  unverified48h: number;
  eventsPending: number;
  playConfigured: boolean;
  asaasConfigured: boolean;
  asaasEnvironment: 'sandbox' | 'production';
}

interface BillingEvent {
  id: string;
  provider: string;
  /** Nome do evento do Asaas (PAYMENT_RECEIVED…); nulo no Google. */
  eventType: string | null;
  attempts: number;
  /** O reprocessamento tem o que consultar (comprovante no Google, assinatura no Asaas). */
  retryable: boolean;
  notificationId: string;
  notificationType: number | null;
  notificationLabel: string | null;
  subscriptionId: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  receivedAt: string;
  processedAt: string | null;
  processError: string | null;
}

/** Unidade ao lado do número grande do cartão ("12 app · 3 web"). */
const UNIT_STYLE = { fontSize: 'var(--fs-supporting)', fontWeight: 500 } as const;

export function SubscriptionsPage() {
  const { values, set, page, pageSize } = useListParams();
  const sort = useSort('createdAt');
  const [search, setSearch] = useDebouncedSearch(values['q'] ?? '', (text) => set({ q: text }));
  const tab = (values['tab'] as 'subscriptions' | 'events') ?? 'subscriptions';

  const stats = useQuery({ queryKey: ['billing', 'stats'], queryFn: () => api.get<Stats>('/billing/stats') });
  const query = useQuery({
    queryKey: ['billing', 'subscriptions', values, page, pageSize, sort.key, sort.order],
    queryFn: () => api.get<Paginated<SubscriptionRow>>('/billing/subscriptions', { q: values['q'], state: values['state'], planKey: values['planKey'], provider: values['provider'], sort: sort.key, order: sort.order, page, pageSize }),
    placeholderData: (previous) => previous,
    enabled: tab === 'subscriptions',
  });

  const entitled = stats.data?.byState.filter((row) => ['ativa', 'carencia', 'cancelada_mas_ativa'].includes(row.state)).reduce((sum, row) => sum + row.count, 0) ?? 0;
  const count = (state: string) => stats.data?.byState.find((row) => row.state === state)?.count ?? 0;
  const provider = (key: string) => stats.data?.byProvider.find((row) => row.provider === key);
  const play = provider('google_play');
  const web = provider('asaas');

  const columns: Array<Column<SubscriptionRow>> = [
    {
      key: 'workspace',
      header: 'Empresa',
      render: (row) => (
        <div>
          <div className="cell-main">{row.workspaceName}</div>
          <div className="cell-sub">{row.purchaserEmail ?? row.ownerEmail}</div>
        </div>
      ),
    },
    { key: 'provider', header: 'Origem', render: (row) => <ProviderBadge provider={row.provider} /> },
    { key: 'state', header: 'Estado', render: (row) => <Badge tone={SUBSCRIPTION_STATE[row.state]?.tone}>{SUBSCRIPTION_STATE[row.state]?.label ?? row.state}</Badge> },
    {
      key: 'plan',
      header: 'Plano',
      render: (row) => (
        <>
          {PLAN_LABEL[row.planKey] ?? row.planKey}
          {row.provider === 'asaas' && row.priceCents !== null && <span className="caption"> · {fmtCents(row.priceCents)}/{row.billingCycle === 'YEARLY' ? 'ano' : row.billingCycle === 'SEMIANNUALLY' ? '6 meses' : 'mês'}</span>}
          {!row.autoRenewing && ['ativa', 'carencia'].includes(row.state) && <span className="caption"> · renovação desligada</span>}
        </>
      ),
    },
    { key: 'end', header: 'Fim do período', sortKey: 'currentPeriodEnd', render: (row) => <Time value={row.currentPeriodEnd} /> },
    { key: 'verified', header: 'Verificada', sortKey: 'lastVerifiedAt', render: (row) => <Time value={row.lastVerifiedAt} /> },
    { key: 'notif', header: 'Última notificação', render: (row) => <span className="muted">{row.latestNotificationLabel ?? '—'}</span> },
    { key: 'created', header: 'Vinculada', sortKey: 'createdAt', render: (row) => <Time value={row.createdAt} /> },
  ];

  return (
    <div className="page">
      <PageHeader title="Assinaturas" subtitle="Assinaturas das empresas: compras do Google Play (app Android) e contratações pela web (Asaas)" actions={<Link to="/planos" className="btn btn--ghost">Planos e preços</Link>} />

      {stats.data && !stats.data.playConfigured && (
        <Notice tone="warning" title="Google Play não configurado neste ambiente">
          Sem a conta de serviço, a API não valida compras nem reconcilia assinaturas do app. Reconsultas dessas assinaturas pelo painel também ficam indisponíveis.
        </Notice>
      )}
      {stats.data && !stats.data.asaasConfigured && (
        <Notice tone="warning" title="Asaas não configurado neste ambiente">
          Sem a chave do Asaas a web não vende, e as assinaturas da web não são reconciliadas nem reconsultadas pelo painel.
        </Notice>
      )}
      {stats.data?.asaasConfigured && stats.data.asaasEnvironment === 'sandbox' && (
        <Notice tone="info">Asaas em modo sandbox: as cobranças da web neste ambiente são de teste.</Notice>
      )}

      <QueryError query={stats} title="Não foi possível carregar os números" />
      {(stats.data || !stats.error) && <div className="grid grid--tiles">
        <StatTile
          label="Com acesso"
          value={fmtNumber(entitled)}
          foot={`${fmtNumber(count('ativa'))} ativas · ${fmtNumber(count('carencia'))} carência · ${fmtNumber(count('cancelada_mas_ativa'))} canceladas`}
          hint={<><p>Empresas que <strong>hoje têm o plano Equipe liberado</strong>: ativas, em carência (pagamento atrasado, ainda com acesso) ou canceladas que ainda estão dentro do período já pago.</p><p>Canceladas = desligaram a renovação e perdem o acesso no fim do período.</p></>}
        />
        <StatTile
          label="Por origem"
          value={<>{fmtNumber(play?.entitled)} <span className="muted" style={UNIT_STYLE}>app</span> · {fmtNumber(web?.entitled)} <span className="muted" style={UNIT_STYLE}>web</span></>}
          foot={web?.mrrCents != null ? `web: ${fmtCents(web.mrrCents)}/mês bruto · o app é visto em Financeiro` : 'com acesso, por origem'}
          hint={<><p>Google Play (app Android) × Asaas (web).</p><p>O valor da web é o <strong>bruto</strong> mensal das assinaturas ativas ou em carência (semestral ÷ 6, anual ÷ 12), antes das taxas. O Google não informa preço por assinatura aqui; o app entra no painel Financeiro, que já desconta as taxas.</p></>}
        />
        <StatTile label="Vencendo em 7 dias" value={fmtNumber(stats.data?.expiring7d)} foot="renovam ou expiram" hint={<p>Assinaturas cujo período termina nos próximos 7 dias. Se a renovação estiver ligada, devem renovar; se não, o acesso acaba.</p>} />
        <StatTile label="Suspensas / pendentes" value={fmtNumber(count('suspensa') + count('pendente'))} foot="pagamento com problema" hint={<p><strong>Suspensa</strong>: o Google ou o Asaas não conseguiu cobrar e o acesso foi pausado. <strong>Pendente</strong>: a compra foi iniciada e o pagamento ainda não foi confirmado.</p>} tone={count('suspensa') > 0 ? 'alert' : undefined} />
        <StatTile label="Sem verificação (48h)" value={fmtNumber(stats.data?.unverified48h)} foot="podem estar desatualizadas" hint={<p>Assinaturas que o sistema não reconsultou no Google ou no Asaas nas últimas 48 horas. O estado delas pode estar atrasado; a reconciliação automática costuma corrigir.</p>} tone={(stats.data?.unverified48h ?? 0) > 0 ? 'alert' : undefined} />
        <StatTile label="Notificações pendentes" value={fmtNumber(stats.data?.eventsPending)} foot={`${fmtNumber(play?.eventsPending ?? 0)} do Google · ${fmtNumber(web?.eventsPending ?? 0)} do Asaas, ainda não processadas`} hint={<p>Avisos que o Google e o Asaas mandaram e o sistema ainda não tratou. Cada aviso só dispara uma consulta ao provedor. Veja na aba &quot;Notificações dos provedores&quot; e use Reprocessar se algum ficar preso.</p>} tone={(stats.data?.eventsPending ?? 0) > 0 ? 'alert' : undefined} />
      </div>}

      <FinancePanel />

      <Tabs value={tab} onChange={(next) => set({ tab: next })} items={[{ key: 'subscriptions', label: 'Assinaturas' }, { key: 'events', label: 'Notificações dos provedores', count: stats.data?.eventsPending }]} />

      {tab === 'subscriptions' ? (
        <Card flush>
          <div className="filters" style={{ padding: '14px 18px' }}>
            <input className="input input--sm input--search" type="search" aria-label="Buscar assinatura" placeholder="Empresa, e-mail ou ID" value={search} onChange={(event) => setSearch(event.target.value)} />
            <select className="select select--sm" value={values['state'] ?? ''} onChange={(event) => set({ state: event.target.value })} aria-label="Estado">
              <option value="">Todos os estados</option>
              {Object.entries(SUBSCRIPTION_STATE).filter(([key]) => key !== 'sem_assinatura').map(([key, info]) => (
                <option key={key} value={key}>{info.label}</option>
              ))}
            </select>
            <select className="select select--sm" value={values['provider'] ?? ''} onChange={(event) => set({ provider: event.target.value })} aria-label="Origem">
              <option value="">Todas as origens</option>
              {Object.entries(SUBSCRIPTION_PROVIDER).map(([key, info]) => (
                <option key={key} value={key}>{info.label}</option>
              ))}
            </select>
          </div>
          <DataTable rows={query.data?.items ?? []} columns={columns} rowKey={(row) => row.id} rowHref={(row) => `/assinaturas/${row.id}`} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} sort={{ key: sort.key, order: sort.order }} onSort={sort.toggle} empty={values['q'] || values['state'] || values['provider'] || values['planKey'] ? <NoResults onClear={() => set({ q: null, state: null, provider: null, planKey: null })} /> : <Empty icon="card" title="Nenhuma assinatura ainda" />} />
          {query.data && <Pagination page={query.data.page} pageSize={query.data.pageSize} total={query.data.total} onPage={(next) => set({ page: next }, { resetPage: false })} onPageSize={(size) => set({ pageSize: size })} />}
        </Card>
      ) : (
        <BillingEvents />
      )}
    </div>
  );
}

function BillingEvents() {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { values, set, page } = useListParams();
  const filter = (['errors', 'all'] as const).find((key) => key === values['avisos']) ?? 'pending';
  const provider = values['avisosDe'] ?? '';
  const query = useQuery({
    queryKey: ['billing', 'events', page, filter, provider],
    queryFn: () => api.get<Paginated<BillingEvent>>('/billing/events', { page, pageSize: 50, onlyPending: filter === 'pending', onlyErrors: filter === 'errors', provider: provider || undefined }),
    placeholderData: (previous) => previous,
  });

  const retry = useMutation({
    mutationFn: (id: string) => api.post<{ outcome: string; error: string | null }>(`/billing/events/${id}/retry`),
    onSuccess: (result) => {
      toast.push(result.outcome === 'processed' ? 'Notificação processada.' : `Continua pendente: ${result.error}`, result.outcome === 'processed' ? 'success' : 'error');
      void queryClient.invalidateQueries({ queryKey: ['billing', 'events'] });
      void queryClient.invalidateQueries({ queryKey: ['billing', 'stats'] });
    },
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  return (
    <Card flush>
      <div className="filters" style={{ padding: '14px 18px' }}>
        <Chips
          label="Situação da notificação"
          value={filter}
          onChange={(next) => set({ avisos: next === 'pending' ? null : next })}
          items={[
            { key: 'pending', label: 'Pendentes' },
            { key: 'errors', label: 'Com erro' },
            { key: 'all', label: 'Todas' },
          ]}
        />
        <select className="select select--sm" value={provider} onChange={(event) => set({ avisosDe: event.target.value })} aria-label="Provedor">
          <option value="">Todos os provedores</option>
          {Object.entries(SUBSCRIPTION_PROVIDER).map(([key, info]) => (
            <option key={key} value={key}>{info.label}</option>
          ))}
        </select>
        <div className="filters__spacer" />
        <span className="caption">A notificação nunca é fonte de verdade: ela só dispara uma consulta ao provedor (Google ou Asaas).</span>
      </div>
      {query.data && query.error && <div className="table-alert"><QueryError query={query} /></div>}
      <div className="table-wrap">
        <table className="table table--compact">
          <thead>
            <tr><th>Recebida</th><th>Provedor</th><th>Tipo</th><th>Empresa</th><th>Processada</th><th>Erro</th><th></th></tr>
          </thead>
          <tbody>
            {query.isLoading ? (
              <tr><td colSpan={7}><div className="skeleton" /></td></tr>
            ) : !query.data ? (
              <tr><td colSpan={7}><QueryError query={query} title="Não foi possível carregar as notificações" /></td></tr>
            ) : (query.data?.items.length ?? 0) === 0 ? (
              <tr><td colSpan={7}><Empty icon="check" title="Nenhuma notificação nesta lista" /></td></tr>
            ) : (
              query.data?.items.map((event) => (
                <tr key={event.id}>
                  <td className="nowrap"><Time value={event.receivedAt} relative={false} /></td>
                  <td><ProviderBadge provider={event.provider} short /></td>
                  <td>
                    {event.provider === 'asaas' ? (
                      <>{ASAAS_EVENT[event.eventType ?? ''] ?? event.eventType ?? '—'}<div className="cell-sub"><code>{event.eventType}</code></div></>
                    ) : (
                      <code>{event.notificationLabel ?? event.notificationType ?? '—'}</code>
                    )}
                  </td>
                  <td>
                    {event.workspaceName ? (
                      <Link to={event.subscriptionId ? `/assinaturas/${event.subscriptionId}` : `/empresas/${event.workspaceId}`}>{event.workspaceName}</Link>
                    ) : (
                      <span className="muted">{event.provider === 'asaas' ? 'assinatura ainda não registrada' : 'comprovante não vinculado'}</span>
                    )}
                  </td>
                  <td>{event.processedAt ? <Time value={event.processedAt} /> : <Badge tone="warning">pendente{event.attempts > 0 ? ` · ${event.attempts} tentativa(s)` : ''}</Badge>}</td>
                  <td className="muted small" style={{ maxWidth: 320 }}>{event.processError ?? '—'}</td>
                  <td>
                    {can('support') && event.retryable && <button type="button" className="btn btn--ghost btn--sm" onClick={() => retry.mutate(event.id)} disabled={retry.isPending}>{retry.isPending && retry.variables === event.id ? 'Reprocessando…' : 'Reprocessar'}</button>}
                    {!event.processedAt && !event.retryable && <span className="caption" title="Notificação do Google sem comprovante: não há o que consultar.">sem o que reprocessar</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {query.data && <Pagination page={query.data.page} pageSize={query.data.pageSize} total={query.data.total} onPage={(next) => set({ page: next })} />}
    </Card>
  );
}
