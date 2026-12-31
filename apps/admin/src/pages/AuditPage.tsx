import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Badge, Card, Details, Empty, NoResults, PageHeader, Pagination, Props, QueryError, Skeleton, Tabs, Time } from '../components/ui';
import { describeUserAgent } from '../lib/format';
import { useDebouncedSearch, useListParams } from '../lib/hooks';
import { auditLabel } from '../lib/labels';

interface UserAudit {
  id: string;
  action: string;
  at: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
  deviceModel: string | null;
}

interface AdminAudit {
  id: string;
  adminId: string | null;
  adminEmail: string;
  adminName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
  at: string;
}

/** IP e navegador/app de quem fez a ação, numa linha só. */
function Origin({ ip, userAgent }: { ip: string | null; userAgent: string | null }) {
  const browser = describeUserAgent(userAgent);
  if (!ip && !browser) return null;
  return (
    <div className="cell-sub">
      {ip && <span className="mono">{ip}</span>}
      {ip && browser && ' · '}
      {browser && <span title={userAgent ?? undefined}>{browser}</span>}
    </div>
  );
}

const TARGET_PATH: Record<string, string> = { user: '/usuarios', workspace: '/empresas', subscription: '/assinaturas', coupon: '/cupons' };

export function AuditPage() {
  const { values, set, page, pageSize } = useListParams();
  const { can } = useAuth();
  const security = values['security'] === 'true';
  const adminList = useQuery({
    queryKey: ['admins'],
    queryFn: () => api.get<{ items: Array<{ id: string; name: string; email: string }> }>('/admins'),
    enabled: can('owner'),
  });
  const tab = (values['tab'] as 'users' | 'admins') ?? 'users';
  const [search, setSearch] = useDebouncedSearch(values['q'] ?? '', (text) => set({ q: text }));

  const actions = useQuery({ queryKey: ['audit', 'actions'], queryFn: () => api.get<{ user: string[]; admin: string[] }>('/audit/actions') });
  const users = useQuery({
    queryKey: ['audit', 'users', values, page, pageSize],
    queryFn: () => api.get<Paginated<UserAudit>>('/audit/users', { action: values['action'], q: values['q'], actorUserId: values['actorUserId'], security: security ? 'true' : undefined, from: values['from'] ? new Date(values['from']) : undefined, to: values['to'] ? new Date(`${values['to']}T23:59:59`) : undefined, page, pageSize }),
    placeholderData: (previous) => previous,
    enabled: tab === 'users',
  });
  const admins = useQuery({
    queryKey: ['audit', 'admins', values, page, pageSize],
    queryFn: () => api.get<Paginated<AdminAudit>>('/audit/admins', { action: values['action'], includeLogins: values['includeLogins'], adminId: values['adminId'], security: security ? 'true' : undefined, from: values['from'] ? new Date(values['from']) : undefined, to: values['to'] ? new Date(`${values['to']}T23:59:59`) : undefined, page, pageSize }),
    placeholderData: (previous) => previous,
    enabled: tab === 'admins',
  });

  const list = tab === 'users' ? actions.data?.user : actions.data?.admin;
  const filtered = ['q', 'action', 'from', 'to', 'actorUserId', 'adminId', 'security'].some((key) => values[key]);
  const clearFilters = () => set({ q: null, action: null, from: null, to: null, actorUserId: null, adminId: null, security: null });
  const groups = [...new Set((list ?? []).map((action) => action.split('.')[0] ?? ''))];

  return (
    <div className="page">
      <PageHeader title="Auditoria" subtitle="O que aconteceu, quando e quem fez. A trilha dos clientes e a dos administradores ficam separadas." />
      <Tabs value={tab} onChange={(next) => set({ tab: next, action: '', q: '', actorUserId: '', adminId: '' })} items={[{ key: 'users', label: 'Contas e empresas' }, { key: 'admins', label: 'Administradores' }]} />

      <QueryError query={actions} title="Não foi possível carregar a lista de ações do filtro" />
      <Card flush>
        <div className="filters" style={{ padding: '14px 18px' }}>
          <select className="select select--sm" value={values['action'] ?? ''} onChange={(event) => set({ action: event.target.value })} aria-label="Ação">
            <option value="">Todas as ações</option>
            {groups.map((group) => (
              <optgroup key={group} label={group}>
                <option value={`${group}.`}>todas de {group}</option>
                {(list ?? []).filter((action) => action.startsWith(`${group}.`)).map((action) => (
                  <option key={action} value={action}>{auditLabel(action).label}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <input className="input input--sm" type="date" value={values['from'] ?? ''} onChange={(event) => set({ from: event.target.value })} aria-label="De" />
          <input className="input input--sm" type="date" value={values['to'] ?? ''} onChange={(event) => set({ to: event.target.value })} aria-label="Até" />
          <label className="checkbox"><input type="checkbox" checked={security} onChange={(event) => set({ security: event.target.checked ? 'true' : '' })} /> só segurança</label>
          {tab === 'users' && values['actorUserId'] && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => set({ actorUserId: '' })} title="Remover filtro">
              {users.data?.items[0]?.actorEmail ?? 'uma conta'} ✕
            </button>
          )}
          {tab === 'admins' && can('owner') && (
            <select className="select select--sm" value={values['adminId'] ?? ''} onChange={(event) => set({ adminId: event.target.value })} aria-label="Administrador">
              <option value="">Todos os administradores</option>
              {adminList.data?.items.map((admin) => <option key={admin.id} value={admin.id}>{admin.name} ({admin.email})</option>)}
            </select>
          )}
          {tab === 'admins' && !can('owner') && values['adminId'] && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => set({ adminId: '' })} title="Remover filtro">
              {admins.data?.items[0]?.adminEmail ?? 'um administrador'} ✕
            </button>
          )}
          {tab === 'users' ? (
            <input className="input input--sm input--search" type="search" aria-label="Buscar na auditoria" placeholder="E-mail, empresa ou ID de entidade" value={search} onChange={(event) => setSearch(event.target.value)} />
          ) : (
            <label className="checkbox"><input type="checkbox" disabled={security} checked={security || values['includeLogins'] === 'true'} onChange={(event) => set({ includeLogins: event.target.checked ? 'true' : '' })} /> incluir logins</label>
          )}
        </div>

        {tab === 'users' ? (
          <>
            {users.data && users.error && <div className="table-alert"><QueryError query={users} /></div>}
            <div className="table-wrap">
              <table className="table table--compact">
                <thead><tr><th>Quando</th><th>Ação</th><th>Quem</th><th>Empresa</th><th>Alvo</th><th>Detalhes</th></tr></thead>
                <tbody>
                  {users.isLoading ? (
                    <tr><td colSpan={6}><Skeleton /></td></tr>
                  ) : !users.data ? (
                    <tr><td colSpan={6}><QueryError query={users} title="Não foi possível carregar a auditoria" /></td></tr>
                  ) : users.data.items.length === 0 ? (
                    <tr><td colSpan={6}>{filtered ? <NoResults onClear={clearFilters} /> : <Empty icon="list" title="Nada registrado ainda" />}</td></tr>
                  ) : (
                    users.data?.items.map((entry) => {
                      const info = auditLabel(entry.action);
                      return (
                        <tr key={entry.id}>
                          <td className="nowrap"><Time value={entry.at} relative={false} /></td>
                          <td><Badge tone={info.tone}>{info.label}</Badge><div className="cell-sub"><code>{entry.action}</code></div></td>
                          <td>
                            {entry.actorEmail ? <Link to={`/usuarios/${entry.actorUserId}`}>{entry.actorName ? `${entry.actorName}` : entry.actorEmail}</Link> : <span className="muted">sistema</span>}
                            {entry.actorEmail && entry.actorName && <div className="cell-sub">{entry.actorEmail}</div>}
                            {entry.deviceModel && <div className="cell-sub">{entry.deviceModel}</div>}
                            <Origin ip={entry.ip} userAgent={entry.userAgent} />
                          </td>
                          <td>{entry.workspaceName ? <Link to={`/empresas/${entry.workspaceId}`}>{entry.workspaceName}</Link> : <span className="muted">—</span>}</td>
                          <td className="muted small">{entry.entityType ? <>{entry.entityType} <span className="mono">{entry.entityId?.slice(0, 8)}</span></> : '—'}</td>
                          <td>{Object.keys(entry.metadata).length > 0 ? <Details summary="ver"><Props value={entry.metadata} /></Details> : <span className="muted">—</span>}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {users.data && <Pagination page={users.data.page} pageSize={users.data.pageSize} total={users.data.total} onPage={(next) => set({ page: next }, { resetPage: false })} onPageSize={(size) => set({ pageSize: size })} />}
          </>
        ) : (
          <>
            {admins.data && admins.error && <div className="table-alert"><QueryError query={admins} /></div>}
            <div className="table-wrap">
              <table className="table table--compact">
                <thead><tr><th>Quando</th><th>Ação</th><th>Administrador</th><th>Alvo</th><th>Detalhes</th></tr></thead>
                <tbody>
                  {admins.isLoading ? (
                    <tr><td colSpan={5}><Skeleton /></td></tr>
                  ) : !admins.data ? (
                    <tr><td colSpan={5}><QueryError query={admins} title="Não foi possível carregar a auditoria" /></td></tr>
                  ) : admins.data.items.length === 0 ? (
                    <tr><td colSpan={5}>{filtered ? <NoResults onClear={clearFilters} /> : <Empty icon="shield" title="Nada registrado ainda" />}</td></tr>
                  ) : (
                    admins.data?.items.map((entry) => {
                      const info = auditLabel(entry.action);
                      const path = entry.targetType ? TARGET_PATH[entry.targetType] : undefined;
                      const { reason, ...rest } = entry.metadata;
                      return (
                        <tr key={entry.id}>
                          <td className="nowrap"><Time value={entry.at} relative={false} /></td>
                          <td><Badge tone={info.tone}>{info.label}</Badge><div className="cell-sub"><code>{entry.action}</code></div></td>
                          <td>
                            {entry.adminId ? <Link to={`/auditoria?tab=admins&adminId=${entry.adminId}`}>{entry.adminName ?? entry.adminEmail}</Link> : (entry.adminName ?? entry.adminEmail)}
                            {entry.adminName && <div className="cell-sub">{entry.adminEmail}</div>}
                            <Origin ip={entry.ip} userAgent={entry.userAgent} />
                          </td>
                          <td>{path && entry.targetId ? <Link to={`${path}/${entry.targetId}`}>{entry.targetLabel ?? entry.targetId.slice(0, 8)}</Link> : <span className="muted small">{entry.targetType ?? '—'} {entry.targetLabel ?? entry.targetId?.slice(0, 8) ?? ''}</span>}</td>
                          <td>
                            {typeof reason === 'string' && <div className="small">“{reason}”</div>}
                            {Object.keys(rest).length > 0 && <Details summary="ver"><Props value={rest} /></Details>}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {admins.data && <Pagination page={admins.data.page} pageSize={admins.data.pageSize} total={admins.data.total} onPage={(next) => set({ page: next }, { resetPage: false })} onPageSize={(size) => set({ pageSize: size })} />}
          </>
        )}
      </Card>
    </div>
  );
}
