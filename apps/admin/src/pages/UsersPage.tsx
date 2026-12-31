import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Badge, Card, type Column, DataTable, Empty, NoResults, PageHeader, Pagination, PlatformBadges, QueryError, StatTile, Time } from '../components/ui';
import { useDebouncedSearch, useListParams, useSort } from '../lib/hooks';
import { fmtNumber } from '../lib/format';
import { ROLE_LABEL, SUBSCRIPTION_STATE, USER_STATUS } from '../lib/labels';
import { Tip } from '../components/Tip';

interface UserRow {
  id: string;
  email: string;
  name: string;
  status: string;
  emailVerified: boolean;
  createdAt: string;
  lastActivityAt: string | null;
  workspacesCount: number;
  hasActiveSubscription: boolean;
  lockedUntil: string | null;
  /** Plataformas em que a conta tem aparelho (ou navegador) ativo. */
  platforms: string[];
  /** Origem do cadastro web quando veio de campanha (UTMs; nunca o identificador do clique). */
  origin: { source: string | null; medium: string | null; campaign: string | null; content: string | null; hasClickId: boolean; consent: string | null } | null;
  /** Já cadastrou produto (ativação). */
  activated: boolean;
  /** Como a conta foi criada. */
  signupMethod: 'email' | 'google';
  /** Empresas de que participa: papel, dono, quem convidou e a assinatura que dá acesso. */
  memberships: Membership[];
}

interface Membership {
  workspaceId: string;
  workspaceName: string;
  role: string;
  isOwner: boolean;
  ownerId: string;
  ownerName: string;
  invitedById: string | null;
  invitedByName: string | null;
  subscription: { state: string; provider: string } | null;
}

const PROVIDER_NAME: Record<string, string> = { asaas: 'web (Asaas)', google_play: 'Google Play' };

/** Não deixa o clique no link abrir a ficha da linha. */
const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();

/**
 * Assinatura: separa quem assinou (dono da empresa com plano) de quem só usa a
 * assinatura de outra pessoa (equipe). Contar "com acesso" somava as duas.
 */
function SubscriptionCell({ row }: { row: UserRow }) {
  const own = row.memberships.filter((item) => item.isOwner && item.subscription);
  const viaTeam = row.memberships.filter((item) => !item.isOwner && item.subscription);
  if (own.length === 0 && viaTeam.length === 0) return <span className="muted">—</span>;
  return (
    <div className="cell-tags">
      {own.map((item) => (
        <Tip
          key={item.workspaceId}
          content={
            <>
              <div className="event-tip__title">Assinante</div>
              É dono da empresa <strong>{item.workspaceName}</strong>, que tem assinatura {SUBSCRIPTION_STATE[item.subscription!.state]?.label.toLowerCase() ?? item.subscription!.state} pelo {PROVIDER_NAME[item.subscription!.provider] ?? item.subscription!.provider}. Esta é a conta que paga.
            </>
          }
        >
          <Badge tone="success">assinante</Badge>
        </Tip>
      ))}
      {viaTeam.map((item) => (
        <div key={item.workspaceId}>
          <Tip
            content={
              <>
                <div className="event-tip__title">Acesso pela equipe, não é assinatura nova</div>
                É {(ROLE_LABEL[item.role] ?? item.role).toLowerCase()} da empresa <strong>{item.workspaceName}</strong> e usa a assinatura dela, paga por {item.ownerName}.
              </>
            }
          >
            <Badge tone="info">pela equipe</Badge>
          </Tip>
          <div className="cell-sub">
            de{' '}
            <Link to={`/usuarios/${item.ownerId}`} onClick={stop}>
              {item.ownerName}
            </Link>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Quem entrou por convite numa equipe: aparece embaixo da origem do cadastro. */
function InvitedTag({ row }: { row: UserRow }) {
  const joined = row.memberships.filter((item) => !item.isOwner);
  if (joined.length === 0) return null;
  const first = joined[0]!;
  const by = first.invitedByName ?? first.ownerName;
  return (
    <Tip
      content={
        <>
          <div className="event-tip__title">Entrou por convite</div>
          {joined.map((item) => (
            <div key={item.workspaceId}>
              {ROLE_LABEL[item.role] ?? item.role} em <strong>{item.workspaceName}</strong>, convidado por {item.invitedByName ?? item.ownerName}.
            </div>
          ))}
        </>
      }
    >
      <span className="cell-sub">convite de {by}{joined.length > 1 ? ` +${joined.length - 1}` : ''}</span>
    </Tip>
  );
}

interface SignupMethods {
  days: number;
  email: number;
  google: number;
  googleClicks: number;
  googleOneTap: number;
  googleLogins: number;
  linked: number;
  activatedEmail: number;
  activatedGoogle: number;
  today: number;
  todayEmail: number;
  todayGoogle: number;
  yesterday: number;
}

/**
 * Cadastros por método nos últimos 30 dias, uso do Google (botão e One Tap) e
 * ativação (1º produto) por método: é o que diz se o Google traz gente que
 * usa ou só cadastros.
 */
function SignupMethodTiles() {
  const query = useQuery({ queryKey: ['users', 'signup-methods'], queryFn: () => api.get<SignupMethods>('/users/signup-methods', { days: 30 }), refetchInterval: 60_000 });
  const data = query.data;
  const total = data ? data.email + data.google : 0;
  const share = (part: number) => (total > 0 ? `${Math.round((part / total) * 100)}% dos cadastros` : 'nenhum cadastro ainda');
  // Sempre com o n: com pouco volume, a porcentagem sozinha engana.
  const rate = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}% (${part}/${whole})` : '—');
  // Sem número nenhum, o aviso ocupa o lugar dos cartões.
  if (query.error && !data) return <QueryError query={query} title="Não foi possível carregar os cadastros" />;
  return (
    <>
    <QueryError query={query} />
    <div className="grid grid--tiles">
      <StatTile
        label="Entraram hoje"
        value={data ? fmtNumber(data.today) : '—'}
        foot={data ? `ontem ${fmtNumber(data.yesterday)} · e-mail ${fmtNumber(data.todayEmail)} · Google ${fmtNumber(data.todayGoogle)}` : undefined}
        hint="Contas criadas desde as 00:00 de hoje (horário de Brasília), por qualquer meio, inclusive por convite. Ontem = o dia anterior inteiro. Contas excluídas não contam."
        tone="accent"
      />
      <StatTile
        label="Cadastro normal (30 dias)"
        value={data ? fmtNumber(data.email) : '—'}
        foot={data ? `${share(data.email)} · ativação ${rate(data.activatedEmail, data.email)}` : undefined}
        hint="Contas criadas com e-mail e senha. Ativação = cadastrou o 1º produto."
      />
      <StatTile
        label="Cadastro com Google (30 dias)"
        value={data ? fmtNumber(data.google) : '—'}
        foot={data ? `${share(data.google)} · ativação ${rate(data.activatedGoogle, data.google)}` : undefined}
        hint="Contas criadas pelo botão ou pelo One Tap do Google. Ativação = cadastrou o 1º produto."
      />
      <StatTile
        label="Toques no Google (30 dias)"
        value={data ? fmtNumber(data.googleClicks + data.googleOneTap) : '—'}
        foot={data ? `botão ${fmtNumber(data.googleClicks)} · One Tap ${fmtNumber(data.googleOneTap)}` : undefined}
        hint="Botão: toques em Continuar com o Google (por aparelho e dia). One Tap: contas escolhidas no cartão do Google. Inclui quem já tinha conta e só entrou."
      />
      <StatTile
        label="Entradas com Google"
        value={data ? fmtNumber(data.googleLogins) : '—'}
        foot={data ? `${fmtNumber(data.linked)} conta(s) existente(s) vinculada(s)` : undefined}
        hint="Logins pelo Google de contas que já existiam; vinculada = conta criada com e-mail que passou a entrar também com o Google."
      />
    </div>
    </>
  );
}

function OriginCell({ origin }: { origin: UserRow['origin'] }) {
  if (!origin) return <span className="muted">direto</span>;
  const main = [origin.source, origin.medium].filter(Boolean).join(' / ') || 'campanha';
  const sub = [origin.campaign, origin.content].filter(Boolean).join(' · ');
  return (
    <div title={origin.hasClickId ? (origin.consent === 'v2_accepted' ? 'Clique em anúncio; entra na exportação para o Google Ads' : 'Clique em anúncio; não vai ao Google Ads (sem aceite do aviso atual)') : undefined}>
      <div className="cell-main">{main}</div>
      {sub && <div className="cell-sub">{sub}</div>}
    </div>
  );
}

export function UsersPage() {
  const { can } = useAuth();
  const { values, set, page, pageSize } = useListParams();
  const sort = useSort('createdAt');
  const [search, setSearch] = useDebouncedSearch(values['q'] ?? '', (text) => set({ q: text }));

  const query = useQuery({
    queryKey: ['users', values, page, pageSize, sort.key, sort.order],
    queryFn: () =>
      api.get<Paginated<UserRow>>('/users', {
        q: values['q'],
        status: values['status'],
        emailVerified: values['emailVerified'],
        platform: values['platform'],
        signupMethod: values['signupMethod'],
        sort: sort.key,
        order: sort.order,
        page,
        pageSize,
      }),
    placeholderData: (previous) => previous,
  });

  const columns: Array<Column<UserRow>> = [
    {
      key: 'user',
      header: 'Conta',
      sortKey: 'email',
      render: (row) => (
        <div>
          <div className="cell-main">{row.name}</div>
          <div className="cell-sub">{row.email}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      render: (row) => (
        <div className="row" style={{ gap: 4 }}>
          <Badge tone={USER_STATUS[row.status]?.tone}>{USER_STATUS[row.status]?.label ?? row.status}</Badge>
          {!row.emailVerified && <Badge tone="warning">e-mail pendente</Badge>}
          {row.activated && <Badge tone="success">1º produto</Badge>}
          {row.signupMethod === 'google' && <Badge tone="info">Google</Badge>}
          {row.lockedUntil && new Date(row.lockedUntil) > new Date() && <Badge tone="error">bloqueada</Badge>}
        </div>
      ),
    },
    {
      key: 'origin',
      header: 'Origem',
      render: (row) => (
        <div className="cell-tags">
          <OriginCell origin={row.origin} />
          <InvitedTag row={row} />
        </div>
      ),
    },
    {
      key: 'platforms',
      header: 'Usa em',
      render: (row) => <PlatformBadges platforms={row.platforms} empty="sem aparelho" />,
    },
    {
      key: 'workspaces',
      header: 'Empresas',
      numeric: true,
      render: (row) => fmtNumber(row.workspacesCount),
    },
    {
      key: 'sub',
      header: 'Assinatura',
      render: (row) => <SubscriptionCell row={row} />,
    },
    { key: 'activity', header: 'Última atividade', sortKey: 'lastActivityAt', render: (row) => <Time value={row.lastActivityAt} /> },
    { key: 'created', header: 'Criada', sortKey: 'createdAt', render: (row) => <Time value={row.createdAt} /> },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Usuários"
        subtitle={query.data ? `${fmtNumber(query.data.total)} conta(s) · app Android e web` : 'Contas do app Android e da web'}
        actions={
          can('owner') && (
            <a
              className="btn btn--secondary btn--sm"
              href="/admin/api/ads/offline-conversions.csv?days=7"
              download
              title="Ativações (1º produto) dos últimos 7 dias de quem veio por anúncio e aceitou os cookies. Importe em Google Ads › Ferramentas › Uploads. Veja docs/aquisicao-e-conversao.md."
            >
              Ativações para o Google Ads (CSV)
            </a>
          )
        }
      />
      <SignupMethodTiles />
      <Card flush>
        <div className="filters" style={{ padding: '14px 18px' }}>
          <input
            className="input input--sm input--search"
            placeholder="E-mail, nome ou ID"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Buscar"
          />
          <select className="select select--sm" value={values['status'] ?? ''} onChange={(event) => set({ status: event.target.value })} aria-label="Situação">
            <option value="">Todas as situações</option>
            <option value="active">Ativas</option>
            <option value="suspended">Suspensas</option>
            <option value="pending_deletion">Exclusão pendente</option>
          </select>
          <select className="select select--sm" value={values['emailVerified'] ?? ''} onChange={(event) => set({ emailVerified: event.target.value })} aria-label="E-mail">
            <option value="">E-mail: todos</option>
            <option value="true">Confirmado</option>
            <option value="false">Não confirmado</option>
          </select>
          <select className="select select--sm" value={values['platform'] ?? ''} onChange={(event) => set({ platform: event.target.value })} aria-label="Plataforma" title="Contas com aparelho (ou navegador) ativo na plataforma. Quem usa as duas aparece nas duas.">
            <option value="">Plataforma: todas</option>
            <option value="android">Usa o app Android</option>
            <option value="web">Usa a web</option>
          </select>
          <select className="select select--sm" value={values['signupMethod'] ?? ''} onChange={(event) => set({ signupMethod: event.target.value })} aria-label="Cadastro via">
            <option value="">Cadastro: todos</option>
            <option value="email">Cadastro normal (e-mail)</option>
            <option value="google">Cadastro com Google</option>
          </select>
        </div>
        <DataTable
          rows={query.data?.items ?? []}
          columns={columns}
          rowKey={(row) => row.id}
          rowHref={(row) => `/usuarios/${row.id}`}
          error={query.error}
          onRetry={() => void query.refetch()}
          loading={query.isLoading}
          sort={{ key: sort.key, order: sort.order }}
          onSort={sort.toggle}
          empty={values['q'] || values['status'] || values['emailVerified'] || values['platform'] || values['signupMethod'] ? <NoResults onClear={() => set({ q: null, status: null, emailVerified: null, platform: null, signupMethod: null })} /> : <Empty icon="users" title="Nenhuma conta ainda" />}
        />
        {query.data && (
          <Pagination
            page={query.data.page}
            pageSize={query.data.pageSize}
            total={query.data.total}
            onPage={(next) => set({ page: next }, { resetPage: false })}
            onPageSize={(size) => set({ pageSize: size })}
          />
        )}
      </Card>
    </div>
  );
}
