import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Funnel, HorizontalBars } from '../charts/charts';
import { Icon } from '../components/Icon';
import { Badge, Card, Chips, type Column, ConfirmDialog, DataTable, Empty, errorMessage, Field, isNotFound, KeyValue, NoResults, Notice, NumberInput, PageHeader, Pagination, QueryError, Skeleton, StatTile, Tabs, Time, useToast } from '../components/ui';
import { fmtNumber, fmtPercent } from '../lib/format';
import { useListParams, useUnsavedChanges } from '../lib/hooks';
import { PLATFORM_LABEL, type Tone } from '../lib/labels';

// ---------------------------------------------------------------------------
// Tipos e rótulos
// ---------------------------------------------------------------------------

type Audience =
  | { type: 'all' }
  | { type: 'signed_in' }
  | { type: 'anonymous' }
  | { type: 'subscription'; entitled: boolean }
  | { type: 'signed_in_free' }
  | { type: 'inactive'; days: number }
  | { type: 'app_version'; maxVersionCode: number }
  | { type: 'users'; emails: string[] }
  | { type: 'workspace'; workspaceId: string };

interface Stats {
  reachable: number;
  reachableSignedIn: number;
  reachableMuted: number;
  new7d: number;
  campaignsSent: number;
  targeted: number;
  accepted: number;
  delivered: number;
  opened: number;
  /** Contas que receberam campanhas na caixa de notificações (app e web). */
  inbox: number;
  inProgress: number;
  fcmConfigured: boolean;
  projectId: string | null;
}

interface Campaign {
  id: string;
  title: string;
  body: string;
  action: { screen?: string | null; url?: string | null };
  audience: Audience & { activeWithinDays?: number };
  audienceLabel: string;
  status: 'draft' | 'scheduled' | 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled';
  /** Hora marcada, quando a campanha foi agendada em vez de enviada na hora. */
  scheduledAt?: string | null;
  isTest: boolean;
  targeted: number;
  accepted: number;
  failed: number;
  delivered: number;
  opened: number;
  /** Contas que receberam a campanha na caixa de notificações; é como ela chega a quem usa só a web. */
  inboxCount: number;
  error: string | null;
  createdByEmail: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

interface Preview {
  total: number;
  signedIn: number;
  installs: number;
  users: number;
  /** Contas que receberão na caixa de notificações (com ou sem aparelho). */
  inboxUsers: number;
  versions: Array<{ version: string; count: number }>;
  label: string;
}

const STATUS: Record<Campaign['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Rascunho', tone: 'neutral' },
  scheduled: { label: 'Agendada', tone: 'warning' },
  queued: { label: 'Na fila', tone: 'info' },
  sending: { label: 'Enviando', tone: 'brand' },
  sent: { label: 'Enviada', tone: 'success' },
  failed: { label: 'Falhou', tone: 'error' },
  cancelled: { label: 'Cancelada', tone: 'warning' },
};

const SCREEN_LABEL: Record<string, string> = {
  main: 'Lista de produtos',
  history: 'Histórico',
  reports: 'Relatórios',
  analysis: 'Análise de estoque',
  account: 'Conta e sincronização',
  subscription: 'Assinatura',
  team: 'Equipe',
  import: 'Importar / exportar',
};

const FAILURE_LABEL: Record<string, string> = {
  unregistered: 'Token cancelado (app desinstalado ou dados limpos)',
  invalid: 'Token inválido',
  rate_limited: 'Cota do FCM excedida',
  unavailable: 'FCM indisponível no momento',
  error: 'Erro do FCM',
};

/** Situação de cada aparelho numa campanha. */
const DELIVERY_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'pendente', tone: 'neutral' },
  accepted: { label: 'aceita, sem confirmação', tone: 'neutral' },
  delivered: { label: 'entregue', tone: 'info' },
  opened: { label: 'aberta', tone: 'success' },
  failed: { label: 'falhou', tone: 'error' },
};

type AudienceKind = Audience['type'];

const AUDIENCE_OPTIONS: Array<{ key: AudienceKind; label: string; hint: string }> = [
  { key: 'all', label: 'Todos', hint: 'Aparelhos com ou sem conta; na caixa, todas as contas ativas.' },
  { key: 'signed_in', label: 'Com conta', hint: 'Aparelhos onde alguém fez login; na caixa, todas as contas ativas (inclui quem usa só a web).' },
  { key: 'anonymous', label: 'Sem conta', hint: 'Usam o app só no modo local. Só push: sem conta não há caixa.' },
  { key: 'signed_in_free', label: 'Com conta, sem assinatura', hint: 'Quem já se cadastrou e ainda não assina: o público do convite para assinar.' },
  { key: 'subscription', label: 'Por assinatura', hint: 'Com ou sem assinatura ativa. Sem assinatura aqui inclui quem nem conta tem.' },
  { key: 'inactive', label: 'Inativos', hint: 'Sem nenhuma atividade há N dias.' },
  { key: 'app_version', label: 'Versão antiga do app', hint: 'Para pedir atualização. Só push para esses aparelhos; a web não entra.' },
  { key: 'users', label: 'E-mails específicos', hint: 'Até 200 contas.' },
  { key: 'workspace', label: 'Uma empresa', hint: 'Todos os membros ativos.' },
];

function defaultAudience(kind: AudienceKind): Audience {
  switch (kind) {
    case 'subscription':
      return { type: 'subscription', entitled: false };
    case 'inactive':
      return { type: 'inactive', days: 30 };
    case 'app_version':
      return { type: 'app_version', maxVersionCode: 23 };
    case 'users':
      return { type: 'users', emails: [] };
    case 'workspace':
      return { type: 'workspace', workspaceId: '' };
    default:
      return { type: kind } as Audience;
  }
}

function audienceReady(audience: Audience): boolean {
  if (audience.type === 'users') return audience.emails.length > 0;
  if (audience.type === 'workspace') return /^[0-9a-f-]{36}$/i.test(audience.workspaceId);
  return true;
}

// ---------------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------------

export function NotificationsPage() {
  const { can } = useAuth();
  const { values, set, page, pageSize } = useListParams();
  const tab = (values['tab'] as 'campaigns' | 'compose') ?? 'campaigns';
  const navigate = useNavigate();

  const stats = useQuery({ queryKey: ['push', 'stats'], queryFn: () => api.get<Stats>('/push/stats'), refetchInterval: 30_000 });
  const campaigns = useQuery({
    queryKey: ['push', 'campaigns', values, page, pageSize],
    queryFn: () => api.get<Paginated<Campaign>>('/push/campaigns', { status: values['status'], includeTests: values['includeTests'], page, pageSize }),
    placeholderData: (previous) => previous,
    refetchInterval: tab === 'campaigns' ? 15_000 : false,
  });
  const s = stats.data;
  const deliveryRate = s && s.accepted > 0 ? s.delivered / s.accepted : null;
  const openRate = s && s.delivered > 0 ? s.opened / s.delivered : null;

  const filtered = Boolean(values['status']);

  const columns: Array<Column<Campaign>> = [
    { key: 'campaign', header: 'Campanha', render: (campaign) => <><div className="cell-main">{campaign.title}{campaign.isTest && <Badge tone="info" plain> teste</Badge>}</div><div className="cell-sub">{campaign.body}</div></> },
    { key: 'audience', header: 'Público', render: (campaign) => <span className="muted small">{campaign.audienceLabel}</span> },
    { key: 'status', header: 'Situação', render: (campaign) => <Badge tone={STATUS[campaign.status].tone}>{STATUS[campaign.status].label}</Badge> },
    { key: 'targeted', header: <span title="Aparelhos com push no público">Alvo</span>, numeric: true, render: (campaign) => fmtNumber(campaign.targeted) },
    { key: 'accepted', header: 'Aceitas', numeric: true, render: (campaign) => fmtNumber(campaign.accepted) },
    { key: 'delivered', header: 'Entregues', numeric: true, render: (campaign) => fmtNumber(campaign.delivered) },
    { key: 'opened', header: 'Abertas', numeric: true, render: (campaign) => <>{fmtNumber(campaign.opened)}{campaign.delivered > 0 && <span className="caption"> ({Math.round((campaign.opened / campaign.delivered) * 100)}%)</span>}</> },
    { key: 'inbox', header: <span title="Contas que receberam na caixa de notificações (app e web)">Caixa</span>, numeric: true, render: (campaign) => (campaign.status === 'sent' ? fmtNumber(campaign.inboxCount) : <span className="muted">—</span>) },
    { key: 'created', header: 'Criada', render: (campaign) => <><Time value={campaign.createdAt} /><div className="cell-sub">{campaign.createdByEmail}</div></> },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Notificações"
        subtitle={s?.projectId ? `Push no app Android (Firebase · projeto ${s.projectId}) e caixa de notificações no app e na web` : 'Push no app Android e caixa de notificações no app e na web'}
        actions={can('support') && tab !== 'compose' && <button type="button" className="btn btn--primary" onClick={() => set({ tab: 'compose' })}><Icon name="plus" /> Nova campanha</button>}
      />

      {s && !s.fcmConfigured && (
        <Notice tone="warning" title="Firebase não configurado">
          Falta a conta de serviço (a mesma do Google Play serve, com o papel “Firebase Cloud Messaging API Admin” e a API do FCM ativada no projeto). Sem ela nenhuma campanha é enviada — nem para a caixa de notificações da web.
        </Notice>
      )}
      {s && s.fcmConfigured && s.reachable === 0 && (
        <Notice tone="info" title="Nenhum aparelho registrado ainda">
          Os tokens chegam quando a versão do app com push registrado for publicada e aberta pelos usuários. Campanhas para públicos com conta já chegam pela caixa de notificações.
        </Notice>
      )}

      <QueryError query={stats} title="Não foi possível carregar os números" />
      <div className="grid grid--tiles">
        <StatTile label="Aparelhos alcançáveis" value={fmtNumber(s?.reachable)} foot={`${fmtNumber(s?.reachableSignedIn ?? 0)} com conta · ${fmtNumber(s?.reachableMuted ?? 0)} com notificações desligadas`} hint="Tokens válidos vistos nos últimos 90 dias." />
        <StatTile label="Novos aparelhos (7d)" value={fmtNumber(s?.new7d)} foot="tokens registrados na semana" />
        <StatTile label="Campanhas enviadas" value={fmtNumber(s?.campaignsSent)} foot={s?.inProgress ? `${fmtNumber(s.inProgress)} em andamento` : 'sem envio em andamento'} />
        <StatTile label="Taxa de entrega" value={deliveryRate === null ? '—' : fmtPercent(deliveryRate)} foot={`${fmtNumber(s?.delivered ?? 0)} entregues de ${fmtNumber(s?.accepted ?? 0)} aceitas pelo FCM`} hint="Entregue = o app confirmou que recebeu." />
        <StatTile label="Taxa de abertura" value={openRate === null ? '—' : fmtPercent(openRate)} foot={`${fmtNumber(s?.opened ?? 0)} abertas de ${fmtNumber(s?.delivered ?? 0)} entregues`} />
        <StatTile label="Na caixa de notificações" value={fmtNumber(s?.inbox)} foot="contas alcançadas pelas campanhas, no app e na web" hint="Toda campanha também é gravada na caixa de notificações das contas do público. A web não tem push: é por aqui que a campanha chega a quem usa só o navegador." />
      </div>

      <Tabs value={tab} onChange={(next) => set({ tab: next })} items={[{ key: 'campaigns', label: 'Campanhas', count: campaigns.data?.total }, { key: 'compose', label: 'Nova campanha' }]} />

      {tab === 'compose' ? (
        <Composer onDone={(id) => { set({ tab: 'campaigns' }); navigate(`/notificacoes/${id}`); }} />
      ) : (
        <Card flush>
          <div className="filters" style={{ padding: '14px 18px' }}>
            <select className="select select--sm" aria-label="Situação da campanha" value={values['status'] ?? ''} onChange={(event) => set({ status: event.target.value })}>
              <option value="">Todas as situações</option>
              {Object.entries(STATUS).map(([key, info]) => (
                <option key={key} value={key}>{info.label}</option>
              ))}
            </select>
            <label className="checkbox"><input type="checkbox" checked={values['includeTests'] === 'true'} onChange={(event) => set({ includeTests: event.target.checked ? 'true' : '' })} /> mostrar testes</label>
          </div>
          <DataTable
            rows={campaigns.data?.items ?? []}
            columns={columns}
            rowKey={(campaign) => campaign.id}
            rowHref={(campaign) => `/notificacoes/${campaign.id}`}
            loading={campaigns.isLoading}
            error={campaigns.error}
            onRetry={() => void campaigns.refetch()}
            empty={filtered ? <NoResults onClear={() => set({ status: null })} /> : <Empty icon="mail" title="Nenhuma campanha ainda">Crie a primeira em “Nova campanha”.</Empty>}
          />
          {campaigns.data && <Pagination page={campaigns.data.page} pageSize={campaigns.data.pageSize} total={campaigns.data.total} onPage={(next) => set({ page: next }, { resetPage: false })} />}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Composição
// ---------------------------------------------------------------------------

const COMPOSER_PARAMS = ['tab', 'editar'];

function Composer({ onDone, initial }: { onDone: (campaignId: string) => void; initial?: Campaign }) {
  const toast = useToast();
  const { admin } = useAuth();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [screen, setScreen] = useState(initial?.action.screen ?? '');
  const [url, setUrl] = useState(initial?.action.url ?? '');
  const [kind, setKind] = useState<AudienceKind>(initial?.audience.type ?? 'all');
  const [audience, setAudience] = useState<Audience>(initial ? (({ activeWithinDays: _a, ...rest }) => rest as Audience)(initial.audience) : { type: 'all' });
  const [activeWithinDays, setActiveWithinDays] = useState(initial?.audience.activeWithinDays ?? 90);
  const [emailsText, setEmailsText] = useState(initial?.audience.type === 'users' ? initial.audience.emails.join('\n') : '');
  const [testEmail, setTestEmail] = useState(admin?.email ?? '');
  const [confirm, setConfirm] = useState(false);

  const payload = useMemo(
    () => ({ title: title.trim(), body: body.trim(), action: { screen: screen || null, url: url.trim() || null }, audience, activeWithinDays }),
    [title, body, screen, url, audience, activeWithinDays],
  );
  const ready = payload.title.length > 0 && payload.body.length > 0 && audienceReady(audience) && (!url.trim() || /^https?:\/\//.test(url.trim()));

  /** Campanha já criada por esta tela: repetir depois de uma falha não cria outra. */
  const savedId = useRef<string | null>(initial?.id ?? null);
  const persist = async (): Promise<Campaign> => {
    const campaign = savedId.current ? await api.put<Campaign>(`/push/campaigns/${savedId.current}`, payload) : await api.post<Campaign>('/push/campaigns', payload);
    savedId.current = campaign.id;
    return campaign;
  };

  const preview = useQuery({
    queryKey: ['push', 'preview', audience, activeWithinDays],
    queryFn: () => api.post<Preview>('/push/audience/preview', { audience, activeWithinDays }),
    enabled: audienceReady(audience),
    placeholderData: (previous) => previous,
  });

  useEffect(() => {
    if (kind === 'users') {
      const emails = emailsText.split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter((item) => item.includes('@'));
      setAudience({ type: 'users', emails: [...new Set(emails)].slice(0, 200) });
    }
  }, [emailsText, kind]);

  const changeKind = (next: AudienceKind) => {
    setKind(next);
    setAudience(defaultAudience(next));
  };

  // Agendamento: vazio = enviar agora. O valor vem do navegador de quem
  // agenda, no fuso dele; a API recebe o instante absoluto.
  const [quando, setQuando] = useState('');
  // Trocar de aba ou cancelar a edição desmonta o formulário.
  const snapshot = JSON.stringify([payload, quando]);
  const [untouched] = useState(snapshot);
  const release = useUnsavedChanges(snapshot !== untouched, COMPOSER_PARAMS);
  const finish = (id: string) => {
    release();
    onDone(id);
  };
  const quandoData = quando ? new Date(quando) : null;
  const quandoValido = !quando || (!!quandoData && !Number.isNaN(quandoData.getTime()) && quandoData.getTime() > Date.now() + 60_000);

  const sendTest = useMutation({
    mutationFn: () => api.post<{ campaignId: string; targeted: number; accepted: number; failed: number }>('/push/test', { ...payload, email: testEmail.trim() }),
    onSuccess: (result) => toast.push(`Teste enviado: ${result.accepted} aparelho(s) aceito(s) pelo FCM${result.failed ? `, ${result.failed} falha(s)` : ''}.`, 'success'),
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  const saveDraft = useMutation({
    mutationFn: persist,
    onSuccess: (campaign) => {
      toast.push('Rascunho salvo.', 'success');
      finish(campaign.id);
    },
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  return (
    <div className="grid grid--2-1">
      <div className="stack">
        <Card title="Mensagem" subtitle="O que aparece na notificação do aparelho e na caixa de notificações">
          <div className="stack stack--tight">
            <label className="field">
              <span className="field__label">Título</span>
              <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder="Ex.: Relatórios em PDF ficaram melhores" />
              <span className="field__hint">{title.length}/80 · aparece em negrito; cabe uma linha.</span>
            </label>
            <label className="field">
              <span className="field__label">Mensagem</span>
              <textarea className="textarea" rows={3} value={body} onChange={(event) => setBody(event.target.value)} maxLength={500} placeholder="Ex.: Atualize o app para gerar relatórios por período e compartilhar direto no WhatsApp." />
              <span className="field__hint">{body.length}/500 · o Android mostra ~2 linhas fechado e o texto inteiro expandido.</span>
            </label>
            <div className="form-grid">
              <label className="field">
                <span className="field__label">Ao tocar, abrir</span>
                <select className="select" value={screen} onChange={(event) => setScreen(event.target.value)}>
                  <option value="">Tela inicial</option>
                  {Object.entries(SCREEN_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Ou abrir um link (opcional)</span>
                <input className="input" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" maxLength={500} />
                <span className="field__hint">Se preenchido, o link vale no lugar da tela.</span>
              </label>
            </div>
          </div>
        </Card>

        <Card title="Público" subtitle="Resolvido na hora do envio; a estimativa ao lado é de agora. O push vai para os aparelhos; a caixa, para as contas.">
          <div style={{ marginBottom: 12 }}>
            <Chips label="Público" value={kind} onChange={changeKind} items={AUDIENCE_OPTIONS} />
            <div className="field__hint" style={{ marginTop: 6 }}>{AUDIENCE_OPTIONS.find((option) => option.key === kind)?.hint}</div>
          </div>
          <div className="form-grid">
            {audience.type === 'subscription' && (
              <label className="field">
                <span className="field__label">Assinatura</span>
                <select className="select" value={audience.entitled ? 'yes' : 'no'} onChange={(event) => setAudience({ type: 'subscription', entitled: event.target.value === 'yes' })}>
                  <option value="no">Sem assinatura ativa (oportunidade de conversão)</option>
                  <option value="yes">Com assinatura ativa</option>
                </select>
              </label>
            )}
            {audience.type === 'inactive' && (
              <Field label="Sem atividade há (dias)" hint="De 3 a 365. Conta eventos do app, logins e sincronização.">
                <NumberInput min={3} max={365} value={audience.days} onChange={(days) => setAudience({ type: 'inactive', days })} />
              </Field>
            )}
            {audience.type === 'app_version' && (
              <Field label="versionCode até" hint="Aparelhos com essa versão ou mais antiga.">
                <NumberInput min={1} max={1_000_000} value={audience.maxVersionCode} onChange={(maxVersionCode) => setAudience({ type: 'app_version', maxVersionCode })} />
              </Field>
            )}
            {audience.type === 'users' && (
              <label className="field field--full">
                <span className="field__label">E-mails (um por linha ou separados por vírgula)</span>
                <textarea className="textarea" rows={3} value={emailsText} onChange={(event) => setEmailsText(event.target.value)} placeholder="cliente@exemplo.com.br" />
                <span className="field__hint">{audience.emails.length} e-mail(s) reconhecido(s).</span>
              </label>
            )}
            {audience.type === 'workspace' && (
              <label className="field field--full">
                <span className="field__label">ID da empresa</span>
                <input className="input" value={audience.workspaceId} onChange={(event) => setAudience({ type: 'workspace', workspaceId: event.target.value.trim() })} placeholder="uuid (copie na tela da empresa)" />
              </label>
            )}
            <Field label="Só aparelhos vistos nos últimos (dias)" hint="De 1 a 365. Evita gastar cota com tokens de aparelhos abandonados. Vale só para o push; a caixa de notificações não depende de aparelho.">
              <NumberInput min={1} max={365} value={activeWithinDays} onChange={setActiveWithinDays} />
            </Field>
          </div>
        </Card>

        <Notice tone="info" title="Push e caixa de notificações">
          A campanha sai por dois canais ao mesmo tempo. <strong>Push</strong>: só o app Android, nos aparelhos do público. <strong>Caixa de notificações</strong>: fica na conta de quem o público alcança e aparece no app e na web — é como a campanha chega a quem usa só a web, que não tem push. A caixa é sempre gravada (não há opção por campanha); públicos definidos pelo aparelho (“Sem conta”, “Versão antiga do app”) só entram na caixa de quem recebeu o push com conta.
        </Notice>
      </div>

      <div className="stack">
        <Card title="Prévia" subtitle="Como aparece no Android">
          <DevicePreview title={title || 'Título da notificação'} body={body || 'A mensagem aparece aqui. Escreva algo curto e direto.'} />
        </Card>
        <Card title="Alcance estimado">
          {!audienceReady(audience) ? (
            <span className="muted small">Complete o público para estimar.</span>
          ) : preview.data ? (
            <div className="stack stack--tight">
              <QueryError query={preview} />
              <div className="tile__value">{fmtNumber(preview.data.total)} <span className="muted" style={{ fontSize: 'var(--fs-supporting)', fontWeight: 500 }}>aparelho(s)</span></div>
              <div className="caption">{preview.data.label}</div>
              <div className="caption">{fmtNumber(preview.data.signedIn)} com conta · {fmtNumber(preview.data.users)} usuário(s) distinto(s)</div>
              <div><strong>{fmtNumber(preview.data.inboxUsers)}</strong> <span className="muted small">conta(s) pela caixa de notificações (app e web)</span></div>
              {preview.data.versions.length > 0 && <HorizontalBars items={preview.data.versions.map((item) => ({ label: `v${item.version}`, value: item.count }))} />}
            </div>
          ) : preview.error ? (
            <QueryError query={preview} title="Não foi possível estimar o alcance" />
          ) : (
            <Skeleton />
          )}
        </Card>
        <Card title="Enviar">
          <div className="stack stack--tight">
            <label className="field">
              <span className="field__label">Testar primeiro em um aparelho</span>
              <div className="row">
                <input className="input input--sm" value={testEmail} onChange={(event) => setTestEmail(event.target.value)} placeholder="e-mail de uma conta do app" style={{ flex: 1 }} />
                <button type="button" className="btn btn--ghost btn--sm" disabled={!ready || !testEmail.includes('@') || sendTest.isPending} onClick={() => sendTest.mutate()}>{sendTest.isPending ? 'Enviando…' : 'Enviar teste'}</button>
              </div>
              <span className="field__hint">Vai só para os aparelhos onde esse e-mail fez login (e para a caixa dessa conta); fica registrado como teste. Conta que usa só a web não tem aparelho para o teste.</span>
            </label>
            <hr className="divider" />
            <label className="field">
              <span className="field__label">Agendar para (opcional)</span>
              <div className="row">
                <input className="input input--sm" type="datetime-local" value={quando} onChange={(event) => setQuando(event.target.value)} style={{ flex: 1 }} />
                {quando && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuando('')}>Limpar</button>}
              </div>
              <span className="field__hint">
                {quando
                  ? quandoValido
                    ? `A campanha fica "Agendada" e sai sozinha em ${quandoData!.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. Dá para cancelar até lá. O público é resolvido na hora do envio.`
                    : 'Escolha um horário pelo menos um minuto no futuro.'
                  : 'Em branco, o envio começa na hora.'}
              </span>
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn--ghost" disabled={!ready || saveDraft.isPending} onClick={() => saveDraft.mutate()}>Salvar rascunho</button>
              <button type="button" className="btn btn--primary" disabled={!ready || !quandoValido || ((preview.data?.total ?? 0) === 0 && (preview.data?.inboxUsers ?? 0) === 0)} onClick={() => setConfirm(true)}>
                <Icon name={quando ? 'calendar' : 'zap'} /> {quando ? 'Agendar envio' : 'Enviar agora'}
              </button>
            </div>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={quando ? 'Agendar campanha' : 'Enviar campanha'}
        description={
          <>
            {quando
              ? <>Vai sair em <strong>{quandoData!.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</strong>, para quem estiver no público naquela hora — hoje seriam </>
              : <>Vai por push para </>}
            <strong>{fmtNumber(preview.data?.total ?? 0)} aparelho(s)</strong> ({preview.data?.label}) e a caixa de notificações de <strong>{fmtNumber(preview.data?.inboxUsers ?? 0)} conta(s)</strong>, no app e na web.{' '}
            {quando ? 'Até a hora marcada dá para cancelar.' : 'Depois de aceita pelo FCM ou gravada na caixa, a mensagem não pode ser retirada.'}
          </>
        }
        confirmLabel={quando ? 'Agendar' : 'Enviar para todos'}
        confirmWord={quando ? 'agendar' : 'enviar'}
        requireReason={false}
        onConfirm={async () => {
          const campaign = await persist();
          try {
            await api.post(`/push/campaigns/${campaign.id}/send`, quando ? { scheduledAt: quandoData!.toISOString() } : {});
          } catch (error) {
            throw new Error(`O rascunho foi salvo, mas o envio não foi confirmado. ${errorMessage(error)}`);
          }
          toast.push(quando ? 'Campanha agendada.' : 'Campanha na fila de envio.', 'success');
          finish(campaign.id);
        }}
      >
        <DevicePreview title={title} body={body} compact />
      </ConfirmDialog>
    </div>
  );
}

function DevicePreview({ title, body, compact }: { title: string; body: string; compact?: boolean }) {
  return (
    <div style={{ background: '#1f2937', borderRadius: 18, padding: compact ? 10 : 14 }}>
      <div style={{ background: '#fff', borderRadius: 14, padding: '12px 14px', display: 'flex', gap: 10 }}>
        <div style={{ width: 22, height: 22, borderRadius: 6, background: 'var(--brand)', flex: 'none', display: 'grid', placeItems: 'center' }}>
          <svg width="14" height="14" viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(32 34)"><polygon points="0,-16 16,-8 0,0 -16,-8" fill="#fff" /><polygon points="0,0 16,-8 16,10 0,18" fill="#fff" fillOpacity="0.82" /><polygon points="0,0 -16,-8 -16,10 0,18" fill="#fff" fillOpacity="0.64" /></g></svg>
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="caption" style={{ display: 'flex', justifyContent: 'space-between' }}><span>Estoque Simples</span><span>agora</span></div>
          <div style={{ fontWeight: 700, fontSize: 14, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', display: '-webkit-box', WebkitLineClamp: compact ? 2 : 6, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{body}</div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detalhe da campanha
// ---------------------------------------------------------------------------

export function CampaignDetailPage() {
  const { campaignId = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { values, set, page: deliveriesPage } = useListParams();
  // Na URL, sair da edição passa pela mesma pergunta de texto não salvo.
  const editing = values['editar'] === 'sim';
  const deliveryStatus = values['entrega'] ?? '';
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const queryKey = ['push', 'campaign', campaignId];
  const query = useQuery({
    queryKey,
    queryFn: () => api.get<Campaign & { failures: Array<{ error: string; count: number }>; timeline: Array<{ hour: string; delivered: number; opened: number }> }>(`/push/campaigns/${campaignId}`),
    refetchInterval: (data) => (data.state.data && ['queued', 'sending'].includes(data.state.data.status) ? 3_000 : false),
  });
  const deliveries = useQuery({
    queryKey: [...queryKey, 'deliveries', deliveriesPage, deliveryStatus],
    queryFn: () => api.get<Paginated<{ installId: string; userId: string | null; email: string | null; status: string; error: string | null; platform: string | null; appVersionCode: number | null; acceptedAt: string | null; deliveredAt: string | null; openedAt: string | null }>>(`/push/campaigns/${campaignId}/deliveries`, { page: deliveriesPage, pageSize: 50, status: deliveryStatus || undefined }),
    placeholderData: (previous) => previous,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ['push'] });
  };
  const campaign = query.data;

  if (query.isLoading) return <div className="page"><Skeleton lines={8} /></div>;
  if (!campaign) {
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Notificações', to: '/notificacoes' }]} title="Campanha" />
        {isNotFound(query.error) ? <Notice tone="error">Campanha não encontrada.</Notice> : <QueryError query={query} title="Não foi possível carregar a campanha" />}
      </div>
    );
  }

  if (editing && campaign.status === 'draft') {
    return (
      <div className="page">
        <PageHeader crumbs={[{ label: 'Notificações', to: '/notificacoes' }, { label: campaign.title }]} title="Editar rascunho" actions={<button type="button" className="btn btn--ghost" onClick={() => set({ editar: null })}>Cancelar</button>} />
        <Composer initial={campaign} onDone={() => { set({ editar: null }); refresh(); }} />
      </div>
    );
  }

  const status = STATUS[campaign.status];
  const steps = [
    { key: 'targeted', label: 'Alvo', count: campaign.targeted },
    { key: 'accepted', label: 'Aceitas pelo FCM', count: campaign.accepted },
    { key: 'delivered', label: 'Entregues no app', count: campaign.delivered },
    { key: 'opened', label: 'Abertas', count: campaign.opened },
  ].map((step, index, all) => ({
    ...step,
    event: step.key,
    ofFirst: all[0] && all[0].count > 0 ? step.count / all[0].count : null,
    ofPrevious: index > 0 && (all[index - 1]?.count ?? 0) > 0 ? step.count / (all[index - 1]?.count ?? 1) : null,
  }));

  return (
    <div className="page">
      <PageHeader
        crumbs={[{ label: 'Notificações', to: '/notificacoes' }, { label: campaign.title }]}
        title={<span className="row">{campaign.title} <Badge tone={status.tone}>{status.label}</Badge>{campaign.isTest && <Badge tone="info" plain>teste</Badge>}</span>}
        subtitle={<>{campaign.audienceLabel} · criada por {campaign.createdByEmail} <Time value={campaign.createdAt} /></>}
        actions={
          can('support') && (
            <div className="row">
              {campaign.status === 'draft' && <button type="button" className="btn btn--secondary" onClick={() => set({ editar: 'sim' })}><Icon name="edit" /> Editar e enviar</button>}
              {['scheduled', 'queued', 'sending'].includes(campaign.status) && <button type="button" className="btn btn--danger" onClick={() => setCancelOpen(true)}>Cancelar envio</button>}
              {(campaign.status === 'draft' || campaign.isTest) && <button type="button" className="btn btn--ghost" onClick={() => setDeleteOpen(true)}><Icon name="trash" /> Apagar</button>}
            </div>
          )
        }
      />

      <QueryError query={query} />
      {campaign.status === 'failed' && <Notice tone="error" title="O envio falhou">{campaign.error ?? 'Erro desconhecido.'}</Notice>}
      {campaign.status === 'sending' && <Notice tone="info">Envio em andamento; os números atualizam sozinhos.</Notice>}
      {campaign.status === 'scheduled' && campaign.scheduledAt && (
        <Notice tone="warning" title="Agendada">
          Sai sozinha em <strong>{new Date(campaign.scheduledAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</strong>. O público é resolvido na hora do envio, então ainda pode mudar até lá.
        </Notice>
      )}

      <div className="grid grid--2-1">
        <Card title="Funil de entrega (push)" subtitle="Aceita = o FCM recebeu; entregue e aberta = o app reportou. A caixa de notificações não entra neste funil.">
          <Funnel steps={steps} />
          {campaign.failed > 0 && (
            <div style={{ marginTop: 16 }}>
              <div className="caption" style={{ marginBottom: 6 }}>{fmtNumber(campaign.failed)} falha(s) por motivo</div>
              <HorizontalBars items={campaign.failures.map((item) => ({ label: FAILURE_LABEL[item.error] ?? item.error, value: item.count }))} color="var(--series-2)" />
            </div>
          )}
        </Card>
        <div className="stack">
          <Card title="Mensagem">
            <DevicePreview title={campaign.title} body={campaign.body} />
            <div style={{ marginTop: 12 }}>
              <KeyValue
                items={[
                  { label: 'Ao tocar', value: campaign.action.url ? <a href={campaign.action.url} target="_blank" rel="noreferrer">{campaign.action.url}</a> : (SCREEN_LABEL[campaign.action.screen ?? ''] ?? 'Tela inicial') },
                  {
                    label: 'Caixa de notificações',
                    value: campaign.status === 'sent'
                      ? <span title="Contas que receberam a campanha na caixa, no app e na web. Inclui quem usa só a web, que não tem push.">{fmtNumber(campaign.inboxCount)} conta(s)</span>
                      : <span className="muted">gravada ao concluir o envio</span>,
                  },
                  { label: 'Início', value: <Time value={campaign.startedAt} relative={false} /> },
                  { label: 'Conclusão', value: <Time value={campaign.completedAt} relative={false} /> },
                ]}
              />
            </div>
          </Card>
          {campaign.timeline.length > 0 && (
            <Card title="Entregas por hora" subtitle="Quando os aparelhos receberam e abriram">
              <HorizontalBars items={campaign.timeline.slice(-12).map((item) => ({ label: item.hour.slice(5), value: item.delivered, hint: `${item.opened} aberta(s)` }))} />
            </Card>
          )}
        </div>
      </div>

      <Card
        title="Aparelhos"
        subtitle="Uma linha por token de push; quem recebeu só pela caixa de notificações não aparece aqui"
        flush
        actions={
          <select className="select select--sm" aria-label="Situação dos aparelhos" value={deliveryStatus} onChange={(event) => set({ entrega: event.target.value })}>
            <option value="">Todos</option>
            <option value="opened">Abertas</option>
            <option value="delivered">Entregues</option>
            <option value="accepted">Aceitas (sem confirmação)</option>
            <option value="failed">Falhas</option>
            <option value="pending">Pendentes</option>
          </select>
        }
      >
        {deliveries.data && deliveries.error && <div className="table-alert"><QueryError query={deliveries} /></div>}
        <div className="table-wrap">
          <table className="table table--compact">
            <thead><tr><th>Conta</th><th>Instalação</th><th>App</th><th>Situação</th><th>Aceita</th><th>Entregue</th><th>Aberta</th></tr></thead>
            <tbody>
              {deliveries.isLoading ? (
                <tr><td colSpan={7}><Skeleton /></td></tr>
              ) : !deliveries.data ? (
                <tr><td colSpan={7}><QueryError query={deliveries} title="Não foi possível carregar os aparelhos" /></td></tr>
              ) : deliveryStatus && deliveries.data.items.length === 0 ? (
                <tr><td colSpan={7}><NoResults onClear={() => set({ entrega: null })} /></td></tr>
              ) : (deliveries.data?.items.length ?? 0) === 0 ? (
                <tr><td colSpan={7}><Empty icon="phone" title="Nenhum aparelho nesta lista" /></td></tr>
              ) : (
                deliveries.data?.items.map((item) => (
                  <tr key={`${item.installId}-${item.status}`}>
                    <td>{item.email ? <Link to={`/usuarios/${item.userId}`}>{item.email}</Link> : <span className="muted">sem conta</span>}</td>
                    <td className="mono small">{item.installId.slice(0, 8)}</td>
                    <td className="muted">{item.platform ? PLATFORM_LABEL[item.platform] ?? item.platform : '—'}{item.appVersionCode ? ` v${item.appVersionCode}` : ''}</td>
                    <td>
                      <Badge tone={DELIVERY_STATUS[item.status]?.tone ?? 'neutral'}>{DELIVERY_STATUS[item.status]?.label ?? item.status}</Badge>
                      {item.error && <div className="caption">{FAILURE_LABEL[item.error] ?? item.error}</div>}
                    </td>
                    <td><Time value={item.acceptedAt} /></td>
                    <td><Time value={item.deliveredAt} /></td>
                    <td><Time value={item.openedAt} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {deliveries.data && <Pagination page={deliveries.data.page} pageSize={deliveries.data.pageSize} total={deliveries.data.total} onPage={(next) => set({ page: next })} />}
      </Card>

      <ConfirmDialog open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancelar envio" description="Os aparelhos que ainda não receberam ficam de fora; o que o FCM já aceitou não pode ser retirado." confirmLabel="Cancelar envio" danger requireReason={false} onConfirm={async () => { await api.post(`/push/campaigns/${campaignId}/cancel`); toast.push('Envio cancelado.'); refresh(); }} />
      <ConfirmDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Apagar campanha" confirmLabel="Apagar" danger requireReason={false} onConfirm={async () => { await api.delete(`/push/campaigns/${campaignId}`); toast.push('Campanha apagada.'); navigate('/notificacoes'); }} />
    </div>
  );
}
