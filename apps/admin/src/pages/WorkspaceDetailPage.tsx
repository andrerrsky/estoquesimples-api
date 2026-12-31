import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useDebouncedSearch, useListParams, useSendId } from '../lib/hooks';
import { NotesPanel } from '../components/Notes';
import { TimelinePanel } from '../components/Timeline';
import { ActionMenu, Badge, Card, Chips, ConfirmDialog, CopyId, Empty, errorMessage, Field, fieldError, isNotFound, Json, KeyValue, LoadError, Modal, NoResults, Notice, NumberInput, PageHeader, Pagination, PlatformBadge, ProviderBadge, QueryError, Skeleton, StatTile, Tabs, Time, useToast } from '../components/ui';
import { fmtCents, fmtCurrency, fmtDay, fmtDecimal, fmtNumber } from '../lib/format';
import { BILLING_CYCLE, BILLING_TYPE, CONFLICT_STATUS, MEMBER_STATUS, MOVEMENT_TYPE, PLAN_LABEL, ROLE_LABEL, ROLE_OPTIONS, SUBSCRIPTION_STATE, subscriptionHint, USER_STATUS } from '../lib/labels';

interface WorkspaceDetail {
  id: string;
  name: string;
  settings: Record<string, unknown>;
  changeSeq: number;
  tombstoneHorizonSeq: number;
  seededAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  owner: { id: string; email: string; name: string; status: string } | null;
  members: Array<{ id: string; userId: string; email: string; name: string; userStatus: string; role: string; status: string; joinedAt: string; removedAt: string | null }>;
  pendingInvites: Array<{ id: string; email: string; roleKey: string; expiresAt: string; createdAt: string; expired: boolean }>;
  subscriptions: Array<{
    id: string; planKey: string;
    /** `google_play` (app Android) ou `asaas` (web). */
    provider: string;
    billingCycle: string | null; billingType: string | null; priceCents: number | null; nextDueDate: string | null;
    state: string; autoRenewing: boolean; acknowledged: boolean; startedAt: string | null; currentPeriodEnd: string | null; graceUntil: string | null; canceledAt: string | null; lastVerifiedAt: string; purchaserUserId: string | null; purchaserEmail: string | null; productId: string | null; basePlanId: string | null; createdAt: string;
  }>;
  counts: { products: number; productsDeleted: number; movements: number; movements30d: number; conflictsPending: number; conflictsTotal: number; syncOps7d: number; lowStock: number };
  syncDevices: Array<{ deviceId: string; userId: string | null; userEmail: string | null; model: string | null; platform: string | null; appVersionName: string | null; cursor: number; lag: number; lastPushAt: string | null; lastPullAt: string | null; updatedAt: string }>;
  /** Identidade visual configurada pela empresa (o painel só pode bloquear). */
  branding: { slug: string | null; primaryColor: string | null; accentColor: string | null; textColor: string | null; font: string; logo: { url: string } | null; blocked: boolean; blockedReason: string | null; eligible: boolean; active: boolean; version: number; updatedAt: string | null } | null;
  initialUploads: Array<{ id: string; status: string; declaredProducts: number; declaredMovements: number; receivedProducts: number; receivedMovements: number; createdAt: string; completedAt: string | null }>;
}

const TABS = ['resumo', 'membros', 'assinatura', 'estoque', 'sync', 'historico', 'notas'] as const;
type Tab = (typeof TABS)[number];
type Dialog =
  | null
  | 'rename'
  | 'delete'
  | 'restore'
  | 'transfer'
  | 'brand-block'
  | 'brand-unblock'
  | 'courtesy'
  | { kind: 'revoke-courtesy'; id: string; days: number }
  | { kind: 'role'; userId: string; current: string }
  | { kind: 'status'; userId: string; status: 'active' | 'suspended' }
  | { kind: 'remove'; userId: string }
  | { kind: 'invite'; inviteId: string };

export function WorkspaceDetailPage() {
  const { workspaceId = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  // A aba vai na URL: voltar de um link da ficha cai onde se estava.
  const { values, set } = useListParams();
  const tab = TABS.find((key) => key === values['aba']) ?? 'resumo';
  const setTab = (next: Tab) => set({ aba: next === 'resumo' ? null : next });
  const [dialog, setDialog] = useState<Dialog>(null);

  const queryKey = ['workspace', workspaceId];
  const query = useQuery({ queryKey, queryFn: () => api.get<WorkspaceDetail>(`/workspaces/${workspaceId}`) });
  const ws = query.data;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };

  const post = (path: string, extra: Record<string, unknown> = {}) => async (reason: string) => {
    const result = await api.post<{ message: string }>(`/workspaces/${workspaceId}/${path}`, { reason, ...extra });
    toast.push(result.message, 'success');
    refresh();
  };
  const put = (path: string, extra: Record<string, unknown> = {}) => async (reason: string) => {
    const result = await api.put<{ message: string }>(`/workspaces/${workspaceId}/${path}`, { reason, ...extra });
    toast.push(result.message, 'success');
    refresh();
  };

  if (query.isLoading) return <div className="page"><Skeleton lines={8} /></div>;
  if (!ws) {
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Empresas', to: '/empresas' }]} title="Empresa" />
        {isNotFound(query.error) ? <Notice tone="error">Empresa não encontrada.</Notice> : <QueryError query={query} title="Não foi possível carregar a empresa" />}
      </div>
    );
  }

  const live = ws.subscriptions.find((sub) => ['pendente', 'ativa', 'carencia', 'suspensa', 'cancelada_mas_ativa'].includes(sub.state));
  const activeMembers = ws.members.filter((member) => member.status !== 'removed');
  const staleDevices = ws.syncDevices.filter((device) => device.lag > 0);

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Empresas', to: '/empresas' }, { label: ws.name }]}
        title={
          <span className="row">
            {ws.name}
            {ws.deletedAt && <Badge tone="error">excluída</Badge>}
            {live ? <Badge tone={SUBSCRIPTION_STATE[live.state]?.tone}>{SUBSCRIPTION_STATE[live.state]?.label}</Badge> : <Badge>sem assinatura</Badge>}
            {live && <ProviderBadge provider={live.provider} />}
          </span>
        }
        subtitle={
          <span className="row">
            dono: {ws.owner ? <Link to={`/usuarios/${ws.owner.id}`}>{ws.owner.email}</Link> : '—'} · <CopyId id={ws.id} />
          </span>
        }
        actions={
          can('support') && (
            <ActionMenu
              items={[
                { label: 'Renomear empresa', icon: 'edit', onClick: () => setDialog('rename') },
                { label: 'Transferir propriedade', icon: 'users', disabled: activeMembers.length < 2, onClick: () => setDialog('transfer') },
                { label: 'Dar dias de cortesia', icon: 'card', disabled: Boolean(ws.deletedAt), onClick: () => setDialog('courtesy') },
                ...(ws.branding ? [ws.branding.blocked ? { label: 'Liberar identidade visual', icon: 'refresh', onClick: () => setDialog('brand-unblock') } : { label: 'Bloquear identidade visual', icon: 'trash', danger: true, onClick: () => setDialog('brand-block') }] : []),
                'sep',
                ws.deletedAt
                  ? { label: 'Restaurar empresa', icon: 'refresh', onClick: () => setDialog('restore') }
                  : { label: 'Excluir empresa', icon: 'trash', danger: true, onClick: () => setDialog('delete') },
              ]}
            />
          )
        }
      />

      <QueryError query={query} />
      {ws.deletedAt && (
        <Notice tone="error" title="Empresa excluída">
          Excluída em <Time value={ws.deletedAt} relative={false} />. Os membros não têm mais acesso; os dados continuam no banco e podem ser restaurados.
        </Notice>
      )}
      {ws.counts.conflictsPending > 0 && (
        <Notice tone="warning" title={`${fmtNumber(ws.counts.conflictsPending)} conflito(s) de sincronização aguardando decisão`}>
          Enquanto não forem resolvidos no aplicativo, os aparelhos seguem com dados divergentes. <button type="button" className="btn btn--link" onClick={() => setTab('sync')}>Ver conflitos</button>
        </Notice>
      )}
      {staleDevices.length > 0 && (
        <Notice tone="info" title={`${staleDevices.length} aparelho(s) atrás do servidor`}>
          Aparelhos que ainda não baixaram as últimas alterações. Normal se estão offline; suspeito se o cliente diz que está com internet.
        </Notice>
      )}

      <div className="grid grid--tiles">
        <StatTile label="Membros ativos" value={fmtNumber(activeMembers.filter((m) => m.status === 'active').length)} foot={`${fmtNumber(ws.pendingInvites.length)} convite(s) pendente(s)`} />
        <StatTile label="Produtos" value={fmtNumber(ws.counts.products)} foot={`${fmtNumber(ws.counts.lowStock)} com estoque baixo`} tone={ws.counts.lowStock > 0 && ws.counts.lowStock / Math.max(1, ws.counts.products) > 0.5 ? 'alert' : undefined} />
        <StatTile label="Movimentações" value={fmtNumber(ws.counts.movements)} foot={`${fmtNumber(ws.counts.movements30d)} nos últimos 30 dias`} />
        <StatTile label="Sincronização" value={ws.seededAt ? fmtNumber(ws.counts.syncOps7d) : '—'} foot={ws.seededAt ? 'operações em 7 dias' : 'carga inicial não feita'} />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'resumo', label: 'Resumo' },
          { key: 'membros', label: 'Membros', count: activeMembers.length },
          { key: 'assinatura', label: 'Assinatura', count: ws.subscriptions.length },
          { key: 'estoque', label: 'Estoque' },
          { key: 'sync', label: 'Sincronização', count: ws.counts.conflictsPending || undefined },
          { key: 'historico', label: 'Histórico' },
          { key: 'notas', label: 'Notas' },
        ]}
      />

      {tab === 'resumo' && (
        <div className="grid grid--2">
          <Card title="Empresa">
            <KeyValue
              items={[
                { label: 'Nome', value: ws.name },
                { label: 'Proprietário', value: ws.owner ? <><Link to={`/usuarios/${ws.owner.id}`}>{ws.owner.name}</Link> <span className="muted">({ws.owner.email})</span> {ws.owner.status !== 'active' && <Badge tone={USER_STATUS[ws.owner.status]?.tone}>{USER_STATUS[ws.owner.status]?.label}</Badge>}</> : '—' },
                { label: 'Criada em', value: <Time value={ws.createdAt} relative={false} /> },
                { label: 'Carga inicial', value: ws.seededAt ? <Time value={ws.seededAt} relative={false} /> : <span className="muted">ainda não enviou o estoque para a nuvem</span> },
                { label: 'Sequência de alterações', value: <span title="Contador monotônico usado como cursor de sincronização.">{fmtNumber(ws.changeSeq)}</span> },
                { label: 'Identificador', value: <CopyId id={ws.id} /> },
              ]}
            />
            {Object.keys(ws.settings).length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div className="caption" style={{ marginBottom: 4 }}>Configurações</div>
                <Json value={ws.settings} />
              </div>
            )}
          </Card>
          {ws.branding && (
            <Card title="Identidade visual" subtitle="Configurada pela própria empresa; só vale enquanto o plano incluir o recurso">
              <KeyValue
                items={[
                  { label: 'Situação', value: ws.branding.blocked ? <Badge tone="error">bloqueada pelo suporte</Badge> : ws.branding.active ? <Badge tone="success">aplicada</Badge> : ws.branding.eligible ? <Badge>sem personalização</Badge> : <Badge tone="warning">guardada, sem plano</Badge> },
                  { label: 'Endereço de entrada', value: ws.branding.slug ? <code>/{ws.branding.slug}/entrar</code> : '—' },
                  { label: 'Cores', value: [ws.branding.primaryColor, ws.branding.accentColor, ws.branding.textColor].filter(Boolean).map((color) => <span key={color} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 8 }}><span aria-hidden style={{ width: 12, height: 12, borderRadius: 3, background: color ?? undefined, border: '1px solid var(--border)' }} />{color}</span>) },
                  { label: 'Fonte', value: ws.branding.font === 'serif' ? 'com serifa' : 'padrão' },
                  { label: 'Logotipo', value: ws.branding.logo ? 'enviado' : '—' },
                  ...(ws.branding.blockedReason ? [{ label: 'Motivo do bloqueio', value: ws.branding.blockedReason }] : []),
                ]}
              />
            </Card>
          )}
          <Card title="Assinatura atual">
            {live ? (
              <KeyValue
                items={[
                  { label: 'Estado', value: <><Badge tone={SUBSCRIPTION_STATE[live.state]?.tone}>{SUBSCRIPTION_STATE[live.state]?.label}</Badge> <span className="caption">{subscriptionHint(live.state, live.provider)}</span></> },
                  { label: 'Origem', value: <ProviderBadge provider={live.provider} /> },
                  { label: 'Plano', value: PLAN_LABEL[live.planKey] ?? live.planKey },
                  ...(live.provider === 'asaas'
                    ? [
                        { label: 'Cobrança', value: `${live.priceCents !== null ? fmtCents(live.priceCents) : '—'} · ${BILLING_CYCLE[live.billingCycle ?? ''] ?? live.billingCycle ?? '—'} · ${BILLING_TYPE[live.billingType ?? ''] ?? live.billingType ?? '—'}` },
                        { label: 'Próximo vencimento', value: fmtDay(live.nextDueDate) },
                      ]
                    : []),
                  { label: 'Renovação automática', value: live.autoRenewing ? 'ligada' : 'desligada' },
                  { label: 'Fim do período', value: <Time value={live.currentPeriodEnd} relative={false} /> },
                  { label: 'Carência até', value: <Time value={live.graceUntil} relative={false} /> },
                  { label: live.provider === 'asaas' ? 'Contratada por' : 'Comprada por', value: live.purchaserEmail ? <Link to={`/usuarios/${live.purchaserUserId}`}>{live.purchaserEmail}</Link> : '—' },
                  { label: live.provider === 'asaas' ? 'Verificada no Asaas' : 'Verificada no Google', value: <Time value={live.lastVerifiedAt} /> },
                  { label: 'Detalhes', value: <Link to={`/assinaturas/${live.id}`}>abrir assinatura</Link> },
                ]}
              />
            ) : (
              <Empty icon="card" title="Sem assinatura ativa">A empresa está no plano gratuito: sem equipe e com teto de produtos na nuvem.</Empty>
            )}
          </Card>
          <Card title="Membros" actions={<button type="button" className="btn btn--link small" onClick={() => setTab('membros')}>gerenciar</button>}>
            <MembersList ws={ws} compact />
          </Card>
          <Card title="Aparelhos sincronizando">
            <SyncDevices ws={ws} />
          </Card>
        </div>
      )}

      {tab === 'membros' && (
        <div className="stack">
          <Card title="Membros" subtitle="Quem participa da empresa e com que papel">
            <MembersList
              ws={ws}
              onRole={can('support') ? (userId, current) => setDialog({ kind: 'role', userId, current }) : undefined}
              onStatus={can('support') ? (userId, status) => setDialog({ kind: 'status', userId, status }) : undefined}
              onRemove={can('support') ? (userId) => setDialog({ kind: 'remove', userId }) : undefined}
            />
          </Card>
          <Card title="Convites pendentes">
            {ws.pendingInvites.length === 0 ? (
              <Empty icon="mail" title="Nenhum convite pendente" />
            ) : (
              <div className="list">
                {ws.pendingInvites.map((invite) => (
                  <div key={invite.id} className="list__item">
                    <div className="list__main">
                      <div className="list__title">{invite.email}</div>
                      <div className="list__sub">{ROLE_LABEL[invite.roleKey] ?? invite.roleKey} · enviado <Time value={invite.createdAt} /> · {invite.expired ? 'expirado' : <>expira <Time value={invite.expiresAt} /></>}</div>
                    </div>
                    {invite.expired && <Badge tone="warning">expirado</Badge>}
                    {can('support') && (
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDialog({ kind: 'invite', inviteId: invite.id })}>Cancelar</button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'assinatura' && (
        <Card title="Histórico de assinaturas" subtitle="Uma empresa tem no máximo uma assinatura viva; as anteriores ficam para consulta">
          {ws.subscriptions.length === 0 ? (
            <Empty icon="card" title="Nenhuma assinatura vinculada" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Estado</th>
                    <th>Origem</th>
                    <th>Plano</th>
                    <th>Comprada por</th>
                    <th>Início</th>
                    <th>Fim do período</th>
                    <th>Verificada</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ws.subscriptions.map((sub) => (
                    <tr key={sub.id}>
                      <td><Badge tone={SUBSCRIPTION_STATE[sub.state]?.tone}>{SUBSCRIPTION_STATE[sub.state]?.label ?? sub.state}</Badge></td>
                      <td><ProviderBadge provider={sub.provider} /></td>
                      <td>
                        {PLAN_LABEL[sub.planKey] ?? sub.planKey}{' '}
                        <span className="muted small">
                          {sub.provider === 'asaas'
                            ? `${sub.priceCents !== null ? fmtCents(sub.priceCents) : ''} ${BILLING_CYCLE[sub.billingCycle ?? '']?.toLowerCase() ?? ''}`.trim()
                            : `${sub.productId ?? ''}${sub.basePlanId ? ` / ${sub.basePlanId}` : ''}`}
                        </span>
                      </td>
                      <td>{sub.purchaserEmail ?? <span className="muted">—</span>}</td>
                      <td><Time value={sub.startedAt} relative={false} /></td>
                      <td><Time value={sub.currentPeriodEnd} relative={false} /></td>
                      <td><Time value={sub.lastVerifiedAt} /></td>
                      <td><Link to={`/assinaturas/${sub.id}`}>detalhes</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'assinatura' && (
        <CourtesyCard
          workspaceId={workspaceId}
          canSupport={can('support')}
          onGrant={() => setDialog('courtesy')}
          onRevoke={(id, days) => setDialog({ kind: 'revoke-courtesy', id, days })}
        />
      )}

      {tab === 'estoque' && <InventoryTab key={workspaceId} workspaceId={workspaceId} />}

      {tab === 'sync' && (
        <div className="stack">
          <Card title="Aparelhos" subtitle="Onde cada aparelho parou de ler; atraso é a diferença para o contador da empresa">
            <SyncDevices ws={ws} />
          </Card>
          <Card title="Cargas iniciais">
            {ws.initialUploads.length === 0 ? (
              <Empty icon="sync" title="Nenhuma carga inicial" />
            ) : (
              <div className="table-wrap">
                <table className="table table--compact">
                  <thead>
                    <tr><th>Situação</th><th>Produtos</th><th>Movimentações</th><th>Início</th><th>Conclusão</th></tr>
                  </thead>
                  <tbody>
                    {ws.initialUploads.map((upload) => (
                      <tr key={upload.id}>
                        <td><Badge tone={upload.status === 'concluida' ? 'success' : upload.status === 'em_andamento' ? 'info' : 'neutral'}>{upload.status.replace('_', ' ')}</Badge></td>
                        <td>{fmtNumber(upload.receivedProducts)} / {fmtNumber(upload.declaredProducts)}</td>
                        <td>{fmtNumber(upload.receivedMovements)} / {fmtNumber(upload.declaredMovements)}</td>
                        <td><Time value={upload.createdAt} relative={false} /></td>
                        <td><Time value={upload.completedAt} relative={false} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <ConflictsCard key={workspaceId} workspaceId={workspaceId} />
        </div>
      )}

      {tab === 'historico' && (
        <Card title="Histórico" subtitle="Auditoria da empresa e ações do suporte sobre ela">
          <TimelinePanel path={`/workspaces/${workspaceId}/timeline`} queryKey={queryKey} />
        </Card>
      )}

      {tab === 'notas' && (
        <Card title="Notas de suporte">
          <NotesPanel path={`/workspaces/${workspaceId}/notes`} queryKey={queryKey} />
        </Card>
      )}

      {/* Montados só quando abertos: cada abertura começa do que está salvo, sem sobra da anterior. */}
      {dialog === 'rename' && (
        <RenameDialog
          onClose={() => setDialog(null)}
          ws={ws}
          onConfirm={async (name, reason) => {
            const result = await api.patch<{ message: string }>(`/workspaces/${workspaceId}`, { name, reason });
            toast.push(result.message, 'success');
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === 'delete'}
        onClose={() => setDialog(null)}
        title="Excluir empresa"
        description="Todos os membros perdem o acesso na hora. Os dados ficam no banco e a exclusão pode ser desfeita com “Restaurar”. Os dados locais nos aparelhos não são apagados."
        confirmLabel="Excluir empresa"
        danger
        confirmWord="excluir"
        onConfirm={post('delete')}
      />
      <ConfirmDialog open={dialog === 'restore'} onClose={() => setDialog(null)} title="Restaurar empresa" description="Os membros voltam a ter acesso." confirmLabel="Restaurar" onConfirm={post('restore')} />
      <ConfirmDialog open={dialog === 'brand-block'} onClose={() => setDialog(null)} title="Bloquear identidade visual" description="A empresa volta ao visual padrão do Estoque Simples em todos os aparelhos e na tela de entrada. A configuração fica guardada e pode ser liberada depois." confirmLabel="Bloquear" danger onConfirm={post('block-brand')} />
      <ConfirmDialog open={dialog === 'brand-unblock'} onClose={() => setDialog(null)} title="Liberar identidade visual" description="A configuração da empresa volta a ser aplicada (se o plano incluir o recurso)." confirmLabel="Liberar" onConfirm={post('unblock-brand')} />
      {dialog === 'transfer' && <TransferDialog onClose={() => setDialog(null)} ws={ws} onConfirm={(newOwnerUserId, reason) => post('transfer-ownership', { newOwnerUserId })(reason)} />}
      {/* `refresh` alcança as cortesias: a chave delas começa pela da empresa. */}
      {dialog === 'courtesy' && <CourtesyDialog onClose={() => setDialog(null)} onConfirm={(days, reason, id) => post('courtesies', { id, days })(reason)} />}
      <ConfirmDialog
        open={typeof dialog === 'object' && dialog?.kind === 'revoke-courtesy'}
        onClose={() => setDialog(null)}
        title="Revogar cortesia"
        description={
          typeof dialog === 'object' && dialog?.kind === 'revoke-courtesy'
            ? `Os ${dialog.days} dia(s) deixam de valer agora. A concessão continua no histórico, com o registro de quem revogou.`
            : ''
        }
        confirmLabel="Revogar"
        danger
        onConfirm={async (reason) => {
          if (typeof dialog !== 'object' || dialog?.kind !== 'revoke-courtesy') return;
          await post(`courtesies/${dialog.id}/revoke`)(reason);
        }}
      />
      {typeof dialog === 'object' && dialog?.kind === 'role' && (
        <RoleDialog key={dialog.userId} onClose={() => setDialog(null)} current={dialog.current} onConfirm={(role, reason) => put(`members/${dialog.userId}/role`, { role })(reason)} />
      )}
      <ConfirmDialog
        open={typeof dialog === 'object' && dialog?.kind === 'status'}
        onClose={() => setDialog(null)}
        title={typeof dialog === 'object' && dialog?.kind === 'status' && dialog.status === 'suspended' ? 'Suspender membro' : 'Reativar membro'}
        description="Suspender encerra as sessões da pessoa nesta empresa; ela continua com a conta e as outras empresas."
        confirmLabel="Confirmar"
        danger={typeof dialog === 'object' && dialog?.kind === 'status' && dialog.status === 'suspended'}
        onConfirm={(reason) => (typeof dialog === 'object' && dialog?.kind === 'status' ? put(`members/${dialog.userId}/status`, { status: dialog.status })(reason) : Promise.resolve())}
      />
      <ConfirmDialog
        open={typeof dialog === 'object' && dialog?.kind === 'remove'}
        onClose={() => setDialog(null)}
        title="Remover membro"
        description="A pessoa perde o acesso a esta empresa imediatamente. Pode ser convidada de novo depois."
        confirmLabel="Remover"
        danger
        onConfirm={(reason) => (typeof dialog === 'object' && dialog?.kind === 'remove' ? post(`members/${dialog.userId}/remove`)(reason) : Promise.resolve())}
      />
      <ConfirmDialog
        open={typeof dialog === 'object' && dialog?.kind === 'invite'}
        onClose={() => setDialog(null)}
        title="Cancelar convite"
        description="O link enviado por e-mail deixa de funcionar."
        confirmLabel="Cancelar convite"
        onConfirm={(reason) => (typeof dialog === 'object' && dialog?.kind === 'invite' ? post(`invites/${dialog.inviteId}/cancel`)(reason) : Promise.resolve())}
      />
    </div>
  );
}

function MembersList({
  ws,
  compact,
  onRole,
  onStatus,
  onRemove,
}: {
  ws: WorkspaceDetail;
  compact?: boolean;
  onRole?: (userId: string, current: string) => void;
  onStatus?: (userId: string, status: 'active' | 'suspended') => void;
  onRemove?: (userId: string) => void;
}) {
  const rows = compact ? ws.members.filter((m) => m.status !== 'removed').slice(0, 6) : ws.members;
  if (rows.length === 0) return <Empty icon="users" title="Nenhum membro" />;
  return (
    <div className="list">
      {rows.map((member) => {
        const isOwner = member.role === 'proprietario';
        return (
          <div key={member.id} className="list__item">
            <div className="list__main">
              <div className="list__title">
                <Link to={`/usuarios/${member.userId}`}>{member.name}</Link>
                {member.userStatus !== 'active' && <Badge tone={USER_STATUS[member.userStatus]?.tone}> conta {USER_STATUS[member.userStatus]?.label.toLowerCase()}</Badge>}
              </div>
              <div className="list__sub">{member.email} · desde <Time value={member.joinedAt} /></div>
            </div>
            <Badge tone={isOwner ? 'brand' : 'neutral'} plain>{ROLE_LABEL[member.role] ?? member.role}</Badge>
            {member.status !== 'active' && <Badge tone={MEMBER_STATUS[member.status]?.tone}>{MEMBER_STATUS[member.status]?.label}</Badge>}
            {!compact && !isOwner && member.status !== 'removed' && (onRole || onStatus || onRemove) && (
              <ActionMenu
                label="Ações"
                items={[
                  ...(onRole ? [{ label: 'Alterar papel', icon: 'edit' as const, onClick: () => onRole(member.userId, member.role) }] : []),
                  ...(onStatus
                    ? [member.status === 'suspended'
                        ? { label: 'Reativar', icon: 'play' as const, onClick: () => onStatus(member.userId, 'active') }
                        : { label: 'Suspender', icon: 'pause' as const, onClick: () => onStatus(member.userId, 'suspended') }]
                    : []),
                  ...(onRemove ? ['sep' as const, { label: 'Remover da empresa', icon: 'trash' as const, danger: true, onClick: () => onRemove(member.userId) }] : []),
                ]}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function SyncDevices({ ws }: { ws: WorkspaceDetail }) {
  if (ws.syncDevices.length === 0) return <Empty icon="sync" title="Nenhum aparelho sincronizou ainda" />;
  return (
    <div className="table-wrap">
      <table className="table table--compact">
        <thead>
          <tr><th>Aparelho</th><th>Usuário</th><th className="num">Cursor</th><th className="num">Atraso</th><th>Último envio</th><th>Última leitura</th></tr>
        </thead>
        <tbody>
          {ws.syncDevices.map((device) => (
            <tr key={device.deviceId}>
              <td>{device.model ?? <span className="muted">—</span>}{device.appVersionName && <span className="muted small"> · v{device.appVersionName}</span>} {device.platform && <PlatformBadge platform={device.platform} />}</td>
              <td>{device.userEmail ? <Link to={`/usuarios/${device.userId}`}>{device.userEmail}</Link> : '—'}</td>
              <td className="num">{fmtNumber(device.cursor)}</td>
              <td className="num">{device.lag > 0 ? <Badge tone={device.lag > 100 ? 'warning' : 'info'}>{fmtNumber(device.lag)} atrás</Badge> : <Badge tone="success">em dia</Badge>}</td>
              <td><Time value={device.lastPushAt} /></td>
              <td><Time value={device.lastPullAt} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InventoryTab({ workspaceId }: { workspaceId: string }) {
  const { values, set, page } = useListParams();
  const view = values['ver'] === 'movimentacoes' ? 'movements' : 'products';
  const q = values['q'] ?? '';
  const includeDeleted = values['excluidos'] === 'sim';
  const setPage = (next: number) => set({ page: next });
  const [search, setSearch] = useDebouncedSearch(q, (text) => set({ q: text }));

  const products = useQuery({
    queryKey: ['workspace', workspaceId, 'products', page, q, includeDeleted],
    queryFn: () => api.get<Paginated<{ id: string; name: string; quantity: number; minStock: number; unit: string | null; category: string | null; sku: string | null; barcode: string | null; unitValue: number; rev: number; updatedAt: string; deletedAt: string | null }>>(`/workspaces/${workspaceId}/products`, { page, pageSize: 50, q, includeDeleted }),
    enabled: view === 'products',
    placeholderData: (previous) => previous,
  });
  const movements = useQuery({
    queryKey: ['workspace', workspaceId, 'movements', page],
    queryFn: () => api.get<Paginated<{ id: string; productId: string | null; productName: string | null; type: string; quantity: number; note: string | null; occurredAt: string; recordedAt: string; createdByEmail: string | null; deviceModel: string | null; reversesMovementId: string | null }>>(`/workspaces/${workspaceId}/movements`, { page, pageSize: 50 }),
    enabled: view === 'movements',
    placeholderData: (previous) => previous,
  });

  return (
    <Card flush>
      <div className="filters" style={{ padding: '14px 18px' }}>
        <Chips
          label="O que ver do estoque"
          value={view}
          onChange={(next) => set({ ver: next === 'movements' ? 'movimentacoes' : null })}
          items={[
            { key: 'products', label: 'Produtos' },
            { key: 'movements', label: 'Movimentações' },
          ]}
        />
        {view === 'products' && (
          <>
            <input className="input input--sm input--search" type="search" aria-label="Buscar produto" placeholder="Nome, SKU ou código de barras" value={search} onChange={(event) => setSearch(event.target.value)} />
            <label className="checkbox"><input type="checkbox" checked={includeDeleted} onChange={(event) => set({ excluidos: event.target.checked ? 'sim' : null })} /> incluir excluídos</label>
          </>
        )}
        <div className="filters__spacer" />
        <span className="caption">Somente leitura: o estoque é do cliente.</span>
      </div>
      {view === 'products' ? (
        <>
          {products.data && products.error && <div className="table-alert"><QueryError query={products} /></div>}
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr><th>Produto</th><th>Categoria</th><th className="num">Quantidade</th><th className="num">Mínimo</th><th className="num">Valor unit.</th><th>Atualizado</th></tr>
              </thead>
              <tbody>
                {products.isLoading ? (
                  <tr><td colSpan={6}><Skeleton /></td></tr>
                ) : !products.data ? (
                  <tr><td colSpan={6}><QueryError query={products} title="Não foi possível carregar os produtos" /></td></tr>
                ) : q && products.data.items.length === 0 ? (
                  <tr><td colSpan={6}><NoResults onClear={() => set({ q: null, excluidos: null })} /></td></tr>
                ) : (products.data?.items.length ?? 0) === 0 ? (
                  <tr><td colSpan={6}><Empty icon="package" title="Nenhum produto na nuvem" /></td></tr>
                ) : (
                  products.data?.items.map((product) => {
                    const low = product.quantity <= product.minStock;
                    return (
                      <tr key={product.id}>
                        <td>
                          <div className="cell-main">{product.name}{product.deletedAt && <Badge tone="error"> excluído</Badge>}</div>
                          <div className="cell-sub">{[product.sku && `SKU ${product.sku}`, product.barcode].filter(Boolean).join(' · ') || '—'}</div>
                        </td>
                        <td className="muted">{product.category ?? '—'}</td>
                        <td className="num" style={{ color: low ? 'var(--warning)' : undefined, fontWeight: low ? 600 : undefined }}>{fmtDecimal(product.quantity)} {product.unit ?? ''}</td>
                        <td className="num muted">{fmtDecimal(product.minStock)}</td>
                        <td className="num money">{fmtCurrency(product.unitValue)}</td>
                        <td><Time value={product.updatedAt} /></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {products.data && <Pagination page={products.data.page} pageSize={products.data.pageSize} total={products.data.total} onPage={setPage} />}
        </>
      ) : (
        <>
          {movements.data && movements.error && <div className="table-alert"><QueryError query={movements} /></div>}
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr><th>Quando</th><th>Produto</th><th>Tipo</th><th className="num">Quantidade</th><th>Por</th><th>Observação</th></tr>
              </thead>
              <tbody>
                {movements.isLoading ? (
                  <tr><td colSpan={6}><Skeleton /></td></tr>
                ) : !movements.data ? (
                  <tr><td colSpan={6}><QueryError query={movements} title="Não foi possível carregar as movimentações" /></td></tr>
                ) : (movements.data?.items.length ?? 0) === 0 ? (
                  <tr><td colSpan={6}><Empty icon="list" title="Nenhuma movimentação na nuvem" /></td></tr>
                ) : (
                  movements.data?.items.map((movement) => (
                    <tr key={movement.id}>
                      <td className="nowrap"><Time value={movement.occurredAt} relative={false} /></td>
                      <td>{movement.productName ?? <span className="muted">produto removido</span>}</td>
                      <td><Badge tone="brand" plain>{MOVEMENT_TYPE[movement.type] ?? movement.type}</Badge>{movement.reversesMovementId && <span className="caption"> cancela outra</span>}</td>
                      <td className="num" style={{ color: movement.quantity > 0 ? 'var(--success)' : movement.quantity < 0 ? 'var(--error)' : 'var(--brand)', fontWeight: 600 }}>
                        {movement.quantity > 0 ? '+' : ''}{fmtDecimal(movement.quantity)}
                      </td>
                      <td className="muted">{movement.createdByEmail ?? '—'}{movement.deviceModel && <span className="caption"> · {movement.deviceModel}</span>}</td>
                      <td className="muted">{movement.note ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {movements.data && <Pagination page={movements.data.page} pageSize={movements.data.pageSize} total={movements.data.total} onPage={setPage} />}
        </>
      )}
    </Card>
  );
}

function ConflictsCard({ workspaceId }: { workspaceId: string }) {
  const { values, set, page } = useListParams();
  const filter = values['conflitos'] ?? 'pendente';
  const status = filter === 'todos' ? '' : filter;
  const query = useQuery({
    queryKey: ['workspace', workspaceId, 'conflicts', status, page],
    queryFn: () => api.get<Paginated<{ id: string; entityType: string; entityId: string; field: string | null; kind: string; status: string; baseValue: unknown; keptValue: unknown; discardedValue: unknown; createdAt: string; resolvedAt: string | null; resolution: string | null; createdByEmail: string | null; productName: string | null }>>(`/workspaces/${workspaceId}/conflicts`, { status: status || undefined, page, pageSize: 25 }),
    placeholderData: (previous) => previous,
  });
  return (
    <Card
      title="Conflitos"
      subtitle="Dois aparelhos alteraram o mesmo registro; nada é descartado sem rastro"
      actions={
        <select className="select select--sm" aria-label="Situação dos conflitos" value={filter} onChange={(event) => set({ conflitos: event.target.value === 'pendente' ? null : event.target.value })}>
          <option value="pendente">Pendentes</option>
          <option value="automatico">Resolvidos automaticamente</option>
          <option value="resolvido">Resolvidos pelo usuário</option>
          <option value="todos">Todos</option>
        </select>
      }
    >
      {query.data && <QueryError query={query} />}
      {query.isLoading ? (
        <Skeleton />
      ) : !query.data ? (
        <QueryError query={query} title="Não foi possível carregar os conflitos" />
      ) : (query.data?.items.length ?? 0) === 0 ? (
        <Empty icon="check" title={{ pendente: 'Nenhum conflito pendente', automatico: 'Nenhum conflito resolvido automaticamente', resolvido: 'Nenhum conflito resolvido pelo usuário' }[status] ?? 'Nenhum conflito'} />
      ) : (
        <div className="table-wrap">
          <table className="table table--compact">
            <thead>
              <tr><th>Quando</th><th>Registro</th><th>Campo</th><th>Situação</th><th>Base</th><th>Manteve</th><th>Descartou</th></tr>
            </thead>
            <tbody>
              {query.data?.items.map((conflict) => (
                <tr key={conflict.id}>
                  <td className="nowrap"><Time value={conflict.createdAt} relative={false} /></td>
                  <td>{conflict.productName ?? <span className="mono small">{conflict.entityId.slice(0, 8)}</span>}<div className="cell-sub">{conflict.kind === 'exclusao_vs_edicao' ? 'exclusão × edição' : 'campo'}{conflict.createdByEmail && ` · ${conflict.createdByEmail}`}</div></td>
                  <td className="mono small">{conflict.field ?? '—'}</td>
                  <td><Badge tone={CONFLICT_STATUS[conflict.status]?.tone}>{CONFLICT_STATUS[conflict.status]?.label}</Badge>{conflict.resolution && <div className="caption">{conflict.resolution}</div>}</td>
                  <td className="mono small">{JSON.stringify(conflict.baseValue)}</td>
                  <td className="mono small">{JSON.stringify(conflict.keptValue)}</td>
                  <td className="mono small">{JSON.stringify(conflict.discardedValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.data && query.data.total > 25 && <Pagination page={query.data.page} pageSize={query.data.pageSize} total={query.data.total} onPage={(next) => set({ page: next })} />}
    </Card>
  );
}

interface CourtesyItem {
  id: string;
  days: number;
  planKey: string;
  startsAt: string | null;
  endsAt: string | null;
  reason: string | null;
  grantedByEmail: string | null;
  revokedAt: string | null;
  createdAt: string | null;
  active: boolean;
}

/**
 * Dias de acesso dados pelo suporte.
 *
 * Fica junto das assinaturas porque é disso que se trata: tempo de plano sem
 * cobrança. Mostra o que está valendo agora em destaque e o resto como
 * histórico — uma cortesia revogada ou vencida continua sendo informação
 * sobre o que foi prometido a este cliente.
 */
function CourtesyCard({
  workspaceId,
  canSupport,
  onGrant,
  onRevoke,
}: {
  workspaceId: string;
  canSupport: boolean;
  onGrant: () => void;
  onRevoke: (id: string, days: number) => void;
}) {
  const query = useQuery({
    queryKey: ['workspace', workspaceId, 'courtesies'],
    queryFn: () => api.get<{ items: CourtesyItem[] }>(`/workspaces/${workspaceId}/courtesies`),
  });

  const items = query.data?.items ?? [];
  const vigente = items.find((item) => item.active);

  return (
    <Card
      title="Dias de cortesia"
      subtitle="Acesso sem cobrança, somado ao fim do que a empresa já tem"
      actions={canSupport ? <button type="button" className="btn btn--ghost" onClick={onGrant}>Dar dias</button> : undefined}
    >
      {query.isLoading ? (
        <Skeleton lines={3} />
      ) : !query.data ? (
        <QueryError query={query} title="Não foi possível carregar as cortesias" />
      ) : items.length === 0 ? (
        <Empty icon="card" title="Nenhuma cortesia dada" />
      ) : (
        <div className="stack">
          <QueryError query={query} />
          {vigente && (
            <Notice tone="success" title={`Em vigor até ${new Date(vigente.endsAt as string).toLocaleDateString('pt-BR')}`}>
              {vigente.days} dia(s) no plano {PLAN_LABEL[vigente.planKey] ?? vigente.planKey}
              {vigente.reason ? ` · ${vigente.reason}` : ''}
            </Notice>
          )}
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th>Situação</th>
                  <th>Dias</th>
                  <th>Plano</th>
                  <th>De</th>
                  <th>Até</th>
                  <th>Motivo</th>
                  <th>Quem deu</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {item.revokedAt ? (
                        <Badge tone="error">revogada</Badge>
                      ) : item.active ? (
                        <Badge tone="success">em vigor</Badge>
                      ) : (
                        <Badge>encerrada</Badge>
                      )}
                    </td>
                    <td>{item.days}</td>
                    <td>{PLAN_LABEL[item.planKey] ?? item.planKey}</td>
                    <td><Time value={item.startsAt} relative={false} /></td>
                    <td><Time value={item.endsAt} relative={false} /></td>
                    <td>{item.reason ?? <span className="muted">—</span>}</td>
                    <td>{item.grantedByEmail ?? <span className="muted">—</span>}</td>
                    <td>
                      {canSupport && !item.revokedAt && item.active && (
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onRevoke(item.id, item.days)}>
                          revogar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Quantidades que o suporte usa na prática; o campo aceita qualquer número. */
const COURTESY_PRESETS = [10, 20, 30, 60];

function CourtesyDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (days: number, reason: string, id: string) => Promise<void> }) {
  // A janela é montada a cada abertura: outra cortesia é sempre outro envio.
  const sendId = useSendId();
  const [days, setDays] = useState(30);
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Dar dias de cortesia"
      description="Os dias entram depois do que a empresa já tem: quem está com o plano pago até dezembro passa a ter acesso até janeiro. A assinatura não é alterada."
      confirmLabel={`Dar ${days} dia(s)`}
      fields={['days']}
      onConfirm={(reason) => onConfirm(days, reason, sendId.idFor([days, reason]))}
    >
      {(error) => (
        <>
          <div className="row" role="group" aria-label="Quantidades mais usadas">
            {COURTESY_PRESETS.map((preset) => (
              <button key={preset} type="button" aria-pressed={days === preset} className={`btn btn--sm ${days === preset ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setDays(preset)}>
                {preset}
              </button>
            ))}
          </div>
          <Field label="Dias" hint="De 1 a 365." error={fieldError(error, 'days')}>
            <NumberInput value={days} onChange={setDays} min={1} max={365} />
          </Field>
        </>
      )}
    </ConfirmDialog>
  );
}

function RenameDialog({ onClose, ws, onConfirm }: { onClose: () => void; ws: WorkspaceDetail; onConfirm: (name: string, reason: string) => Promise<void> }) {
  const [name, setName] = useState(ws.name);
  return (
    <ConfirmDialog open onClose={onClose} title="Renomear empresa" confirmLabel="Salvar" fields={['name']} dirty={name !== ws.name} onConfirm={(reason) => onConfirm(name.trim(), reason)}>
      {(error) => (
        <Field label="Nome" error={fieldError(error, 'name')}>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
        </Field>
      )}
    </ConfirmDialog>
  );
}

function TransferDialog({ onClose, ws, onConfirm }: { onClose: () => void; ws: WorkspaceDetail; onConfirm: (userId: string, reason: string) => Promise<void> }) {
  const [target, setTarget] = useState('');
  const candidates = ws.members.filter((member) => member.status === 'active' && member.role !== 'proprietario' && member.userStatus === 'active');
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Transferir propriedade"
      description="O membro escolhido vira proprietário; o dono atual passa a administrador e continua com acesso."
      confirmLabel="Transferir"
      danger
      confirmWord="transferir"
      fields={['newOwnerUserId']}
      dirty={target !== ''}
      onConfirm={(reason) => onConfirm(target, reason)}
    >
      {(error) => (
        <Field label="Novo proprietário" error={fieldError(error, 'newOwnerUserId')}>
          <select className="select" value={target} onChange={(event) => setTarget(event.target.value)} required>
            <option value="">Escolha um membro ativo…</option>
            {candidates.map((member) => (
              <option key={member.userId} value={member.userId}>{member.name} ({member.email})</option>
            ))}
          </select>
        </Field>
      )}
    </ConfirmDialog>
  );
}

function RoleDialog({ onClose, current, onConfirm }: { onClose: () => void; current: string; onConfirm: (role: string, reason: string) => Promise<void> }) {
  const [role, setRole] = useState(current);
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Alterar papel do membro"
      description="O token do membro é invalidado e ele passa a operar com o novo papel na próxima renovação."
      confirmLabel="Alterar"
      fields={['role']}
      dirty={role !== current}
      onConfirm={(reason) => onConfirm(role, reason)}
    >
      {(error) => (
        <Field label="Papel" error={fieldError(error, 'role')}>
          <select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
            {ROLE_OPTIONS.map((option) => (
              <option key={option} value={option}>{ROLE_LABEL[option]}</option>
            ))}
          </select>
        </Field>
      )}
    </ConfirmDialog>
  );
}
