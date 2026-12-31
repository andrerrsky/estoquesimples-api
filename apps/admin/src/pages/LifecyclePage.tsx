import { useQuery } from '@tanstack/react-query';

import { api, type Paginated } from '../api/client';
import { Badge, Card, type Column, DataTable, Empty, PageHeader, Pagination, QueryError, StatTile, Tabs, Time, Waiting } from '../components/ui';
import { fmtNumber } from '../lib/format';
import { useListParams } from '../lib/hooks';

interface KindRow {
  kind: string;
  label: string;
  total: number;
  sent: number;
  dry_run: number;
  failed: number;
  delivered: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  complained: number;
  activated_3d: number;
  returned_3d: number;
}

interface Summary {
  mode: 'off' | 'dry_run' | 'send';
  webhookConfigured: boolean;
  tracking?: { delivered: number; opened: number; clicked: number; likelyOff: boolean };
  limits: { lifecycleDaily: number; totalDaily: number };
  today: { total: number; lifecycle: number };
  kinds: KindRow[];
}

interface EmailRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  kind: string;
  label: string;
  status: 'sent' | 'dry_run' | 'failed';
  error: string | null;
  createdAt: string;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  unsubscribedAt: string | null;
  bouncedAt: string | null;
  complainedAt: string | null;
}

interface Template {
  kind: string;
  label: string;
  subject: string;
  text: string;
}

const MODE_LABEL: Record<Summary['mode'], { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  send: { label: 'Enviando', tone: 'success' },
  dry_run: { label: 'Simulação (nada é enviado)', tone: 'warning' },
  off: { label: 'Desligado', tone: 'neutral' },
};

function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}

/**
 * Funil de e-mails automáticos do ciclo de vida (ativação, confirmação,
 * reengajamento, limite do plano): o que o sistema decidiu e enviou, e o que
 * aconteceu depois. Somente leitura; o modo (simulação/envio) e os tetos
 * diários ficam nas variáveis de ambiente (docs/emails-ciclo-de-vida.md).
 */
export function LifecyclePage() {
  const { values, set, page, pageSize } = useListParams();
  const tab = (['envios', 'textos'] as const).find((key) => key === values['tab']) ?? 'funil';

  const summary = useQuery({ queryKey: ['lifecycle-summary'], queryFn: () => api.get<Summary>('/lifecycle/summary') });
  const emails = useQuery({
    queryKey: ['lifecycle-emails', page, pageSize],
    queryFn: () => api.get<Paginated<EmailRow>>('/lifecycle/emails', { page, pageSize }),
    enabled: tab === 'envios',
    placeholderData: (previous) => previous,
  });
  const templates = useQuery({ queryKey: ['lifecycle-templates'], queryFn: () => api.get<{ items: Template[] }>('/lifecycle/templates'), enabled: tab === 'textos' });

  const data = summary.data;
  const totals = (data?.kinds ?? []).reduce(
    (acc, row) => ({
      decided: acc.decided + row.total,
      sent: acc.sent + row.sent,
      opened: acc.opened + row.opened,
      clicked: acc.clicked + row.clicked,
      activated: acc.activated + row.activated_3d,
      unsubscribed: acc.unsubscribed + row.unsubscribed,
      bounced: acc.bounced + row.bounced,
      complained: acc.complained + row.complained,
    }),
    { decided: 0, sent: 0, opened: 0, clicked: 0, activated: 0, unsubscribed: 0, bounced: 0, complained: 0 },
  );

  const kindColumns: Array<Column<KindRow>> = [
    { key: 'label', header: 'E-mail', render: (row) => <span className="cell-main">{row.label}</span> },
    { key: 'decided', header: 'Decididos', numeric: true, render: (row) => fmtNumber(row.total) },
    { key: 'sent', header: 'Enviados', numeric: true, render: (row) => (row.dry_run ? <span title={`${row.dry_run} em simulação`}>{fmtNumber(row.sent)} <span className="muted">(+{row.dry_run} sim.)</span></span> : fmtNumber(row.sent)) },
    { key: 'opened', header: 'Aberturas', numeric: true, render: (row) => `${fmtNumber(row.opened)} · ${pct(row.opened, row.sent)}` },
    { key: 'clicked', header: 'Cliques', numeric: true, render: (row) => `${fmtNumber(row.clicked)} · ${pct(row.clicked, row.sent)}` },
    { key: 'activated', header: 'Ativou em 3 dias', numeric: true, render: (row) => fmtNumber(row.activated_3d) },
    { key: 'returned', header: 'Voltou em 3 dias', numeric: true, render: (row) => fmtNumber(row.returned_3d) },
    { key: 'unsub', header: 'Descadastros', numeric: true, render: (row) => fmtNumber(row.unsubscribed) },
    { key: 'problems', header: 'Bounce / spam', numeric: true, render: (row) => `${fmtNumber(row.bounced)} / ${fmtNumber(row.complained)}` },
  ];

  const emailColumns: Array<Column<EmailRow>> = [
    { key: 'when', header: 'Quando', render: (row) => <Time value={row.createdAt} /> },
    {
      key: 'who',
      header: 'Conta',
      render: (row) => (
        <div>
          <div className="cell-main">{row.name}</div>
          <div className="cell-sub">{row.email}</div>
        </div>
      ),
    },
    { key: 'kind', header: 'E-mail', render: (row) => row.label },
    {
      key: 'status',
      header: 'Situação',
      render: (row) =>
        row.status === 'failed' ? (
          <Badge tone="error">falhou</Badge>
        ) : row.status === 'dry_run' ? (
          <Badge tone="warning">simulado</Badge>
        ) : (
          <Badge tone="success">enviado</Badge>
        ),
    },
    {
      key: 'interaction',
      header: 'Interação',
      render: (row) => (
        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {row.deliveredAt && <Badge plain>entregue</Badge>}
          {row.openedAt && <Badge tone="info">abriu</Badge>}
          {row.clickedAt && <Badge tone="success">clicou</Badge>}
          {row.unsubscribedAt && <Badge tone="warning">descadastrou</Badge>}
          {row.bouncedAt && <Badge tone="error">bounce</Badge>}
          {row.complainedAt && <Badge tone="error">spam</Badge>}
          {!row.deliveredAt && !row.openedAt && !row.clickedAt && !row.unsubscribedAt && !row.bouncedAt && !row.complainedAt && <span className="muted">—</span>}
        </div>
      ),
    },
  ];

  return (
    <div className="page">
      <PageHeader
        title="E-mails automáticos"
        subtitle="Funil de ativação e recuperação: o sistema decide sozinho, a cada hora, quem recebe cada e-mail."
        actions={data && <Badge tone={MODE_LABEL[data.mode].tone}>{MODE_LABEL[data.mode].label}</Badge>}
      />

      {data && data.mode !== 'send' && (
        <Card>
          <p style={{ margin: 0 }}>
            {data.mode === 'dry_run'
              ? 'Em simulação: o sistema registra quem receberia cada e-mail, sem enviar. Confira a aba Envios e, quando estiver tudo certo, ligue o envio (LIFECYCLE_EMAILS_MODE=send no Railway).'
              : 'Desligado: nenhum e-mail automático é decidido nem enviado.'}{' '}
            {!data.webhookConfigured && 'O webhook do Resend ainda não está configurado (RESEND_WEBHOOK_SECRET): sem ele não há entregas, aberturas, bounces nem supressão de endereços, e o envio não deve ser ligado.'}
          </p>
        </Card>
      )}

      {data?.tracking?.likelyOff && (
        <Card>
          <p style={{ margin: 0 }}>
            <strong>As aberturas e os cliques não estão sendo medidos.</strong> {fmtNumber(data.tracking.delivered)} e-mails
            entregues, nenhuma abertura e nenhum clique registrados — no Resend o rastreio de abertura e de clique é por
            domínio e vem desligado, e assinar os eventos no webhook não basta. Ligue em Resend › Domains ›
            estoquesimples.com.br (Open tracking e Click tracking). Até lá, leia 0% como "sem medição", não como
            "ninguém abriu": o que vale é "ativaram em 3 dias" e "voltaram em 3 dias".
          </p>
        </Card>
      )}

      {/* Na aba do funil a própria tabela já avisa: é a mesma consulta. */}
      {(data || tab !== 'funil') && <QueryError query={summary} title="Não foi possível carregar os números" />}
      {(data || !summary.error) && <div className="grid grid--tiles">
        <StatTile label="Decididos" value={data ? fmtNumber(totals.decided) : '—'} foot={data && `${fmtNumber(totals.sent)} enviados`} />
        <StatTile
          label="Taxa de abertura"
          value={data?.tracking?.likelyOff ? 'sem medição' : pct(totals.opened, totals.sent)}
          foot="depende do rastreio de aberturas no Resend"
        />
        <StatTile label="Taxa de clique" value={data?.tracking?.likelyOff ? 'sem medição' : pct(totals.clicked, totals.sent)} />
        <StatTile label="Ativaram em 3 dias" value={data ? fmtNumber(totals.activated) : '—'} hint="Cadastrou produto até 3 dias depois do e-mail. Indicador otimista: parte ativaria de qualquer jeito." />
        <StatTile
          label="Hoje (cota)"
          value={data ? `${fmtNumber(data.today.lifecycle)} / ${fmtNumber(data.limits.lifecycleDaily)}` : '—'}
          foot={data ? `todos os e-mails: ${fmtNumber(data.today.total)} / ${fmtNumber(data.limits.totalDaily)}` : undefined}
          tone={totals.complained > 0 && totals.sent > 0 && totals.complained / totals.sent > 0.003 ? 'alert' : undefined}
        />
      </div>}

      <Tabs
        value={tab}
        onChange={(next) => set({ tab: next === 'funil' ? null : next })}
        items={[
          { key: 'funil', label: 'Funil por e-mail' },
          { key: 'envios', label: 'Envios' },
          { key: 'textos', label: 'Textos' },
        ]}
      />

      {tab === 'funil' && (
        <Card flush>
          <DataTable rows={data?.kinds ?? []} columns={kindColumns} rowKey={(row) => row.kind} loading={summary.isLoading} error={data ? undefined : summary.error} onRetry={() => void summary.refetch()} empty={<Empty icon="mail" title="Nada ainda">Os e-mails aparecem aqui quando o sistema decidir o primeiro envio.</Empty>} />
        </Card>
      )}

      {tab === 'envios' && (
        <Card flush>
          <DataTable
            rows={emails.data?.items ?? []}
            columns={emailColumns}
            rowKey={(row) => row.id}
            rowHref={(row) => `/usuarios/${row.userId}`}
            error={emails.error}
            onRetry={() => void emails.refetch()}
            loading={emails.isLoading}
            empty={<Empty icon="mail" title="Nenhum envio ainda">Assim que alguém entrar numa etapa do funil, o envio (ou a simulação) aparece aqui.</Empty>}
          />
          {emails.data && (
            <Pagination page={emails.data.page} pageSize={emails.data.pageSize} total={emails.data.total} onPage={(next) => set({ page: next }, { resetPage: false })} onPageSize={(size) => set({ pageSize: size })} />
          )}
        </Card>
      )}

      {tab === 'textos' && (
        <div className="stack">
          <QueryError query={templates} title="Não foi possível carregar os textos" />
          {templates.isLoading && <Waiting query={templates} lines={6} />}
          {(templates.data?.items ?? []).map((item) => (
            <Card key={item.kind} title={item.label} subtitle={`Assunto: ${item.subject}`}>
              <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit', lineHeight: 1.5 }}>{item.text}</pre>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
