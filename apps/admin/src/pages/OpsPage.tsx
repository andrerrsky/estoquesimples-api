import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { api, type Paginated } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Badge, Card, ConfirmDialog, Details, Empty, errorMessage, Field, fieldError, KeyValue, Notice, NumberInput, PageHeader, Pagination, Props, QueryError, Skeleton, StatTile, Time, useToast } from '../components/ui';
import { fmtDuration, fmtNumber } from '../lib/format';
import { useListParams } from '../lib/hooks';
import { JOB_KIND, JOB_STATUS } from '../lib/labels';

interface OpsStatus {
  generatedAt: string;
  snapshot: Record<string, number>;
  alerts: Array<{ nome: string; detalhe: string }>;
  environment: Record<string, string | number | boolean>;
  sync: { enabled: boolean; minAppVersionCode: number; source: string; updatedAt: string | null };
  appVersion: { latestVersionCode: number; minRequiredVersionCode: number; message: string | null; updatedAt: string | null };
  backup: { verifiedAt: string | null; hoursSince: number | null; withinLimit: boolean; maxAgeHours: number; details: Record<string, unknown> };
  migrations: Array<{ version: number; name: string; applied: boolean; reversible: boolean }>;
  jobKinds: Array<{ kind: string; pending: number; failed: number; completed24h: number; lastCompletedAt: string | null; lastError: string | null }>;
}

interface Job {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  uniqueKey: string | null;
  runAt: string;
  attempts: number;
  maxAttempts: number;
  lockedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  lastError: string | null;
  progress: string | null;
  progressAt: string | null;
  dismissedAt: string | null;
  dismissedBy: string | null;
  createdAt: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'dismissed';
}

const ALERT_LABEL: Record<string, string> = {
  jobs_falhos: 'Tarefas falharam',
  fila_atrasada: 'Fila de tarefas atrasada',
  assinaturas_sem_verificacao: 'Assinaturas sem verificação',
  conflitos_esquecidos: 'Conflitos esquecidos',
};

/** Só evita erro de digitação grosseiro; quem valida é a API. */
const MAX_VERSION_CODE = 1_000_000;

export function OpsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [syncDialog, setSyncDialog] = useState(false);
  const [syncDraft, setSyncDraft] = useState({ enabled: true, minAppVersionCode: 0 });
  const [versionDialog, setVersionDialog] = useState(false);
  const [versionDraft, setVersionDraft] = useState({ latestVersionCode: 0, minRequiredVersionCode: 0, message: '' });

  const status = useQuery({ queryKey: ['ops', 'status'], queryFn: () => api.get<OpsStatus>('/ops/status'), refetchInterval: 60_000 });
  const data = status.data;
  const s = data?.snapshot ?? {};
  /** No lugar do conteúdo enquanto não há dados; o aviso do topo explica a falha. */
  const waiting = status.error ? <div className="muted">Sem dados agora.</div> : <Skeleton />;

  const openSync = () => {
    if (!data) return;
    setSyncDraft({ enabled: data.sync.enabled, minAppVersionCode: data.sync.minAppVersionCode });
    setSyncDialog(true);
  };

  const openVersion = () => {
    if (!data) return;
    setVersionDraft({
      latestVersionCode: data.appVersion.latestVersionCode,
      minRequiredVersionCode: data.appVersion.minRequiredVersionCode,
      message: data.appVersion.message ?? '',
    });
    setVersionDialog(true);
  };

  return (
    <div className="page">
      <PageHeader
        title="Operação"
        subtitle={data ? <>Atualizado <Time value={data.generatedAt} /> · API {String(data.environment['nodeEnv'])} v{String(data.environment['version'])} no ar há {fmtDuration(Number(data.environment['uptimeSeconds']))}</> : 'Estado da API e da fila de tarefas'}
        actions={<button type="button" className="btn btn--ghost" onClick={() => void status.refetch()} disabled={status.isFetching}><Icon name="refresh" /> {status.isFetching ? 'Atualizando…' : 'Atualizar'}</button>}
      />

      <QueryError query={status} title="Não foi possível carregar o estado da operação" />
      {data && data.alerts.length === 0 && <Notice tone="success" title="Sem alertas">Fila, assinaturas e conflitos dentro do esperado.</Notice>}
      {data?.alerts.map((alert) => (
        <Notice key={alert.nome} tone="warning" title={ALERT_LABEL[alert.nome] ?? alert.nome}>{alert.detalhe}</Notice>
      ))}

      {(data || !status.error) && <div className="grid grid--tiles">
        <StatTile label="Tarefas na fila" value={fmtNumber(s['jobsPendentes'])} foot={`${fmtNumber(s['jobsAtrasados'] ?? 0)} atrasadas`} tone={(s['jobsAtrasados'] ?? 0) > 20 ? 'alert' : undefined} />
        <StatTile label="Tarefas falhas" value={fmtNumber(s['jobsFalhos'])} foot="esgotaram as tentativas" tone={(s['jobsFalhos'] ?? 0) > 0 ? 'alert' : undefined} />
        <StatTile label="Conflitos pendentes" value={fmtNumber(s['conflitosPendentes'])} foot={`${fmtNumber(s['conflitosAntigos'] ?? 0)} há mais de 7 dias`} tone={(s['conflitosAntigos'] ?? 0) > 0 ? 'alert' : undefined} />
        <StatTile label="Assinaturas sem verificação" value={fmtNumber(s['assinaturasDesatualizadas'])} foot="ativas (Google Play ou web), sem confirmação há 48h" tone={(s['assinaturasDesatualizadas'] ?? 0) > 0 ? 'alert' : undefined} />
        <StatTile label="Aparelhos ativos (7d)" value={fmtNumber(s['dispositivosAtivos7d'])} foot={`${fmtNumber(s['operacoesSync24h'] ?? 0)} operações de sync em 24h`} />
      </div>}

      <div className="grid grid--2">
        <Card
          title="Sincronização"
          subtitle="Interruptor de emergência: vale em segundos, sem deploy nem nova versão do app"
          actions={can('owner') && data && <button type="button" className="btn btn--secondary btn--sm" onClick={openSync}>Alterar</button>}
        >
          {data ? (
            <KeyValue
              items={[
                { label: 'Situação', value: data.sync.enabled ? <Badge tone="success">ligada</Badge> : <Badge tone="error">desligada</Badge> },
                { label: 'Versão mínima do app', value: data.sync.minAppVersionCode === 0 ? 'qualquer' : `versionCode ≥ ${data.sync.minAppVersionCode}` },
                { label: 'Origem', value: data.sync.source === 'banco' ? <>configuração gravada pelo painel/ops <Time value={data.sync.updatedAt} /></> : 'variável de ambiente' },
                { label: 'Protocolo', value: `v${String(data.environment['syncProtocolVersion'])} (mínimo aceito v${String(data.environment['syncMinSupportedProtocol'])})` },
              ]}
            />
          ) : (
            waiting
          )}
          <p className="caption" style={{ marginTop: 12 }}>Desligada, o app continua funcionando no aparelho e acumula as alterações; nada é perdido.</p>
        </Card>
        <Card
          title="Versões do app Android"
          subtitle="O que os aparelhos recebem em /v1/config: o aviso de versão nova e o bloqueio"
          actions={can('owner') && data && <button type="button" className="btn btn--secondary btn--sm" onClick={openVersion}>Alterar</button>}
        >
          {data ? (
            <KeyValue
              items={[
                {
                  label: 'Versão mais nova',
                  value:
                    data.appVersion.latestVersionCode === 0 ? (
                      <Badge tone="warning">não informada</Badge>
                    ) : (
                      `versionCode ${data.appVersion.latestVersionCode}`
                    ),
                },
                {
                  label: 'Versão obrigatória',
                  value:
                    data.appVersion.minRequiredVersionCode === 0
                      ? 'ninguém é bloqueado'
                      : `abaixo de ${data.appVersion.minRequiredVersionCode} o app para`,
                },
                { label: 'Recado no bloqueio', value: data.appVersion.message ?? '—' },
                { label: 'Atualizado', value: data.appVersion.updatedAt ? <Time value={data.appVersion.updatedAt} /> : 'nunca' },
              ]}
            />
          ) : (
            waiting
          )}
          <p className="caption" style={{ marginTop: 12 }}>
            Sem a versão mais nova informada, o app não avisa ninguém de que saiu atualização — ele só saberia pela
            Play Store. Informe o versionCode logo depois de a versão ser aprovada.
          </p>
        </Card>
        <Card title="Ambiente">
          {data ? (
            <KeyValue
              items={[
                { label: 'Google Play (app)', value: data.environment['playConfigured'] ? <Badge tone="success">configurado</Badge> : <Badge tone="warning">sem conta de serviço</Badge> },
                {
                  label: 'Asaas (web)',
                  value: data.environment['asaasConfigured']
                    ? <Badge tone={data.environment['asaasEnvironment'] === 'production' ? 'success' : 'info'}>{data.environment['asaasEnvironment'] === 'production' ? 'configurado · produção' : 'configurado · sandbox'}</Badge>
                    : <Badge tone="warning">sem chave: checkout da web desligado</Badge>,
                },
                { label: 'E-mail', value: String(data.environment['emailProvider']) },
                { label: 'Fila de tarefas', value: data.environment['jobsEnabled'] ? 'ligada nesta instância' : <Badge tone="warning">desligada nesta instância</Badge> },
                { label: 'Token de operação', value: data.environment['opsTokenConfigured'] ? 'configurado (/metrics, /ops)' : <Badge tone="warning">ausente: /metrics responde 404</Badge> },
                { label: 'Retenção de eventos', value: `${String(data.environment['analyticsRetentionDays'])} dias` },
                { label: 'Backup verificado', value: data.backup.verifiedAt ? <>{data.backup.withinLimit ? <Badge tone="success">em dia</Badge> : <Badge tone="error">vencido</Badge>} há {data.backup.hoursSince}h (limite {data.backup.maxAgeHours}h)</> : <Badge tone="warning">nunca verificado</Badge> },
              ]}
            />
          ) : (
            waiting
          )}
          {data && Object.keys(data.backup.details).length > 0 && (
            <div style={{ marginTop: 10 }}>
              <Details summary="detalhes do último exercício de restauração"><Props value={data.backup.details} /></Details>
            </div>
          )}
        </Card>
      </div>

      <StorageTestCard />

      <Card title="Tarefas por tipo" subtitle="Rotinas periódicas da API">
        {data ? (
          <div className="table-wrap">
            <table className="table table--compact">
              <thead><tr><th>Tarefa</th><th className="num">Na fila</th><th className="num">Falhas</th><th className="num">Concluídas 24h</th><th>Última conclusão</th><th>Último erro</th></tr></thead>
              <tbody>
                {data.jobKinds.map((kind) => (
                  <tr key={kind.kind}>
                    <td><div className="cell-main">{JOB_KIND[kind.kind] ?? kind.kind}</div><div className="cell-sub"><code>{kind.kind}</code></div></td>
                    <td className="num">{fmtNumber(kind.pending)}</td>
                    <td className="num" style={{ color: kind.failed > 0 ? 'var(--error)' : undefined }}>{fmtNumber(kind.failed)}</td>
                    <td className="num">{fmtNumber(kind.completed24h)}</td>
                    <td><Time value={kind.lastCompletedAt} /></td>
                    <td className="muted small" style={{ maxWidth: 360 }}>{kind.lastError ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          waiting
        )}
      </Card>

      <JobsCard />

      <Card title="Migrations" subtitle="Schema aplicado neste banco">
        {data ? (
          <div className="row">
            {data.migrations.map((migration) => (
              <Badge key={migration.version} tone={migration.applied ? 'success' : 'warning'} plain>
                {String(migration.version).padStart(4, '0')}_{migration.name}{!migration.reversible && ' (irreversível)'}
              </Badge>
            ))}
          </div>
        ) : (
          waiting
        )}
      </Card>

      <ConfirmDialog
        open={versionDialog}
        onClose={() => setVersionDialog(false)}
        title="Versões do app Android"
        description="A versão mais nova só mostra um aviso dispensável no app. A obrigatória trava quem estiver abaixo dela."
        confirmLabel="Aplicar"
        danger={versionDraft.minRequiredVersionCode > 0}
        confirmWord={versionDraft.minRequiredVersionCode > 0 ? 'bloquear' : undefined}
        fields={['latestVersionCode', 'minRequiredVersionCode', 'message']}
        dirty={Boolean(data) && (versionDraft.latestVersionCode !== data?.appVersion.latestVersionCode || versionDraft.minRequiredVersionCode !== data?.appVersion.minRequiredVersionCode || versionDraft.message !== (data?.appVersion.message ?? ''))}
        onConfirm={async (reason) => {
          await api.put('/ops/app-version', {
            latestVersionCode: versionDraft.latestVersionCode,
            minRequiredVersionCode: versionDraft.minRequiredVersionCode,
            message: versionDraft.message.trim() ? versionDraft.message.trim() : null,
            reason,
          });
          toast.push('Versões do app aplicadas.', 'success');
          void queryClient.invalidateQueries({ queryKey: ['ops'] });
        }}
      >
        {(error) => (
          <>
            <Field label="Versão mais nova na loja (versionCode; 0 = não avisar)" error={fieldError(error, 'latestVersionCode')}>
              <NumberInput min={0} max={MAX_VERSION_CODE} value={versionDraft.latestVersionCode} onChange={(latestVersionCode) => setVersionDraft((draft) => ({ ...draft, latestVersionCode }))} />
            </Field>
            <Field label="Versão obrigatória (versionCode; 0 = não bloquear)" error={fieldError(error, 'minRequiredVersionCode')}>
              <NumberInput min={0} max={MAX_VERSION_CODE} value={versionDraft.minRequiredVersionCode} onChange={(minRequiredVersionCode) => setVersionDraft((draft) => ({ ...draft, minRequiredVersionCode }))} />
            </Field>
            <Field label="Recado na tela de bloqueio (opcional)" error={fieldError(error, 'message')}>
              <input className="input" maxLength={300} value={versionDraft.message} onChange={(event) => setVersionDraft((draft) => ({ ...draft, message: event.target.value }))} />
            </Field>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={syncDialog}
        onClose={() => setSyncDialog(false)}
        title="Alterar sincronização"
        description="Vale para todos os aparelhos imediatamente. Use para incidentes ou para liberar uma versão nova aos poucos."
        confirmLabel="Aplicar"
        danger={!syncDraft.enabled}
        confirmWord={syncDraft.enabled ? undefined : 'desligar'}
        fields={['minAppVersionCode']}
        dirty={Boolean(data) && (syncDraft.enabled !== data?.sync.enabled || syncDraft.minAppVersionCode !== data?.sync.minAppVersionCode)}
        onConfirm={async (reason) => {
          await api.put('/ops/sync', { ...syncDraft, reason });
          toast.push('Configuração de sincronização aplicada.', 'success');
          void queryClient.invalidateQueries({ queryKey: ['ops'] });
        }}
      >
        {(error) => (
          <>
            <label className="checkbox"><input type="checkbox" checked={syncDraft.enabled} onChange={(event) => setSyncDraft((draft) => ({ ...draft, enabled: event.target.checked }))} /> sincronização ligada</label>
            <Field label="Versão mínima do app (versionCode; 0 = qualquer)" error={fieldError(error, 'minAppVersionCode')}>
              <NumberInput min={0} max={MAX_VERSION_CODE} value={syncDraft.minAppVersionCode} onChange={(minAppVersionCode) => setSyncDraft((draft) => ({ ...draft, minAppVersionCode }))} />
            </Field>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** Quanto tempo uma tarefa está rodando, para a pessoa ver que ela não travou. */
function elapsedSince(iso: string | null): string {
  if (!iso) return '';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return fmtDuration(seconds);
}

/**
 * O que está rodando neste instante (IA escrevendo um post, coleta de
 * avaliações…), com o passo informado pela própria tarefa. Consulta a cada
 * 5 s enquanto a tela está aberta; some quando não há nada em execução.
 */
function RunningNow() {
  const query = useQuery({
    queryKey: ['ops', 'jobs', 'running'],
    queryFn: () => api.get<Paginated<Job>>('/ops/jobs', { status: 'running', page: 1, pageSize: 10 }),
    refetchInterval: 5_000,
  });
  const items = query.data?.items ?? [];
  if (query.error && !query.data) return <QueryError query={query} title="Não foi possível ver o que está rodando" />;
  if (items.length === 0) return null;
  return (
    <Notice tone="info" title={items.length === 1 ? 'Uma tarefa em execução agora' : `${items.length} tarefas em execução agora`}>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {items.map((job) => (
          <li key={job.id}>
            <strong>{JOB_KIND[job.kind] ?? job.kind}</strong> · começou há {elapsedSince(job.lockedAt)} · tentativa {job.attempts}/{job.maxAttempts}
            {job.progress ? <> · <em>{job.progress}</em> (há {elapsedSince(job.progressAt)})</> : ' · sem passo informado'}
            {' '}· <Link to={`/operacao/tarefas/${job.id}`}>Acompanhar o log</Link>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function JobsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { values, set, page } = useListParams();
  const choice = values['fila'] ?? 'failed';
  const filter = choice === 'todas' ? '' : choice;
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [dismissId, setDismissId] = useState<string | null>(null);
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ['ops', 'jobs', filter, page],
    queryFn: () => api.get<Paginated<Job>>('/ops/jobs', { status: filter || undefined, page, pageSize: 25 }),
    placeholderData: (previous) => previous,
    // Em execução: a lista muda a cada passo, então acompanha de perto.
    refetchInterval: filter === 'running' ? 5_000 : 30_000,
  });

  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/ops/jobs/${id}/retry`),
    onSuccess: (_result, id) => {
      toast.push('Tarefa recolocada na fila. Acompanhe o log aqui.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['ops'] });
      navigate(`/operacao/tarefas/${id}`);
    },
    onError: (error) => toast.push(errorMessage(error), 'error'),
  });

  return (
    <Card
      title="Fila de tarefas"
      subtitle="Uma tabela no Postgres consumida com SKIP LOCKED; retentativas com backoff"
      flush
      actions={
        <select className="select select--sm" aria-label="Situação das tarefas" value={choice} onChange={(event) => set({ fila: event.target.value === 'failed' ? null : event.target.value })}>
          <option value="failed">Falhas</option>
          <option value="running">Em execução</option>
          <option value="pending">Na fila</option>
          <option value="completed">Concluídas</option>
          <option value="dismissed">Descartadas</option>
          <option value="todas">Todas</option>
        </select>
      }
    >
      <div style={{ padding: '12px 18px 0' }}><RunningNow /></div>
      {query.data && query.error && <div className="table-alert"><QueryError query={query} /></div>}
      <div className="table-wrap">
        <table className="table table--compact">
          <thead><tr><th>Tarefa</th><th>Situação</th><th className="num">Tentativas</th><th>Agendada</th><th>Terminou</th><th>Erro</th><th></th></tr></thead>
          <tbody>
            {query.isLoading ? (
              <tr><td colSpan={7}><Skeleton /></td></tr>
            ) : !query.data ? (
              <tr><td colSpan={7}><QueryError query={query} title="Não foi possível carregar as tarefas" /></td></tr>
            ) : (query.data?.items.length ?? 0) === 0 ? (
              <tr><td colSpan={7}><Empty icon="check" title="Nenhuma tarefa nesta lista" /></td></tr>
            ) : (
              query.data?.items.map((job) => (
                <tr key={job.id}>
                  <td><Link to={`/operacao/tarefas/${job.id}`} className="job-link" title="Abrir a execução com o log"><div className="cell-main">{JOB_KIND[job.kind] ?? job.kind}</div>{job.uniqueKey && <div className="cell-sub mono">{job.uniqueKey}</div>}</Link></td>
                  <td>
                    <Badge tone={JOB_STATUS[job.status]?.tone}>{JOB_STATUS[job.status]?.label}</Badge>
                    {job.status === 'running' && <div className="cell-sub">{job.progress ?? 'rodando'} · há {elapsedSince(job.progressAt ?? job.lockedAt)}</div>}
                    {job.status === 'dismissed' && <div className="cell-sub">por {job.dismissedBy ?? '—'} · <Time value={job.dismissedAt} /></div>}
                  </td>
                  <td className="num">{job.attempts}/{job.maxAttempts}</td>
                  <td><Time value={job.runAt} /></td>
                  <td><Time value={job.completedAt ?? job.failedAt} /></td>
                  <td className="muted small" style={{ maxWidth: 320 }}>{job.lastError ?? '—'}</td>
                  <td className="nowrap">
                    <Link to={`/operacao/tarefas/${job.id}`} className="btn btn--ghost btn--sm">Log</Link>
                    {can('support') && (job.status === 'failed' || job.status === 'dismissed') && <button type="button" className="btn btn--ghost btn--sm" onClick={() => retry.mutate(job.id)} disabled={retry.isPending}>{retry.isPending && retry.variables === job.id ? 'Recolocando…' : 'Repetir'}</button>}
                    {can('support') && job.status === 'failed' && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDismissId(job.id)}>Ignorar</button>}
                    {can('support') && job.status === 'pending' && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCancelId(job.id)}>Cancelar</button>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {query.data && <Pagination page={query.data.page} pageSize={query.data.pageSize} total={query.data.total} onPage={(next) => set({ page: next })} />}
      <ConfirmDialog
        open={cancelId !== null}
        onClose={() => setCancelId(null)}
        title="Cancelar tarefa"
        description="A tarefa é marcada como falha e não roda. Rotinas periódicas se reagendam sozinhas na próxima execução."
        confirmLabel="Cancelar tarefa"
        danger
        onConfirm={async (reason) => {
          if (!cancelId) return;
          await api.post(`/ops/jobs/${cancelId}/cancel`, { reason });
          toast.push('Tarefa cancelada.', 'success');
          void queryClient.invalidateQueries({ queryKey: ['ops'] });
        }}
      />
      <ConfirmDialog
        open={dismissId !== null}
        onClose={() => setDismissId(null)}
        title="Ignorar tarefa falha"
        description="A tarefa sai da lista de falhas e do alerta, sem ser repetida. O motivo fica na auditoria e no log do servidor; dá para repetir depois pelo filtro Descartadas."
        confirmLabel="Ignorar"
        onConfirm={async (reason) => {
          if (!dismissId) return;
          await api.post(`/ops/jobs/${dismissId}/dismiss`, { reason });
          toast.push('Tarefa descartada.', 'success');
          void queryClient.invalidateQueries({ queryKey: ['ops'] });
        }}
      />
    </Card>
  );
}

interface StorageTest {
  ok: boolean;
  message: string;
  config: Record<string, unknown> & { espacosNasVariaveis?: string[] };
  steps: Array<{ step: string; ok: boolean; ms: number; error?: string }>;
}

/** Grava, lê e apaga um objeto de teste no bucket das fotos: diz na hora se a configuração do Railway está certa. */
function StorageTestCard() {
  const { can } = useAuth();
  const [result, setResult] = useState<StorageTest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<StorageTest>('/ops/storage/test'));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const { espacosNasVariaveis, ...config } = result?.config ?? {};
  return (
    <Card
      title="Armazenamento de fotos"
      subtitle="Bucket S3 das fotos de produto e dos logotipos"
      actions={can('support') ? <button type="button" className="btn btn--secondary btn--sm" onClick={() => void run()} disabled={busy}>{busy ? 'Testando…' : 'Testar agora'}</button> : undefined}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!result && !error && <p className="muted">Grava, lê e apaga um arquivo de teste e mostra a configuração em uso (sem revelar a chave secreta).</p>}
      {result && (
        <div className="stack" style={{ gap: 12 }}>
          <Notice tone={result.ok ? 'success' : 'error'}>{result.message}</Notice>
          {result.steps.length > 0 && (
            <ul className="stack" style={{ gap: 6, margin: 0, paddingLeft: 0, listStyle: 'none' }}>
              {result.steps.map((step) => (
                <li key={step.step}>
                  <Badge tone={step.ok ? 'success' : 'error'}>{step.step}</Badge> <span className="muted small">{step.ms} ms</span>
                  {step.error && <div className="mono small" style={{ marginTop: 4, overflowWrap: 'anywhere' }}>{step.error}</div>}
                </li>
              ))}
            </ul>
          )}
          {(espacosNasVariaveis?.length ?? 0) > 0 && (
            <Notice tone="warning">Há espaço ou quebra de linha no valor de {espacosNasVariaveis!.join(', ')} no Railway. A API já ignora, mas vale corrigir lá.</Notice>
          )}
          <KeyValue items={Object.entries(config).map(([label, value]) => ({ label, value: value === null || value === undefined ? '—' : String(value) }))} />
        </div>
      )}
    </Card>
  );
}
