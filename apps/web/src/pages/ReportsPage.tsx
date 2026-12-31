import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { api, download } from '../api/client';
import type { CustomerReport, ReportRange, ReportSummary } from '../api/types';
import { Icon } from '../components/Icon';
import { PeriodPicker } from '../components/PeriodPicker';
import { Card, Empty, PageHeader, QueryState, Tile, useToast } from '../components/ui';
import { UpgradeSlot } from '../components/UpgradeSlot';
import { track } from '../lib/analytics';
import { fmtDate, fmtDateTime, fmtDayMonth, fmtInteger, fmtMoney, fmtQuantity, fmtStock, plural } from '../lib/format';
import { inventoryKeys } from '../lib/inventory';
import { periodKey, periodParams, periodText, usePeriodParam, type Period } from '../lib/period';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-stock.css';

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** Quantos itens de reposição aparecem na tela; a impressão leva todos. */
const LOW_STOCK_ON_SCREEN = 12;
const CATEGORIES_ON_SCREEN = 10;

interface Bucket {
  key: string;
  /** Rótulo curto do eixo ("14/03"). */
  label: string;
  /** Rótulo por extenso da leitura ("14/03" ou "semana de 10/03 a 16/03"). */
  title: string;
  entries: number;
  exits: number;
}

/** Soma dias a uma data pura (YYYY-MM-DD) sem passar por fuso. */
function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/**
 * Prepara as colunas do gráfico. A API só devolve os dias que tiveram
 * movimentação (e no máximo os últimos 90); aqui os dias vazios são
 * preenchidos com zero, para a linha do tempo não "pular", e períodos longos
 * são agrupados por semana para as colunas continuarem legíveis no celular.
 * É só apresentação: os números são os da API, somados.
 */
type Grouping = 'dia' | 'semana' | 'mês';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtMonth = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]}/${day.slice(2, 4)}`;

/**
 * Dias do período, de `range.from` (ou da primeira movimentação, em "Tudo")
 * até `range.to`, no máximo o último ano: o mesmo recorte que a API devolve.
 */
export function periodDays(daily: Array<{ day: string }>, range: ReportRange): string[] {
  const today = new Date().toLocaleDateString('en-CA');
  const end = range.to < today ? range.to : today;
  const floor = addDays(end, -365);
  let start = range.from ?? daily[0]?.day ?? end;
  if (start < floor) start = floor;
  const days: string[] = [];
  for (let day = start; day <= end && days.length < 400; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Dia a dia até um mês; por semana até uns quatro meses; depois, por mês. */
export function grouping(count: number): Grouping {
  return count <= 31 ? 'dia' : count <= 120 ? 'semana' : 'mês';
}

/**
 * Agrupa dias (já com zero nos vazios) em colunas. Semanas são contadas de
 * trás para frente, para a mais recente ficar completa; meses seguem o
 * calendário. É só apresentação: os números são os da API, somados.
 */
export function groupDays<T extends { day: string }, S>(days: T[], by: Grouping, sum: (items: T[]) => S): Array<S & { key: string; label: string; title: string }> {
  if (by === 'dia') return days.map((item) => ({ key: item.day, label: fmtDayMonth(item.day), title: fmtDayMonth(item.day), ...sum([item]) }));
  const groups: T[][] = [];
  if (by === 'semana') {
    for (let endIndex = days.length; endIndex > 0; endIndex -= 7) groups.unshift(days.slice(Math.max(0, endIndex - 7), endIndex));
  } else {
    for (const item of days) {
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup[0]!.day.slice(0, 7) === item.day.slice(0, 7)) lastGroup.push(item);
      else groups.push([item]);
    }
  }
  return groups.map((group) => {
    const from = group[0]!.day;
    const to = group[group.length - 1]!.day;
    return {
      key: from,
      label: by === 'mês' ? fmtMonth(from) : fmtDayMonth(from),
      title: by === 'mês' ? fmtMonth(from) : from === to ? fmtDayMonth(from) : `semana de ${fmtDayMonth(from)} a ${fmtDayMonth(to)}`,
      ...sum(group),
    };
  });
}

function buildBuckets(daily: ReportSummary['daily'], range: ReportRange): { buckets: Bucket[]; by: Grouping } {
  const byDay = new Map(daily.map((item) => [item.day, item]));
  const days = periodDays(daily, range).map((day) => ({ day, entries: byDay.get(day)?.entries ?? 0, exits: byDay.get(day)?.exits ?? 0 }));
  const by = grouping(days.length);
  return {
    by,
    buckets: groupDays(days, by, (items) => ({
      entries: items.reduce((total, item) => total + item.entries, 0),
      exits: items.reduce((total, item) => total + item.exits, 0),
    })),
  };
}

/** Teto "redondo" do eixo (1, 2, 5 × potência de 10), para marcas limpas. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  return (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
}

/**
 * Colunas de entradas e saídas por dia (ou semana), em CSS puro.
 *
 * Uma escala só para as duas séries; cores da paleta de séries (validadas
 * para daltonismo), nunca verde/vermelho de estado. A leitura do valor
 * aparece acima do gráfico ao passar o mouse ou tocar — funciona no celular,
 * onde não existe "hover". Leitores de tela recebem a tabela equivalente.
 */
function DailyChart({ buckets, by }: { buckets: Bucket[]; by: Grouping }) {
  const [active, setActive] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const max = niceMax(Math.max(0, ...buckets.map((bucket) => Math.max(bucket.entries, bucket.exits))));
  const every = Math.max(1, Math.ceil(buckets.length / 7));
  const current = active !== null ? buckets[active] : undefined;

  // No celular o gráfico rola de lado: começa mostrando os dias mais recentes.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [buckets.length]);

  const height = (value: number) => (value <= 0 ? '0' : `max(2px, ${(value / max) * 100}%)`);

  return (
    <div className="stack stack--tight">
      <div className="row row--between row--wrap" style={{ gap: '4px 14px' }}>
        <div className="legend">
          <span>
            <span className="legend__dot" style={{ background: 'var(--series-1)' }} />
            Entrou
          </span>
          <span>
            <span className="legend__dot" style={{ background: 'var(--series-2)' }} />
            Saiu
          </span>
        </div>
        <div className="daychart__readout" aria-hidden="true">
          {current ? (
            <>
              <strong>{current.title}</strong>: entrou {fmtQuantity(current.entries)} · saiu {fmtQuantity(current.exits)}
            </>
          ) : (
            <span className="muted no-print">Passe o mouse ou toque numa coluna para ver os números.</span>
          )}
        </div>
      </div>

      <div className="daychart" role="group" aria-label={`Quantidade que entrou e saiu por ${by}. Os números estão na tabela a seguir.`}>
        <div className="daychart__y" aria-hidden="true">
          {[0, 0.5, 1].map((ratio) => (
            <span key={ratio} style={{ bottom: `${ratio * 100}%` }}>
              {fmtQuantity(max * ratio)}
            </span>
          ))}
        </div>
        <div className="daychart__scroll" ref={scroller} tabIndex={0} role="group" aria-label="Gráfico: role para o lado para ver todo o período">
          <div className="daychart__plot" style={{ minWidth: buckets.length * 16 }} onMouseLeave={() => setActive(null)} aria-hidden="true">
            <span className="daychart__grid" style={{ bottom: '50%' }} />
            <span className="daychart__grid" style={{ top: 0 }} />
            {buckets.map((bucket, index) => (
              <div
                key={bucket.key}
                className={`daychart__group ${index === active ? 'active' : ''}`}
                title={`${bucket.title}: entrou ${fmtQuantity(bucket.entries)}, saiu ${fmtQuantity(bucket.exits)}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => setActive(index)}
              >
                <span className="daychart__bar" style={{ height: height(bucket.entries) }} />
                <span className="daychart__bar daychart__bar--2" style={{ height: height(bucket.exits) }} />
                {(buckets.length - 1 - index) % every === 0 && <span className="daychart__tick">{bucket.label}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>Quantidade que entrou e saiu por {by}</caption>
        <thead>
          <tr>
            <th scope="col">{by === 'dia' ? 'Dia' : by === 'semana' ? 'Semana' : 'Mês'}</th>
            <th scope="col">Entrou</th>
            <th scope="col">Saiu</th>
          </tr>
        </thead>
        <tbody>
          {buckets.map((bucket) => (
            <tr key={bucket.key}>
              <th scope="row">{bucket.title}</th>
              <td>{fmtQuantity(bucket.entries)}</td>
              <td>{fmtQuantity(bucket.exits)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Relatórios: o retrato do estoque agora (valor, o que repor) e o movimento
 * do período escolhido. Todos os números vêm prontos da API; a tela só
 * organiza. "Imprimir / salvar PDF" usa a impressão do navegador — a folha
 * de estilo esconde a navegação e os botões.
 */
export function ReportsPage() {
  const { workspaceId, workspace, base, can, currency } = useCurrentWorkspace();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  const [period, setPeriod] = usePeriodParam('30d');
  const text = periodText(period);

  const summary = useQuery({
    queryKey: [...inventoryKeys.reports(workspaceId), 'summary', periodKey(period)],
    queryFn: () => api.get<ReportSummary>(`${base}/reports/summary`, periodParams(period)),
    placeholderData: keepPreviousData,
  });

  const data = summary.data;
  const { buckets, by } = useMemo(() => (data ? buildBuckets(data.daily, data.range) : { buckets: [], by: 'dia' as Grouping }), [data]);

  const print = () => {
    track('report.generated', { format: 'pdf' });
    window.print();
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await download(`${base}/export/produtos.csv`, 'produtos.csv');
      track('export.completed', { format: 'csv' });
    } catch (error) {
      toast.error(error);
    } finally {
      setExporting(false);
    }
  };

  const header = (
    <PageHeader
      title="Relatórios"
      subtitle={`${workspace.name} · ${text}`}
      actions={
        <>
          {can('produtos.ver') && (
            <button type="button" className="btn btn--secondary" onClick={() => void exportCsv()} disabled={exporting}>
              <Icon name="download" size={17} /> {exporting ? 'Preparando…' : 'Exportar CSV'}
            </button>
          )}
          <button type="button" className="btn btn--primary" onClick={print} disabled={!data}>
            <Icon name="print" size={17} /> Imprimir ou PDF
          </button>
        </>
      }
    />
  );

  if (!data) {
    return (
      <div className="page">
        {header}
        <Card flush>
          <QueryState loading={summary.isLoading} error={summary.error} onRetry={() => void summary.refetch()} />
        </Card>
      </div>
    );
  }

  const { movements } = data;
  const hasDaily = buckets.some((bucket) => bucket.entries > 0 || bucket.exits > 0);
  const topMax = Math.max(1, ...data.topValue.map((item) => item.total));

  // Categorias: por valor quando há preço cadastrado; senão, por quantidade de produtos.
  const byValue = data.byCategory.some((item) => item.value > 0);
  const categories = [...data.byCategory].sort((a, b) => (byValue ? b.value - a.value : b.products - a.products));
  const categoryMax = Math.max(1, ...categories.map((item) => (byValue ? item.value : item.products)));

  return (
    <div className="page" style={{ opacity: summary.isPlaceholderData ? 0.6 : 1 }}>
      {header}
      <p className="caption print-only">Gerado em {fmtDateTime(new Date())}</p>

      <PeriodPicker value={period} onChange={setPeriod} withToday label="Período dos relatórios" />

      <div className="grid grid--tiles">
        <Tile
          label="Produtos"
          value={fmtInteger(data.products)}
          foot={data.itemsByUnit.length > 0 ? data.itemsByUnit.slice(0, 3).map((item) => fmtStock(item.quantity, item.unit)).join(' · ') : undefined}
        />
        <Tile label="Valor em estoque" value={fmtMoney(data.stockValue, currency)} foot="Pelo preço de venda" />
        <Tile label="Para repor" value={fmtInteger(data.toRestock)} foot="No mínimo ou abaixo" alert={data.toRestock > 0} to="/app/estoque?filtro=baixo" />
        <Tile label="Sem estoque" value={fmtInteger(data.outOfStock)} foot="Quantidade zerada" alert={data.outOfStock > 0} />
      </div>

      <Card title="Custo e lucro" subtitle="Pelo custo e preço atuais. É estimativa, não faturamento.">
        <div className="stack">
          <div className="stat-trio">
            <div className="stat">
              <div className="stat__label">Valor do estoque a custo</div>
              <div className="stat__value num">{fmtMoney(data.stockCostValue, currency)}</div>
              <div className="stat__foot">Quantidade × preço de custo</div>
            </div>
            <div className="stat">
              <div className="stat__label">Lucro potencial</div>
              <div className="stat__value num">{fmtMoney(data.potentialProfit, currency)}</div>
              <div className="stat__foot">Se o estoque atual for vendido pelo valor unitário</div>
            </div>
            <div className="stat">
              <div className="stat__label">Lucro estimado das saídas no período</div>
              <div className="stat__value num">{fmtMoney(movements.exits.estimatedProfit, currency)}</div>
              <div className="stat__foot">
                Saídas {text} × (valor − custo)
                {movements.exits.valueWithoutCost > 0 && ` · ${fmtMoney(movements.exits.valueWithoutCost, currency)} em saídas de produtos sem custo ficam de fora`}
              </div>
            </div>
          </div>
          {data.productsWithoutCost > 0 && (
            <p className="caption">
              {data.productsWithoutCost === data.products
                ? 'Nenhum produto tem preço de custo ainda. Informe o custo no cadastro do produto para ver margem e lucro.'
                : `${plural(data.productsWithoutCost, 'produto sem custo fica', 'produtos sem custo ficam')} de fora destas contas.`}
            </p>
          )}
        </div>
      </Card>

      <Card title="Entradas e saídas" subtitle={`${capitalize(text)}. Valores pelo preço atual de cada produto.`}>
        <div className="stack">
          <div className="stat-trio">
            <div className="stat">
              <div className="stat__label">Entradas</div>
              <div className="stat__value num">{fmtMoney(movements.entries.value, currency)}</div>
              <div className="stat__foot">
                {plural(movements.entries.count, 'lançamento', 'lançamentos')} · quantidade somada: {fmtQuantity(movements.entries.quantity)}
              </div>
            </div>
            <div className="stat">
              <div className="stat__label">Saídas</div>
              <div className="stat__value num">{fmtMoney(movements.exits.value, currency)}</div>
              <div className="stat__foot">
                {plural(movements.exits.count, 'lançamento', 'lançamentos')} · quantidade somada: {fmtQuantity(movements.exits.quantity)}
              </div>
            </div>
            <div className="stat">
              <div className="stat__label">Cadastros, ajustes e estornos</div>
              <div className="stat__value num">{fmtMoney(movements.others.value, currency)}</div>
              <div className="stat__foot">{plural(movements.others.count, 'lançamento', 'lançamentos')} · efeito no valor do estoque</div>
            </div>
          </div>

          {buckets.length > 1 && (
            <div className="stack stack--tight">
              <div>
                <div className="strong">Entrou e saiu por {by}</div>
                <div className="caption">
                  {data.range.from === null ? 'Último ano. ' : ''}
                  Sem cadastros, ajustes e estornos.
                </div>
              </div>
              {hasDaily ? <DailyChart buckets={buckets} by={by} /> : <p className="muted">Nenhuma movimentação {text}.</p>}
            </div>
          )}
        </div>
      </Card>

      <CustomersReportSection period={period} />

      <div className="grid grid--2">
        <Card title="Maiores valores em estoque" subtitle="Produtos que concentram mais dinheiro parado">
          {data.topValue.length === 0 ? (
            <p className="muted">Cadastre o valor unitário dos produtos para ver onde está o dinheiro do estoque.</p>
          ) : (
            <div className="hbars">
              {data.topValue.map((item) => (
                <div key={item.id} className="hbar" title={`${item.name}: ${fmtStock(item.quantity, item.unit)} × ${fmtMoney(item.unitValue, currency)} = ${fmtMoney(item.total, currency)}`}>
                  <span className="truncate">{item.name}</span>
                  <span className="num nowrap strong">{fmtMoney(item.total, currency)}</span>
                  <div className="hbar__track">
                    <div className="hbar__fill" style={{ width: `${(item.total / topMax) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Por categoria" subtitle={byValue ? 'Valor em estoque de cada categoria' : 'Quantidade de produtos em cada categoria'}>
          {categories.length === 0 ? (
            <p className="muted">Nenhum produto cadastrado.</p>
          ) : (
            <div className="hbars">
              {categories.map((item, index) => {
                const measure = byValue ? item.value : item.products;
                const name = item.category === '' ? 'Sem categoria' : item.category;
                return (
                  <div
                    key={item.category}
                    className={`hbar ${index >= CATEGORIES_ON_SCREEN ? 'print-only' : ''}`}
                    title={`${name}: ${plural(item.products, 'produto', 'produtos')}, ${fmtMoney(item.value, currency)}`}
                  >
                    <span className="truncate">
                      {name} <span className="caption">· {plural(item.products, 'produto', 'produtos')}</span>
                    </span>
                    <span className="num nowrap strong">{byValue ? fmtMoney(item.value, currency) : fmtInteger(item.products)}</span>
                    <div className="hbar__track">
                      <div className="hbar__fill" style={{ width: `${(measure / categoryMax) * 100}%` }} />
                    </div>
                  </div>
                );
              })}
              {categories.length > CATEGORIES_ON_SCREEN && (
                <p className="caption no-print">E mais {plural(categories.length - CATEGORIES_ON_SCREEN, 'categoria', 'categorias')}. A versão impressa traz todas.</p>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card
        flush
        title="Para repor"
        subtitle={data.toRestock > 0 ? `${plural(data.toRestock, 'produto', 'produtos')} no estoque mínimo, abaixo dele ou zerado` : undefined}
        actions={
          data.toRestock > 0 && (
            <Link to="/app/estoque?filtro=baixo" className="btn btn--secondary btn--sm no-print">
              Ver no estoque
            </Link>
          )
        }
      >
        {data.lowStock.length === 0 ? (
          <Empty icon="check" title="Nada para repor">
            Nenhum produto está no estoque mínimo ou abaixo dele.
          </Empty>
        ) : (
          <div className="list">
            {data.lowStock.map((item, index) => (
              <div key={item.id} className={`list__item ${index >= LOW_STOCK_ON_SCREEN ? 'print-only' : ''}`}>
                <div className="list__main">
                  <div className="list__title">{item.name}</div>
                  {(item.supplier || item.location) && <div className="list__sub">{[item.supplier, item.location].filter(Boolean).join(' · ')}</div>}
                </div>
                <div className="list__meta">
                  <div className="qty qty--low">{fmtStock(item.quantity, item.unit)}</div>
                  {item.minStock > 0 && <div>mínimo {fmtQuantity(item.minStock)}</div>}
                </div>
              </div>
            ))}
            {data.toRestock > LOW_STOCK_ON_SCREEN && (
              <div className="list__item no-print">
                <Link to="/app/estoque?filtro=baixo">Ver todos os {fmtInteger(data.toRestock)} no estoque</Link>
              </div>
            )}
          </div>
        )}
      </Card>

      <UpgradeSlot screen="relatorios" />
    </div>
  );
}

/**
 * Clientes no relatório: quem compra, quanto e quem sumiu. Usa o mesmo
 * período da página. Sem nenhum cliente cadastrado, vira um convite curto —
 * o resto do relatório continua igual para quem não usa clientes.
 */
function CustomersReportSection({ period }: { period: Period }) {
  const { workspaceId, base, currency, words } = useCurrentWorkspace();
  const report = useQuery({
    queryKey: [...inventoryKeys.reports(workspaceId), 'customers', periodKey(period)],
    queryFn: () => api.get<CustomerReport>(`${base}/reports/customers`, periodParams(period)),
    placeholderData: keepPreviousData,
  });
  const data = report.data;
  const text = periodText(period);

  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!data || data.customers === 0 || seen.current === period.key) return;
    seen.current = period.key;
    track('customers.report_viewed', { period: period.key });
  }, [data, period.key]);

  if (!data) {
    return report.error ? (
      <Card title={words.Many} flush>
        <QueryState loading={false} error={report.error} onRetry={() => void report.refetch()} />
      </Card>
    ) : (
      <Card title={words.Many} flush>
        <QueryState loading error={null} />
      </Card>
    );
  }

  if (data.customers === 0) {
    return (
      <Card title={words.Many}>
        <Empty icon="users" title={words.reportEmptyTitle} actions={<Link to="/app/clientes" className="btn btn--secondary">Cadastrar {words.many}</Link>}>
          {words.reportEmptyText}
        </Empty>
      </Card>
    );
  }

  const { totals } = data;
  const share = totals.sales > 0 ? Math.round((totals.salesWithCustomer / totals.sales) * 100) : 0;
  const topMax = Math.max(1, ...data.top.map((item) => item.value || item.units));
  const byDay = new Map(data.daily.map((item) => [item.day, item]));
  const daysInRange = periodDays(data.daily, data.range).map((day) => byDay.get(day) ?? { day, sales: 0, value: 0, salesWithCustomer: 0 });
  const by = grouping(daysInRange.length);
  const days = groupDays(daysInRange, by, (items) => ({
    sales: items.reduce((total, item) => total + item.sales, 0),
    value: items.reduce((total, item) => total + item.value, 0),
    salesWithCustomer: items.reduce((total, item) => total + item.salesWithCustomer, 0),
  }));
  const dailyMax = Math.max(1, ...days.map((day) => day.value));
  const showDaily = days.length > 1 && days.some((day) => day.value > 0);
  // A API só separa "quem menos compra" com mais de 10 compradores (senão
  // seriam os mesmos do topo). Loja pequena também quer saber: com 3 ou mais,
  // mostramos os 3 últimos do ranking.
  const bottom = data.bottom.length > 0 ? data.bottom : data.ranking.length >= 3 ? data.ranking.slice(-3).reverse() : [];

  return (
    <div className="stack" style={{ opacity: report.isPlaceholderData ? 0.6 : 1 }}>
      <Card
        title={words.Many}
        subtitle={`${words.Sales} ${text}, pelo preço da hora da ${words.sale}.`}
        actions={<Link to="/app/clientes" className="btn btn--ghost btn--sm no-print">Ver {words.many}</Link>}
      >
        <div className="grid grid--tiles">
          <Tile label={words.Sales} value={fmtInteger(totals.sales)} foot={`${share}% com ${words.one}`} />
          <Tile label={words.reportValue} value={fmtMoney(totals.value, currency)} foot={`${fmtMoney(totals.valueWithCustomer, currency)} com ${words.one}`} />
          <Tile label={words.reportPeople} value={fmtInteger(totals.buyingCustomers)} foot={`de ${plural(data.customers, words.one, words.many)}`} />
          <Tile label={words.average} value={totals.salesWithCustomer > 0 ? fmtMoney(totals.averageTicket, currency) : '—'} foot={`Por ${words.sale} com ${words.one}`} />
        </div>

        {showDaily && (
          <div className="stack stack--tight" style={{ marginTop: 18 }}>
            <div className="strong">{words.reportValue} por {by}{data.range.from === null ? ' (último ano)' : ''}</div>
            <div className="customer-days" aria-hidden="true">
              {days.map((day) => (
                <div
                  key={day.key}
                  className="customer-days__bar"
                  style={{ height: `${Math.max(day.value > 0 ? 4 : 0, Math.round((day.value / dailyMax) * 100))}%` }}
                  title={`${day.title}: ${fmtMoney(day.value, currency)} · ${plural(day.sales, words.sale, words.sales)}, ${fmtInteger(day.salesWithCustomer)} com ${words.one}`}
                />
              ))}
            </div>
            <table className="sr-only">
              <caption>{words.reportValue} por {by}</caption>
              <tbody>
                {days.map((day) => (
                  <tr key={day.key}>
                    <th scope="row">{day.title}</th>
                    <td>{fmtMoney(day.value, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row row--between caption">
              <span>{days[0]?.label ?? ''}</span>
              <span>{days[days.length - 1]?.label ?? ''}</span>
            </div>
          </div>
        )}
      </Card>

      <div className="grid grid--2">
        <Card title={words.most} subtitle={`${words.mostSub} ${text}`}>
          {data.top.length === 0 ? (
            <p className="muted">Nenhuma {words.sale} com {words.one} {text}.</p>
          ) : (
            <div className="hbars">
              {data.top.map((item) => (
                <Link key={item.id} to={`/app/clientes/${item.id}`} className="hbar" title={`${item.name}: ${plural(item.purchases, words.exit, words.exits)}, ${fmtQuantity(item.units)} unidades`}>
                  <span className="truncate">{item.name}</span>
                  <span className="num nowrap strong">{fmtMoney(item.value, currency)}</span>
                  <div className="hbar__track">
                    <div className="hbar__fill" style={{ width: `${((item.value || item.units) / topMax) * 100}%` }} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title={words.least} subtitle={`${words.leastSub} ${text}`}>
            {bottom.length === 0 ? (
              <p className="muted">{words.leastEmpty}</p>
            ) : (
              <ul className="list">
                {bottom.map((item) => (
                  <li key={item.id}>
                    <Link to={`/app/clientes/${item.id}`} className="list__item">
                      <div className="list__main">
                        <div className="list__title truncate">{item.name}</div>
                        <div className="list__sub">{plural(item.purchases, words.exit, words.exits)}</div>
                      </div>
                      <div className="list__meta strong">{fmtMoney(item.value, currency)}</div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={words.gone} subtitle={words.goneSub}>
            {data.inactive.length === 0 ? (
              <p className="muted">{words.goneEmpty}</p>
            ) : (
              <ul className="list">
                {data.inactive.map((item) => (
                  <li key={item.id}>
                    <Link to={`/app/clientes/${item.id}`} className="list__item">
                      <div className="list__main">
                        <div className="list__title truncate">{item.name}</div>
                        <div className="list__sub">{plural(item.purchases, words.exit, words.exits)} no total</div>
                      </div>
                      <div className="list__meta caption nowrap">{item.lastPurchaseAt ? `última em ${fmtDate(item.lastPurchaseAt)}` : ''}</div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
