import { useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import { LineChart, SERIES_COLORS } from '../charts/charts';
import { fmtCents, fmtNumber } from '../lib/format';
import { useListParams } from '../lib/hooks';
import { Card, Chips, InfoTip, QueryError, Skeleton, StatTile } from './ui';

interface FinanceMonth {
  month: string;
  grossCents: number;
  netCents: number;
  feesCents: number;
  appNetCents: number;
  webNetCents: number;
  newSubscriptions: number;
  churned: number;
  activeAtEnd: number;
  mrrNetAtEnd: number;
}

interface FinanceReport {
  generatedAt: string;
  months: FinanceMonth[];
  now: {
    paying: number;
    payingApp: number;
    payingWeb: number;
    inOffer: number;
    mrrGrossCents: number;
    mrrNetCents: number;
    mrrNetAppCents: number;
    mrrNetWebCents: number;
    arrNetCents: number;
    arpuNetCents: number | null;
    cancelingAtPeriodEnd: number;
  };
  totals: { grossCents: number; netCents: number; feesCents: number };
  assumptions: { googleFeePct: number; googleOfferPriceCents: number | null; googleOfferCycles: number | null };
}

type Period = '6' | '12' | '24';

const PERIOD_LABEL: Record<Period, string> = { '6': 'últimos 6 meses', '12': 'últimos 12 meses', '24': 'últimos 24 meses' };

const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return `${MONTH_NAMES[m - 1]}/${String(y).slice(2)}`;
}

/** Variação relativa para o selo do cartão; `null` quando não havia base. */
function change(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

function downloadCsv(report: FinanceReport) {
  const reais = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
  const header = ['Mês', 'Novas', 'Saídas', 'Ativas no fim', 'Receita bruta', 'Taxas', 'Receita líquida', 'Líquido app', 'Líquido web', 'MRR líquido'];
  const lines = report.months.map((m) =>
    [m.month, m.newSubscriptions, m.churned, m.activeAtEnd, reais(m.grossCents), reais(m.feesCents), reais(m.netCents), reais(m.appNetCents), reais(m.webNetCents), reais(m.mrrNetAtEnd)].join(';'),
  );
  const blob = new Blob([`﻿${[header.join(';'), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `financeiro-assinaturas-${report.generatedAt.slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Relatório financeiro das assinaturas: quanto entra por mês (já sem a taxa
 * do Google Play e as tarifas do Asaas), como a base cresce e quem sai.
 */
export function FinancePanel() {
  const { values, set } = useListParams();
  const period = (['6', '24'] as const).find((key) => key === values['meses']) ?? '12';
  const query = useQuery({
    queryKey: ['billing', 'finance', period],
    queryFn: () => api.get<FinanceReport>('/billing/finance', { months: Number(period) }),
    // Trocar o período mantém o relatório na tela até o novo chegar.
    placeholderData: (previous) => previous,
  });
  const report = query.data;

  if (!report) {
    return <Card title="Financeiro">{query.error ? <QueryError query={query} title="Não foi possível carregar o relatório financeiro" /> : <Skeleton lines={6} />}</Card>;
  }

  const months = report.months;
  const current = months[months.length - 1]!;
  const previous = months[months.length - 2];
  const point = (pick: (m: FinanceMonth) => number) => months.map((m) => ({ t: `${m.month}-01`, v: pick(m) }));
  const offer = report.assumptions;
  const periodNet = months.reduce((sum, m) => sum + m.netCents, 0);
  const periodGross = months.reduce((sum, m) => sum + m.grossCents, 0);
  const periodNew = months.reduce((sum, m) => sum + m.newSubscriptions, 0);
  const periodChurn = months.reduce((sum, m) => sum + m.churned, 0);

  return (
    <Card
      title="Financeiro"
      subtitle="Receita das assinaturas já sem a taxa do Google Play e as tarifas do Asaas, antes de impostos"
      actions={
        <div className="row">
          <Chips label="Período" value={period} onChange={(next: Period) => set({ meses: next === '12' ? null : next }, { resetPage: false })} items={[{ key: '6', label: '6 meses' }, { key: '12', label: '12 meses' }, { key: '24', label: '24 meses' }]} />
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => downloadCsv(report)}>Exportar CSV</button>
        </div>
      }
    >
      <QueryError query={query} />
      <div className="grid grid--tiles" aria-busy={query.isPlaceholderData}>
        <StatTile
          label="Receita recorrente (MRR)"
          value={fmtCents(report.now.mrrNetCents)}
          foot={`líquido/mês · bruto ${fmtCents(report.now.mrrGrossCents)} · app ${fmtCents(report.now.mrrNetAppCents)} · web ${fmtCents(report.now.mrrNetWebCents)}`}
          hint={<><p><strong>Quanto entra por mês, hoje</strong>, se ninguém sair: a soma, já sem as taxas, de todas as assinaturas ativas ou em carência.</p><p>Plano semestral entra dividido por 6 e o anual por 12. Quem já desligou a renovação não entra. No app, assinante em oferta de entrada conta pelo preço da oferta.</p></>}
          tone="accent"
        />
        <StatTile
          label="Recebido no mês"
          value={fmtCents(current.netCents)}
          foot={`até hoje · líquido · bruto ${fmtCents(current.grossCents)} · taxas ${fmtCents(current.feesCents)}`}
          hint={<><p><strong>O que já foi cobrado neste mês</strong>, até hoje, líquido de taxas.</p><p>No app, o Google não manda as cobranças: contamos uma por mês, na data de início de cada assinatura. Na web valem as cobranças pagas no Asaas.</p><p>Como o mês ainda não acabou, o valor só se compara com o mês anterior no fim do mês (por isso não há selo de variação aqui).</p></>}
        />
        <StatTile
          label="Assinantes pagantes"
          value={fmtNumber(report.now.paying)}
          foot={`${fmtNumber(report.now.payingApp)} app · ${fmtNumber(report.now.payingWeb)} web${report.now.inOffer > 0 ? ` · ${fmtNumber(report.now.inOffer)} em oferta de entrada` : ''}`}
          hint={<><p>Empresas com plano Equipe <strong>ativo ou em carência</strong>, que renovam sozinhas.</p><p>Não conta quem cancelou e só espera o fim do período, nem suspensas.</p></>}
        />
        <StatTile
          label="Novas no mês"
          value={fmtNumber(current.newSubscriptions)}
          delta={previous ? change(current.newSubscriptions, previous.newSubscriptions) : undefined}
          foot={`${fmtNumber(current.churned)} ${current.churned === 1 ? 'saída' : 'saídas'} · ${fmtNumber(report.now.cancelingAtPeriodEnd)} ${report.now.cancelingAtPeriodEnd === 1 ? 'vai sair' : 'vão sair'} no fim do período`}
          hint={<><p><strong>Novas</strong>: assinaturas que começaram neste mês. <strong>Saídas</strong>: acesso encerrado de vez (expirou ou foi reembolsado).</p><p>&quot;Vão sair no fim do período&quot; são as que desligaram a renovação e ainda têm acesso. O cartão fica em alerta quando saem mais do que entram. O selo compara o mês em andamento com o mês anterior inteiro.</p></>}
          tone={current.churned > current.newSubscriptions ? 'alert' : undefined}
        />
        <StatTile label="Ticket médio" value={fmtCents(report.now.arpuNetCents)} foot="líquido por assinante por mês" hint={<p>MRR líquido dividido pelo número de assinantes pagantes: quanto cada assinatura rende por mês, em média, já sem taxas.</p>} />
        <StatTile
          label="Projeção anual (ARR)"
          value={fmtCents(report.now.arrNetCents)}
          foot={`MRR × 12 · já recebido nos ${PERIOD_LABEL[period]}: ${fmtCents(periodNet)} líquidos`}
          hint={<><p><strong>É uma projeção, não dinheiro recebido.</strong> É o MRR de hoje multiplicado por 12: quanto as assinaturas atuais renderiam em 12 meses se todas continuassem pagando.</p><p>O valor <strong>já recebido</strong> (rodapé do cartão) soma só as cobranças que de fato aconteceram no período escolhido (6, 12 ou 24 meses). A projeção assume 12 meses de cobrança de todos os assinantes de hoje; o recebido conta apenas o que já foi cobrado. Por isso os dois números são diferentes.</p><p>Assinantes em oferta de entrada entram pelo preço da oferta.</p></>}
        />
      </div>

      <div className="grid grid--2" style={{ marginTop: 16 }}>
        <div>
          <div className="caption" style={{ marginBottom: 6 }}>Receita líquida por mês</div>
          <LineChart
            granularity="month"
            formatValue={fmtCents}
            series={[
              { key: 'app', label: 'App (Google Play)', points: point((m) => m.appNetCents), color: SERIES_COLORS[0] },
              { key: 'web', label: 'Web (Asaas)', points: point((m) => m.webNetCents), color: SERIES_COLORS[1] },
            ]}
          />
        </div>
        <div>
          <div className="caption" style={{ marginBottom: 6 }}>Receita recorrente (MRR líquido) no fim do mês</div>
          <LineChart granularity="month" formatValue={fmtCents} series={[{ key: 'mrr', label: 'MRR líquido', points: point((m) => m.mrrNetAtEnd), color: SERIES_COLORS[2] }]} />
        </div>
        <div>
          <div className="caption" style={{ marginBottom: 6 }}>Assinantes com acesso no fim do mês</div>
          <LineChart granularity="month" series={[{ key: 'active', label: 'Com acesso', points: point((m) => m.activeAtEnd) }]} />
        </div>
        <div>
          <div className="caption" style={{ marginBottom: 6 }}>Novas × saídas</div>
          <LineChart
            granularity="month"
            area={false}
            series={[
              { key: 'new', label: 'Novas', points: point((m) => m.newSubscriptions), color: SERIES_COLORS[1] },
              { key: 'churn', label: 'Saídas', points: point((m) => m.churned), color: SERIES_COLORS[3] },
            ]}
          />
        </div>
      </div>

      <div className="caption" style={{ margin: '18px 0 6px' }}>Relatório mensal <span className="muted">· a linha &quot;Período&quot; soma os {PERIOD_LABEL[period]}</span></div>
      <div className="table-wrap">
        <table className="table table--compact">
          <thead>
            <tr>
              <th>Mês</th>
              <th className="num">Novas<InfoTip label="O que é Novas"><p>Assinaturas que começaram no mês.</p></InfoTip></th>
              <th className="num">Saídas<InfoTip label="O que é Saídas"><p>Assinaturas cujo acesso terminou de vez no mês (expiraram ou foram reembolsadas).</p></InfoTip></th>
              <th className="num">Ativas<InfoTip label="O que é Ativas"><p>Assinaturas com acesso no fim do mês (no mês atual, hoje).</p></InfoTip></th>
              <th className="num">Bruto<InfoTip label="O que é Bruto"><p>Total cobrado dos clientes no mês, antes das taxas.</p></InfoTip></th>
              <th className="num">Taxas<InfoTip label="O que é Taxas"><p>Taxa de 15% do Google Play (app) e tarifas do Asaas (web: cartão 2,99% + R$ 0,49; Pix e boleto R$ 1,99 quando o Asaas ainda não informou o valor exato).</p></InfoTip></th>
              <th className="num">Líquido<InfoTip label="O que é Líquido"><p>O que fica depois das taxas e antes de impostos: bruto menos taxas.</p></InfoTip></th>
              <th className="num">MRR líquido<InfoTip label="O que é MRR líquido"><p>Receita recorrente mensal no fim do mês, já sem taxas (a mesma conta do cartão MRR, mês a mês).</p></InfoTip></th>
            </tr>
          </thead>
          <tbody>
            {[...months].reverse().map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month)}{m === current && <span className="caption"> · até hoje</span>}</td>
                <td className="num">{fmtNumber(m.newSubscriptions)}</td>
                <td className="num">{fmtNumber(m.churned)}</td>
                <td className="num">{fmtNumber(m.activeAtEnd)}</td>
                <td className="num">{fmtCents(m.grossCents)}</td>
                <td className="num muted">{fmtCents(m.feesCents)}</td>
                <td className="num"><strong>{fmtCents(m.netCents)}</strong></td>
                <td className="num">{fmtCents(m.mrrNetAtEnd)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td><strong>Período</strong></td>
              <td className="num">{fmtNumber(periodNew)}</td>
              <td className="num">{fmtNumber(periodChurn)}</td>
              <td className="num">—</td>
              <td className="num">{fmtCents(periodGross)}</td>
              <td className="num muted">{fmtCents(periodGross - periodNet)}</td>
              <td className="num"><strong>{fmtCents(periodNet)}</strong></td>
              <td className="num">—</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="caption" style={{ marginTop: 10 }}>
        Como é calculado: no app, o Google não envia as cobranças, então cada assinatura conta uma cobrança por mês desde o início, pelo preço do comprovante
        {offer.googleOfferPriceCents !== null && offer.googleOfferCycles !== null
          ? ` (${fmtCents(offer.googleOfferPriceCents)} nos ${offer.googleOfferCycles} primeiros meses da oferta de entrada)`
          : ' (sem oferta de entrada informada em Planos: usa o preço cheio)'}
        , menos {fmtNumber(offer.googleFeePct)}% de taxa do Google. Na web valem as cobranças pagas no Asaas com o líquido informado por ele (estimado quando ainda não veio). Impostos não são descontados.
      </p>
    </Card>
  );
}
