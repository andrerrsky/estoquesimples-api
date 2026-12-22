import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { api, ApiError, errorMessage } from '../api/client';
import { checkout, getCoupon, getPix } from '../api/promo';
import type { BillingCycle, BillingOverview, CheckoutResult, Entitlement, PaymentView, PromoPrices, SubscriptionState, WorkspacePromo } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon, type IconName } from '../components/Icon';
import { Badge, Card, ConfirmDialog, Field, KeyValue, Meter, Modal, Notice, PageHeader, QueryState, useToast } from '../components/ui';
import { track } from '../lib/analytics';
import { fmtCents, fmtDate, fmtInteger } from '../lib/format';
import { chargeLine, cycleOptions, defaultCycle, maxSavingPct } from '../lib/pricing';
import { BILLING_TYPE, PAYMENT_STATUS, SUBSCRIPTION_STATE, type Tone } from '../lib/labels';
import { clearCoupon, couponErrorMessage, endDayLabel, hasPrices, normalizeCoupon, promoPhase, promoTexts, readCoupon, saveCoupon } from '../lib/promo';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-company.css';
import '../styles/promo.css';

type Cycle = BillingCycle;
type BillingMethod = 'UNDEFINED' | 'PIX' | 'BOLETO' | 'CREDIT_CARD';
type Subscription = NonNullable<BillingOverview['subscription']>;
/** Campanha ativa e com preços, para a empresa elegível. */
type Offer = WorkspacePromo & PromoPrices;
/** Ciclos aceitos com cupom (docs/black-friday-2026.md). */
const COUPON_CYCLES: ReadonlySet<Cycle> = new Set(['MONTHLY', 'YEARLY']);
/** Pix na página: reconsulta a cada 5 s por até 15 min. */
/** Formas aceitas em cada ciclo (a API confere a mesma regra). */
function methodsFor(cycle: Cycle): typeof METHODS {
  return cycle === 'MONTHLY' ? METHODS.filter((item) => item.key === 'CREDIT_CARD') : METHODS;
}

const PIX_POLL_MS = 5_000;
/** A cada quantas conferências automáticas pedir reconsulta ao Asaas (~30 s). */
const PIX_REFRESH_EVERY = 6;
const PIX_TIMEOUT_MS = 15 * 60_000;

const CYCLE_LABEL: Record<string, string> = { MONTHLY: 'Mensal', SEMIANNUALLY: 'Semestral', YEARLY: 'Anual' };
const CYCLE_UNIT: Record<string, string> = { MONTHLY: 'por mês', SEMIANNUALLY: 'a cada 6 meses', YEARLY: 'por ano' };
const PROVIDER_LABEL: Record<string, string> = { asaas: 'Pela web', google_play: 'Google Play' };

/**
 * Formas de pagamento por ciclo (02/12/2026). O mensal é só no cartão: Pix e
 * boleto mensais dependem de a pessoa lembrar de pagar todo mês, e a API
 * recusa a combinação. No semestral e no anual o Pix é pagamento único e o
 * banco já oferece o Pix Automático para a renovação.
 */
const METHODS: Array<{ key: BillingMethod; label: string; hint: string }> = [
  { key: 'PIX', label: 'Pix', hint: 'Liberado na hora, pagamento único. Ao pagar, seu banco pode oferecer o Pix Automático para a renovação.' },
  { key: 'CREDIT_CARD', label: 'Cartão de crédito', hint: 'Renova sozinho. Digitado na página segura do Asaas.' },
  { key: 'BOLETO', label: 'Boleto', hint: 'A confirmação pode levar até 3 dias úteis.' },
];

const onlyDigits = (value: string): string => value.replace(/\D+/g, '');

const ORIGIN_KEY = 'es_plano_origem';

/**
 * De onde a pessoa veio para o plano (`?origem=limite_produtos`, aviso da
 * equipe…). Fica na sessão para o checkout saber, mesmo depois de a URL
 * perder o parâmetro.
 */
/**
 * Conversão de compra, no máximo uma vez por cobrança neste navegador (duas
 * abas ou a volta do Asaas não contam em dobro). `transaction_id` deixa o GA
 * descartar repetições que escaparem.
 */
function trackPurchaseOnce(sub: { id: string; billingCycle: string | null; priceCents: number | null }): void {
  const key = `es_compra_${sub.id}`;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // sem armazenamento: registra assim mesmo; o transaction_id evita o dobro no GA
  }
  track('purchase.completed', { cycle: sub.billingCycle ?? 'MONTHLY', value: (sub.priceCents ?? 0) / 100, currency: 'BRL', transaction_id: sub.id, origin: originOf() });
}

/**
 * Título da página conforme o que trouxe a pessoa (como no app): quem chegou
 * pelo teto ou pela análise lê sobre o problema que acabou de ter.
 */
function headlineFor(origin: string): { title: string; subtitle: string } {
  if (origin.startsWith('analise')) {
    return {
      title: 'Veja onde está o dinheiro do seu estoque',
      subtitle: 'A Análise Avançada mostra o que está parado, o que vende mais e quando cada produto vai acabar, com os seus números. Vem no plano Equipe, com produtos sem limite e conferências sem limite.',
    };
  }
  if (origin.startsWith('clientes')) {
    return {
      title: 'Cadastre todos os seus clientes',
      subtitle: 'No gratuito cabem 5. Com o plano Equipe os clientes não têm limite, e você vê quem compra mais, quem sumiu e o que cada um leva — além de produtos sem limite e da Análise Avançada.',
    };
  }
  if (/emprestimos|caminhoes/.test(origin)) {
    const loans = origin.includes('emprestimos');
    return {
      title: loans ? 'Saiba com quem está cada item' : 'Saiba quanto cada caminhão está levando',
      subtitle: loans
        ? 'Marque a saída que vai voltar, veja o que falta devolver e dê baixa em um toque. Vem no plano Equipe, com produtos sem limite e a Análise Avançada.'
        : 'Cadastre o peso que cada caminhão aguenta e receba o aviso antes de passar do limite. Vem no plano Equipe, com produtos sem limite e a Análise Avançada.',
    };
  }
  if (origin.startsWith('limite')) {
    return {
      title: 'Você chegou ao limite do plano gratuito',
      subtitle: 'Nada foi apagado. Se você usa o app, a sincronização com a nuvem fica pausada até assinar. Com o plano Equipe ela volta na hora, sem limite de produtos, com a Análise Avançada e conferências sem limite.',
    };
  }
  return {
    title: 'Cadastre o estoque inteiro e veja onde está o seu dinheiro',
    subtitle: 'O Equipe tira o limite de produtos, liga a Análise Avançada e libera conferências sem limite. Vale para quem toca a loja sozinho e para quem tem ajuda.',
  };
}

function originOf(): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('origem');
    if (fromUrl) {
      const clean = fromUrl.replace(/[^a-z0-9_]/gi, '').slice(0, 40) || 'plano';
      sessionStorage.setItem(ORIGIN_KEY, clean);
      return clean;
    }
    return sessionStorage.getItem(ORIGIN_KEY) ?? 'plano';
  } catch {
    return 'plano';
  }
}

/** CPF (000.000.000-00) até 11 dígitos; a partir do 12º vira CNPJ (00.000.000/0000-00). */
function maskDocument(value: string): string {
  const d = onlyDigits(value).slice(0, 14);
  if (d.length <= 11) {
    const groups = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join('.');
    return d.length > 9 ? `${groups}-${d.slice(9)}` : groups;
  }
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}${d.length > 12 ? `-${d.slice(12)}` : ''}`;
}

/** (11) 91234-5678 ou (11) 3456-7890. */
function maskPhone(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length <= 2) return d;
  const rest = d.slice(2);
  const split = rest.length > 8 ? 5 : 4;
  return `(${d.slice(0, 2)}) ${rest.length > split ? `${rest.slice(0, split)}-${rest.slice(split)}` : rest}`;
}

/** A URL da fatura vem do provedor; só `http(s)` vira link ou destino de aba. */
function safeUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** MB com vírgula; acima de 1.000 vira GB. */
const fmtMb = (mb: number): string => (mb >= 1000 ? `${(mb / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB` : `${mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`);

const paymentStatus = (status: string): { label: string; tone: Tone } => PAYMENT_STATUS[status] ?? { label: status, tone: 'neutral' };
const subscriptionState = (state: string): { label: string; tone: Tone } =>
  (SUBSCRIPTION_STATE as Record<string, { label: string; tone: Tone }>)[state] ?? { label: state, tone: 'neutral' };

/**
 * Plano e assinatura da empresa. É a tela onde a pessoa decide pagar, então
 * tudo o que aparece vem da API: preço, limites, estado e cobranças. O
 * pagamento acontece na página do Asaas (fatura hospedada) — esta aplicação
 * nunca vê dados de cartão. Assinatura feita no Google Play aparece só para
 * consulta: quem gerencia é a Play Store.
 */
export function PlanPage() {
  const { workspace, workspaceId, base, can, entitlement, isPaid, refresh } = useCurrentWorkspace();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();

  const canView = can('assinatura.ver');
  const canManage = can('assinatura.gerenciar');

  const overview = useQuery({
    queryKey: ['billing', workspaceId],
    queryFn: () => api.get<BillingOverview>(`${base}/billing/web`),
    enabled: canView,
    // Enquanto a fatura não é paga, a tela confere sozinha a cada 10 s — só
    // com a aba visível. É a leitura comum (barata); reconsultar o provedor
    // fica para o botão "Já paguei", que a API limita por minuto.
    refetchInterval: (query) => (query.state.data?.subscription?.state === 'pendente' ? 10_000 : false),
    refetchIntervalInBackground: false,
  });

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  /** Ciclo já escolhido no cartão da campanha. */
  const [presetCycle, setPresetCycle] = useState<Cycle | null>(null);
  /** QR Code do Pix aberto na página (`fallbackUrl`: fatura, se o Pix não carregar). */
  const [pix, setPix] = useState<{ fallbackUrl: string | null } | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  /** Fatura recém-criada cuja aba o navegador não deixou abrir. */
  const [blockedInvoice, setBlockedInvoice] = useState<string | null>(null);

  const data = overview.data;
  const sub = data?.subscription ?? null;
  const byGoogle = sub !== null && (sub.managedBy === 'google_play' || sub.provider === 'google_play');
  const openPayment = data?.openPayment ?? null;
  const state: SubscriptionState = sub?.state ?? entitlement?.state ?? 'sem_assinatura';

  // Assinatura mudou de estado (pagamento confirmado, atraso, fim): o plano
  // em vigor mudou junto, e o resto da aplicação precisa saber.
  const seen = useRef<{ workspaceId: string; state: string | null } | null>(null);
  useEffect(() => {
    if (!data) return;
    const current = data.subscription?.state ?? null;
    const previous = seen.current;
    seen.current = { workspaceId, state: current };
    if (previous && previous.workspaceId === workspaceId && previous.state !== current) {
      void refresh();
      // Pagamento confirmado nesta visita: a conversão que o funil mede.
      const paid = data.subscription;
      if (previous.state === 'pendente' && current === 'ativa' && paid?.provider === 'asaas') trackPurchaseOnce(paid);
      // Pago: o cupom guardado já cumpriu o papel.
      if (current === 'ativa') clearCoupon();
    }
  }, [data, workspaceId, refresh]);

  const tracked = useRef(false);
  useEffect(() => {
    if (tracked.current || !entitlement) return;
    tracked.current = true;
    if (!entitlement.active) track('paywall.viewed', { trigger: originOf() === 'plano' ? 'web_plan' : originOf() });
  }, [entitlement]);

  const afterChange = async (fresh?: BillingOverview) => {
    if (fresh) queryClient.setQueryData(['billing', workspaceId], fresh);
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['billing', workspaceId] }), refresh()]);
  };

  // Reconsulta o provedor. Vale para quem pagou e não quer esperar o aviso
  // automático, e para a volta da página de pagamento.
  const sync = useMutation({
    mutationFn: () => api.post<BillingOverview>(`${base}/billing/web/refresh`),
    onSuccess: async (fresh) => {
      await afterChange(fresh);
      const now = fresh.subscription?.state;
      if (now === 'ativa') {
        setBlockedInvoice(null);
        toast.success('Pagamento confirmado. O plano Equipe está ativo.');
      } else if (now === 'pendente') {
        toast.push('Ainda não recebemos a confirmação do pagamento. Esta página atualiza sozinha quando ela chegar.');
      } else {
        toast.push('Situação da assinatura atualizada.');
      }
    },
    onError: (error) => toast.error(error),
  });

  // Assinatura da web que ficou ativa nas últimas 24 h e ainda não foi
  // contada neste navegador: quem volta do Asaas com o webhook já processado
  // chega com ela ativa e a passagem de pendente para ativa não é vista.
  useEffect(() => {
    const paid = data?.subscription;
    if (!paid || paid.provider !== 'asaas' || paid.state !== 'ativa' || !paid.startedAt) return;
    if (Date.now() - new Date(paid.startedAt).getTime() < 86_400_000) trackPurchaseOnce(paid);
  }, [data]);

  // Volta da página de pagamento (`?pagamento=concluido`): reconsulta uma vez
  // e limpa o endereço, para um recarregar não repetir a chamada.
  const returned = useRef(false);
  useEffect(() => {
    if (params.get('pagamento') !== 'concluido' || returned.current) return;
    returned.current = true;
    if (canView) sync.mutate();
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('pagamento');
        return next;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const cancel = async () => {
    const fresh = await api.post<BillingOverview>(`${base}/billing/web/cancel`);
    setBlockedInvoice(null);
    await afterChange(fresh);
    const now = fresh.subscription?.state;
    toast.push(
      now === 'cancelada_mas_ativa'
        ? `Renovação cancelada. O plano Equipe vale até ${fmtDate(fresh.subscription?.currentPeriodEnd)}.`
        : 'Assinatura cancelada. A empresa está no plano gratuito.',
    );
  };

  const onCheckoutDone = async (result: CheckoutResult, opened: boolean, method: BillingMethod) => {
    setCheckoutOpen(false);
    const url = safeUrl(result.payment?.invoiceUrl);
    // Pix: o QR Code aparece aqui mesmo; cartão e boleto seguem na fatura do Asaas.
    if (method === 'PIX' && result.payment) {
      setBlockedInvoice(null);
      setPix({ fallbackUrl: url });
    } else {
      setPix(null);
      setBlockedInvoice(!opened && url ? url : null);
    }
    await afterChange();
    if (!result.payment) toast.success('Assinatura registrada. A primeira cobrança aparece aqui quando for gerada.');
    else if (opened) toast.push('A fatura abriu em outra aba. Depois de pagar, volte para esta página.');
  };

  const openCheckout = (cycle: Cycle | null = null) => {
    setPresetCycle(cycle);
    setCheckoutOpen(true);
  };

  const checkoutAvailable = data?.checkoutAvailable ?? false;
  // A API aceita nova contratação sem assinatura viva ou com a renovação já
  // cancelada (a nova começa a cobrar quando o período pago acabar).
  const canSubscribe = canManage && checkoutAvailable && !byGoogle && (sub === null || sub.state === 'cancelada_mas_ativa');
  // Antes de pagar ainda dá para trocar ciclo ou forma de pagamento: a API cancela a pendente e cria outra.
  const canChangePending = canManage && checkoutAvailable && !byGoogle && sub?.state === 'pendente';
  const canCancel = canManage && sub !== null && !byGoogle && sub.state !== 'cancelada_mas_ativa';
  // Assinatura anterior que terminou, quando não há nenhuma viva.
  const lastEnded = data && !sub ? data.history[0] : undefined;

  const productLimit = entitlement?.limits.products ?? null;
  const memberLimit = entitlement?.limits.members ?? null;
  const onFreePlan = entitlement ? entitlement.planKey === 'gratuito' : !isPaid;

  const details: Array<{ label: string; value: ReactNode }> = [];
  if (sub) {
    details.push({ label: 'Assinatura', value: byGoogle ? 'Google Play' : (PROVIDER_LABEL[sub.provider] ?? sub.provider) });
    if (sub.priceCents !== null) {
      details.push({ label: 'Valor', value: `${fmtCents(sub.priceCents)}${sub.billingCycle ? ` ${CYCLE_UNIT[sub.billingCycle] ?? ''}` : ''}` });
    } else if (sub.billingCycle) {
      details.push({ label: 'Ciclo', value: CYCLE_LABEL[sub.billingCycle] ?? sub.billingCycle });
    }
    if (sub.billingType) details.push({ label: 'Forma de pagamento', value: BILLING_TYPE[sub.billingType] ?? sub.billingType });
    if (sub.startedAt) details.push({ label: 'Assinante desde', value: fmtDate(sub.startedAt) });
    if (sub.currentPeriodEnd) details.push({ label: sub.state === 'cancelada_mas_ativa' ? 'Plano ativo até' : 'Período pago até', value: fmtDate(sub.currentPeriodEnd) });
    if (sub.state === 'carencia' && sub.graceUntil) details.push({ label: 'Acesso da equipe mantido até', value: fmtDate(sub.graceUntil) });
    if (sub.autoRenewing && sub.nextDueDate && sub.state !== 'suspensa') details.push({ label: 'Próximo vencimento', value: fmtDate(sub.nextDueDate) });
    if (sub.canceledAt) details.push({ label: 'Renovação cancelada em', value: fmtDate(sub.canceledAt) });
    if (data?.customer && !byGoogle) {
      details.push({ label: 'Pagador', value: `${data.customer.name} · ${data.customer.documentType} ${data.customer.documentHint}` });
    }
  }

  const loadingOverview = canView && (overview.isLoading || (overview.error !== null && !data));

  // Campanha (Black Friday): só para quem pode contratar agora e com a empresa elegível.
  const promo = data?.promo ?? null;
  const offer: Offer | null =
    promo && promo.active && promo.eligible && hasPrices(promo) && promoPhase(promo) === 'active' && (canSubscribe || canChangePending) ? (promo as Offer) : null;
  const offerCode = offer?.code ?? null;
  const offerSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!offerCode || offerSeen.current === offerCode) return;
    offerSeen.current = offerCode;
    track('promo.banner_viewed', { surface: 'web_plano', campaign: offerCode });
  }, [offerCode]);
  const pickOffer = (cycle: Cycle) => {
    if (!offer?.code) return;
    saveCoupon(offer.code, offer.endsAt);
    track('promo.banner_clicked', { surface: 'web_plano', campaign: offer.code, cycle });
    openCheckout(cycle);
  };
  const showPix = pix !== null;

  return (
    <div className="page">
      <PageHeader
        title={entitlement?.active ? 'Plano' : headlineFor(originOf()).title}
        subtitle={entitlement?.active
          ? `Assinatura de ${workspace.name}. O plano é da empresa: vale para todas as pessoas da equipe.`
          : offer
            ? 'O plano é da empresa e vale no app e no computador.'
            : `Plano de ${workspace.name}. ${headlineFor(originOf()).subtitle}`}
      />

      {!canManage && (
        <Notice tone="info">
          {canView
            ? 'Só o proprietário da empresa gerencia o plano. Você pode acompanhar a situação por aqui.'
            : 'Só o proprietário da empresa gerencia o plano, e o seu papel não mostra os detalhes da assinatura.'}
        </Notice>
      )}

      {blockedInvoice && (
        <Notice
          tone="warning"
          title="O navegador bloqueou a abertura da fatura"
          action={
            <a className="btn btn--primary btn--sm" href={blockedInvoice} target="_blank" rel="noopener noreferrer" onClick={() => setBlockedInvoice(null)}>
              <Icon name="external" size={15} /> Abrir fatura
            </a>
          }
        >
          A assinatura foi registrada. Abra a fatura por este botão para pagar.
        </Notice>
      )}

      {offer && <PromoCard offer={offer} onPick={pickOffer} freeLimits={onFreePlan ? entitlement?.limits ?? null : null} />}

      {showPix && (
        <PixPanel
          workspaceId={workspaceId}
          base={base}
          fallbackUrl={pix?.fallbackUrl ?? safeUrl(openPayment?.invoiceUrl)}
          onPaid={(fresh) => void afterChange(fresh)}
          onClose={() => setPix(null)}
        />
      )}

      {!offer && <Card>
        <div className="plan-current">
          <div className="stack">
            <div>
              <div className="caption">Plano atual</div>
              <div className="row row--wrap" style={{ marginTop: 4 }}>
                <span className="plan-current__name">{entitlement ? (isPaid ? 'Equipe' : 'Gratuito') : '—'}</span>
                {state !== 'sem_assinatura' && <Badge tone={subscriptionState(state).tone}>{subscriptionState(state).label}</Badge>}
              </div>
              {entitlement && (
                <p className="muted" style={{ marginTop: 6, fontSize: 'var(--fs-supporting)' }}>
                  {isPaid
                    ? 'Equipe liberada, com o mesmo estoque para todas as pessoas, no celular e no computador.'
                    : 'Estoque na nuvem para o proprietário, no celular e no computador.'}
                </p>
              )}
            </div>
            {details.length > 0 && <KeyValue items={details} />}
            {(canCancel || canChangePending) && (
              <div className="row row--wrap">
                {canChangePending && (
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => openCheckout()}>
                    Trocar ciclo ou forma de pagamento
                  </button>
                )}
                {canCancel && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCancelOpen(true)}>
                    {sub?.state === 'pendente' ? 'Cancelar pedido' : 'Cancelar assinatura'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="plan-usage">
            <div>
              <div className="plan-usage__row">
                <span>Produtos na nuvem</span>
                <strong>{entitlement ? (productLimit !== null ? `${fmtInteger(entitlement.usage.products)} de ${fmtInteger(productLimit)}` : fmtInteger(entitlement.usage.products)) : '—'}</strong>
              </div>
              {entitlement && productLimit !== null ? <Meter value={entitlement.usage.products} max={productLimit} /> : <div className="caption" style={{ marginTop: 4 }}>{entitlement ? 'Sem limite neste plano' : ''}</div>}
            </div>
            <div>
              <div className="plan-usage__row">
                <span>Pessoas na empresa</span>
                <strong>{entitlement ? (memberLimit !== null && memberLimit > 0 ? `${fmtInteger(entitlement.usage.members)} de ${fmtInteger(memberLimit)}` : fmtInteger(entitlement.usage.members)) : '—'}</strong>
              </div>
              {entitlement && memberLimit !== null && memberLimit > 0 ? (
                <Meter value={entitlement.usage.members} max={memberLimit} />
              ) : (
                <div className="caption" style={{ marginTop: 4 }}>
                  {!entitlement ? '' : memberLimit === null ? 'Sem limite neste plano' : 'No plano gratuito, só o proprietário usa a nuvem'}
                </div>
              )}
            </div>
            {entitlement && entitlement.limits.images !== 0 && (
              <div>
                <div className="plan-usage__row">
                  <span>Espaço de fotos</span>
                  <strong>
                    {entitlement.limits.images !== null ? `${fmtMb(entitlement.usage.images)} de ${fmtMb(entitlement.limits.images)}` : fmtMb(entitlement.usage.images)}
                  </strong>
                </div>
                {entitlement.limits.images !== null ? <Meter value={entitlement.usage.images} max={entitlement.limits.images} /> : <div className="caption" style={{ marginTop: 4 }}>Sem limite neste plano</div>}
              </div>
            )}
          </div>
        </div>
      </Card>}

      {loadingOverview ? (
        <Card flush>
          <QueryState loading={overview.isLoading} error={overview.error} onRetry={() => void overview.refetch()} />
        </Card>
      ) : (
        <>
          {sub && (
            <StateNotice
              sub={sub}
              byGoogle={byGoogle}
              hasOpenPayment={openPayment !== null}
              canManage={canManage}
              refreshing={sync.isPending}
              onRefresh={() => sync.mutate()}
            />
          )}

          {lastEnded && (lastEnded.state === 'expirada' || lastEnded.state === 'reembolsada') && (
            <Notice tone="info" title={lastEnded.state === 'reembolsada' ? 'O último pagamento foi estornado' : 'A assinatura anterior terminou'}>
              {lastEnded.state === 'reembolsada'
                ? 'Com o estorno, a empresa voltou ao plano gratuito.'
                : `O plano Equipe ${lastEnded.currentPeriodEnd ? `valeu até ${fmtDate(lastEnded.currentPeriodEnd)}` : 'foi encerrado'} e a empresa voltou ao plano gratuito.`}{' '}
              Nada foi apagado: produtos, histórico e equipe continuam guardados.
              {canSubscribe ? ' Você pode assinar de novo quando quiser.' : ''}
            </Notice>
          )}

          {sub && !byGoogle && openPayment && !showPix && (
            <PaymentPanel
              payment={openPayment}
              sub={sub}
              refreshing={sync.isPending}
              onRefresh={() => sync.mutate()}
              onShowPix={openPayment.billingType === 'PIX' && sub.state === 'pendente' ? () => setPix({ fallbackUrl: safeUrl(openPayment.invoiceUrl) }) : undefined}
            />
          )}

          {data && !data.checkoutAvailable && !sub && (
            <Notice tone="info" title="A assinatura pela web ainda não está disponível">
              Por enquanto, o plano Equipe é assinado no aplicativo Android, pelo Google Play. A assinatura é da empresa: depois de assinar
              no celular, o plano vale também aqui, no navegador e no web app.
            </Notice>
          )}

          {!offer && <PlanComparison
            pricing={data && data.checkoutAvailable ? data.pricing : null}
            current={entitlement ? (isPaid ? 'paid' : 'free') : null}
            freeProductLimit={onFreePlan ? productLimit : undefined}
            freeAnalysis={onFreePlan ? (entitlement?.features['analise.avancada']?.enabled ?? false) : false}
            paidProductLimit={!onFreePlan ? productLimit : null}
            action={
              canSubscribe ? (
                <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => openCheckout()}>
                  {sub?.state === 'cancelada_mas_ativa' ? 'Assinar de novo' : 'Assinar o plano Equipe'}
                </button>
              ) : isPaid ? (
                <p className="caption">Este é o plano da empresa hoje.</p>
              ) : sub?.state === 'pendente' ? (
                <p className="caption">Seu pedido está aguardando o pagamento da fatura.</p>
              ) : !canManage ? (
                <p className="caption">Só o proprietário da empresa pode assinar.</p>
              ) : data && !data.checkoutAvailable ? (
                <p className="caption">Assine pelo aplicativo Android (Google Play).</p>
              ) : null
            }
          />}

          {data && data.payments.length > 0 && <PaymentsCard payments={data.payments} />}
          {data && data.history.length > 0 && <HistoryCard history={data.history} />}
        </>
      )}

      {data && (
        <CheckoutDialog
          open={checkoutOpen}
          overview={data}
          offer={offer}
          presetCycle={presetCycle}
          onClose={() => setCheckoutOpen(false)}
          onDone={(result, opened, method) => void onCheckoutDone(result, opened, method)}
        />
      )}

      <ConfirmDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={sub?.state === 'pendente' ? 'Cancelar o pedido?' : 'Cancelar a assinatura?'}
        confirmLabel={sub?.state === 'pendente' ? 'Cancelar pedido' : 'Cancelar assinatura'}
        danger
        onConfirm={cancel}
      >
        {sub?.state === 'pendente' ? (
          <ul className="plain-list">
            <li>O pedido é cancelado e a fatura em aberto deixa de valer.</li>
            <li>A empresa continua no plano gratuito. Você pode assinar de novo quando quiser.</li>
          </ul>
        ) : (
          <ul className="plain-list">
            {sub?.state === 'ativa' && sub.currentPeriodEnd ? (
              <li>
                O plano Equipe continua valendo até <strong>{fmtDate(sub.currentPeriodEnd)}</strong>, fim do período já pago. Não são geradas novas cobranças.
              </li>
            ) : sub?.state === 'suspensa' ? (
              <li>A assinatura é encerrada agora e a fatura em aberto deixa de valer. A empresa já está no plano gratuito e continua nele.</li>
            ) : (
              <li>Não há período pago em vigor: a assinatura é encerrada agora, a fatura em aberto deixa de valer e a empresa volta ao plano gratuito.</li>
            )}
            <li>No plano gratuito, só o proprietário acessa o estoque na nuvem. As outras pessoas da equipe ficam sem acesso.</li>
            <li>Nada é apagado: produtos, histórico e equipe continuam guardados, e você pode assinar de novo quando quiser.</li>
          </ul>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** O que cada estado da assinatura significa para a pessoa e o que ela pode fazer. */
function StateNotice({
  sub,
  byGoogle,
  hasOpenPayment,
  canManage,
  refreshing,
  onRefresh,
}: {
  sub: Subscription;
  byGoogle: boolean;
  hasOpenPayment: boolean;
  canManage: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  if (byGoogle) {
    const trouble = sub.state === 'carencia' || sub.state === 'suspensa' || sub.state === 'pendente';
    return (
      <Notice tone={trouble ? 'warning' : 'info'} title="Assinatura feita pelo Google Play">
        {sub.state === 'carencia' && 'O Google não conseguiu cobrar a renovação. '}
        {sub.state === 'suspensa' && 'O pagamento não foi identificado e a empresa está no plano gratuito até ele ser regularizado. '}
        {sub.state === 'pendente' && 'A compra ainda não foi concluída no Google Play. '}
        {sub.state === 'cancelada_mas_ativa' && `A renovação foi cancelada; o plano vale até ${fmtDate(sub.currentPeriodEnd)}. `}
        Para trocar a forma de pagamento, renovar ou cancelar, abra a Play Store no celular, em Pagamentos e assinaturas, ou use o
        aplicativo Estoque Simples no Android. Por aqui a assinatura aparece só para consulta.
      </Notice>
    );
  }

  const refreshButton = (
    <button type="button" className="btn btn--secondary btn--sm" onClick={onRefresh} disabled={refreshing}>
      {refreshing ? 'Atualizando…' : 'Atualizar'}
    </button>
  );

  switch (sub.state) {
    case 'pendente':
      return (
        <Notice tone="warning" title="Falta só o pagamento" action={hasOpenPayment ? undefined : refreshButton}>
          {hasOpenPayment
            ? 'O plano Equipe é liberado assim que o pagamento da fatura for confirmado. Esta página atualiza sozinha.'
            : 'O pedido foi registrado, mas a fatura ainda não apareceu por aqui. Atualize em alguns instantes.'}
        </Notice>
      );
    case 'carencia':
      return (
        <Notice tone="warning" title="Pagamento em atraso" action={hasOpenPayment ? undefined : refreshButton}>
          A última cobrança não foi paga. {sub.graceUntil ? `A equipe continua com acesso até ${fmtDate(sub.graceUntil)}; ` : ''}
          depois disso a empresa volta ao plano gratuito até a fatura ser paga. Nada é apagado.
        </Notice>
      );
    case 'suspensa':
      return (
        <Notice
          tone="error"
          title="Plano Equipe suspenso"
          action={hasOpenPayment ? undefined : <Link to="/app/suporte" className="btn btn--secondary btn--sm">Falar com o suporte</Link>}
        >
          {hasOpenPayment
            ? 'O pagamento não foi identificado e a empresa voltou ao plano gratuito. Nada foi apagado: pague a fatura em aberto para reativar.'
            : 'O plano está suspenso e a empresa voltou ao plano gratuito. Nada foi apagado. Não há fatura em aberto para pagar; fale com o suporte para regularizar.'}
        </Notice>
      );
    case 'cancelada_mas_ativa':
      return (
        <Notice tone="info" title="Renovação cancelada">
          O plano Equipe continua ativo até {fmtDate(sub.currentPeriodEnd)}. Depois dessa data a empresa volta ao plano gratuito, sem
          apagar nada.{canManage ? ' Se mudar de ideia, dá para assinar de novo: a nova assinatura só começa a ser cobrada no fim do período já pago.' : ''}
        </Notice>
      );
    default:
      return null;
  }
}

/** Cobrança em aberto: valor, vencimento e o caminho para pagar. */
function PaymentPanel({
  payment,
  sub,
  refreshing,
  onRefresh,
  onShowPix,
}: {
  payment: PaymentView;
  sub: Subscription;
  refreshing: boolean;
  onRefresh: () => void;
  /** Cobrança Pix do pedido: mostra o QR Code aqui mesmo. */
  onShowPix?: () => void;
}) {
  const url = safeUrl(payment.invoiceUrl);
  const late = payment.status === 'OVERDUE' || sub.state === 'carencia' || sub.state === 'suspensa';
  const title = late ? 'Fatura vencida' : sub.state === 'pendente' ? 'Fatura da assinatura' : 'Próxima fatura';
  const status = paymentStatus(payment.status);
  return (
    <section className={`pay-panel ${late ? 'pay-panel--late' : ''}`} aria-label={title}>
      <div style={{ minWidth: 0 }}>
        <div className="row row--wrap" style={{ gap: 8 }}>
          <span className="strong">{title}</span>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <div className="pay-panel__value" style={{ marginTop: 6 }}>{fmtCents(payment.valueCents)}</div>
        <div className="caption" style={{ marginTop: 2 }}>
          {payment.dueDate ? `Vencimento em ${fmtDate(payment.dueDate)}` : 'Sem data de vencimento'}
          {payment.billingType ? ` · ${BILLING_TYPE[payment.billingType] ?? payment.billingType}` : ''}
        </div>
      </div>
      <div className="pay-panel__actions">
        {onShowPix && (
          <button type="button" className="btn btn--primary" onClick={onShowPix}>
            Mostrar QR Code do Pix
          </button>
        )}
        {url ? (
          <a className={`btn ${onShowPix ? 'btn--secondary' : 'btn--primary'}`} href={url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={16} /> Abrir fatura
          </a>
        ) : (
          <span className="caption">O link da fatura ainda não está disponível.</span>
        )}
        <button type="button" className="btn btn--secondary" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? 'Atualizando…' : 'Já paguei, atualizar'}
        </button>
      </div>
    </section>
  );
}

/**
 * Cartão único da oferta, no lugar da comparação de planos: o valor por mês do
 * anual em destaque (é assim que o lojista compara preço), o total à vista
 * pequeno logo abaixo e um só botão. O mensal fica num link discreto.
 */
/**
 * O que muda ao assinar, em frases curtas: o ganho em negrito e, para quem
 * está no gratuito, o limite de hoje ("No grátis: até 30 produtos"), em cinza
 * e sem risco — o risco já é do preço antigo. A ordem começa pelo que serve a
 * quem trabalha sozinho (94% das empresas); equipe fica por último. Os números
 * vêm dos direitos da empresa (Painel › Planos), não do código. Celular e
 * computador não entra: o grátis também tem.
 */
function EquipeBenefits({ freeLimits }: { freeLimits: Entitlement['limits'] | null }) {
  const today = (limit: number | null | undefined, unit: string) =>
    freeLimits && typeof limit === 'number' ? `No grátis: até ${fmtInteger(limit)} ${unit}` : null;
  const items: Array<{ icon: IconName; title: string; text: string; now?: string | null }> = [
    { icon: 'box', title: 'Produtos sem limite', text: 'Cadastre tudo o que vende, sem teto.', now: today(freeLimits?.products, 'produtos') },
    { icon: 'trend', title: 'Análise Avançada', text: 'O que mais vende, o que está parado e quando cada produto vai acabar.' },
    { icon: 'check', title: 'Conferências sem limite', text: 'Conte o estoque quando quiser, com histórico.', now: freeLimits ? 'No grátis: 3 por mês' : null },
    { icon: 'user', title: 'Clientes sem limite', text: 'Quem comprou o quê, quando e quanto.', now: today(freeLimits?.customers, 'clientes') },
    { icon: 'tool', title: 'Empréstimos e caminhões', text: 'Quem pegou, o que falta devolver e quanto cada caminhão leva.' },
    { icon: 'camera', title: 'Mais espaço para fotos', text: '5.000 MB para as fotos dos produtos.', now: freeLimits && typeof freeLimits.images === 'number' ? `No grátis: ${fmtInteger(freeLimits.images)} MB` : null },
    { icon: 'palette', title: 'Sua marca no app e na web', text: 'Seu logo e suas cores.' },
    { icon: 'users', title: 'Ajuda na loja, se precisar', text: 'Pessoas sem limite, e não se cobra por pessoa.', now: freeLimits ? 'No grátis: só você' : null },
  ];
  return (
    <section className="equipe-benefits" aria-labelledby="equipe-benefits-title">
      <h2 id="equipe-benefits-title" className="equipe-benefits__title">O que muda quando você assina</h2>
      <ul className="equipe-benefits__list">
        {items.map((item) => (
          <li key={item.title} className="equipe-benefits__item">
            <span className="equipe-benefits__icon" aria-hidden="true">
              <Icon name={item.icon} size={18} />
            </span>
            <span>
              <strong>{item.title}</strong>
              <span className="equipe-benefits__text">{item.text}</span>
              {item.now && <span className="equipe-benefits__now">{item.now}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Respostas curtas, perto do botão, ao que costuma travar a compra: quem
 * cobra, se dá para sair, como pagar e o que acontece com os dados.
 */
function TrustRow() {
  return (
    <ul className="trust-row" aria-label="Antes de assinar">
      <li><Icon name="lock" size={15} /> Pagamento pelo Asaas</li>
      <li><Icon name="refresh" size={15} /> Sem fidelidade: cancele quando quiser</li>
      <li><Icon name="card" size={15} /> Anual: Pix, cartão ou boleto · Mensal: cartão</li>
      <li><Icon name="shield" size={15} /> Se cancelar, nada é apagado</li>
    </ul>
  );
}

function PromoCard({ offer, onPick, freeLimits }: { offer: Offer; onPick: (cycle: Cycle) => void; freeLimits: Entitlement['limits'] | null }) {
  const until = endDayLabel(offer.endsAt);
  const t = promoTexts(offer);
  // O selo mede o mesmo desconto do preço riscado logo abaixo (cheio − oferta
  // do anual). Comparar com o mensal dava um percentual maior que a conta que
  // o cliente faz na tela, e parecia truque.
  const savedCents = Math.max(0, offer.yearly.fullCents - offer.yearly.promoCents);
  return (
    <section className="promo-hero" aria-labelledby="promo-card-title">
      <div className="promo-hero__top">
      <div className="promo-hero__eyebrow">
        <span className="promo-bar__tag">{offer.label ?? 'Oferta'}</span>
        {until && <span>até {until}</span>}
      </div>
      <h2 id="promo-card-title" className="sr-only">Plano Equipe anual com desconto</h2>
      <div className="promo-hero__price">
        <span>{t.yearlyPerMonth}</span>
        <small>/mês</small>
        {savedCents > 0 && <span className="promo-bar__tag">{fmtCents(savedCents).replace(/,00$/, '')} de desconto</span>}
      </div>
      <p className="promo-hero__total">
        Você paga <s>{t.yearlyFull}</s> <strong>{t.yearlyPromo}</strong> agora e fica 12 meses sem outra cobrança. Depois de um ano, renova por {t.yearlyFull}, e a gente avisa antes.
      </p>
      <p className="promo-hero__who">Para quem trabalha sozinho ou com equipe.</p>
      <button type="button" className="btn btn--promo btn--lg btn--block" onClick={() => onPick('YEARLY')}>
        Assinar o anual por {t.yearlyPromo}
      </button>
      <button type="button" className="promo-hero__alt" onClick={() => onPick('MONTHLY')}>
        Prefere pagar por mês? {t.monthlyFirst} {t.monthlyFirstLabel === '1º mês' ? 'no' : 'nos'} {t.monthlyFirstLabel}, depois {t.monthlyFull}
      </button>
      </div>
      <div className="promo-hero__body">
        <EquipeBenefits freeLimits={freeLimits} />
        <div className="promo-hero__close">
          <button type="button" className="btn btn--promo btn--lg" onClick={() => onPick('YEARLY')}>
            Assinar o anual por {t.yearlyPromo}
          </button>
          <TrustRow />
        </div>
      </div>
    </section>
  );
}

/**
 * Pix na própria página: QR Code e "copia e cola" da cobrança em aberto. A
 * cada 5 s (aba visível, até 15 min) reconsulta o provedor; "Já paguei"
 * confere na hora. Se o Pix não carregar, cai no link da fatura do Asaas.
 */
function PixPanel({
  workspaceId,
  base,
  fallbackUrl,
  onPaid,
  onClose,
}: {
  workspaceId: string;
  base: string;
  fallbackUrl: string | null;
  onPaid: (fresh: BillingOverview) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const pix = useQuery({ queryKey: ['billing', workspaceId, 'pix'], queryFn: () => getPix(workspaceId), retry: 1, staleTime: 5 * 60_000 });
  const [paid, setPaid] = useState(false);
  const [checking, setChecking] = useState(false);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);
  const inFlight = useRef(false);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  // A conferência automática lê a visão da empresa (atualizada pelo webhook
  // do Asaas, sem o limite estrito por minuto) e só a cada ~30 s pede ao
  // servidor que reconsulte o Asaas, para o caso de o webhook atrasar.
  const ticks = useRef(0);
  const check = async (manual: boolean): Promise<void> => {
    if (inFlight.current || paid) return;
    inFlight.current = true;
    if (manual) setChecking(true);
    try {
      ticks.current += 1;
      const askProvider = manual || ticks.current % PIX_REFRESH_EVERY === 0;
      const fresh = askProvider
        ? await api.post<BillingOverview>(`${base}/billing/web/refresh`)
        : await api.get<BillingOverview>(`${base}/billing/web`);
      const state = fresh.subscription?.state;
      if (state === 'ativa' || state === 'cancelada_mas_ativa') {
        setPaid(true);
        onPaidRef.current(fresh);
      } else if (manual) {
        toast.push('Ainda não recebemos a confirmação do Pix. Pode levar alguns segundos; esta página confere sozinha.');
      }
    } catch (error) {
      // Na conferência automática, falha (limite por minuto, rede) só espera a próxima.
      if (manual) toast.error(error);
    } finally {
      inFlight.current = false;
      if (manual) setChecking(false);
    }
  };

  const hasPix = pix.data !== undefined;
  useEffect(() => {
    if (!hasPix || paid || timedOut) return;
    const timer = setInterval(() => {
      if (Date.now() - startedAt > PIX_TIMEOUT_MS) {
        setTimedOut(true);
        return;
      }
      if (document.visibilityState === 'hidden') return;
      void check(false);
    }, PIX_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPix, paid, timedOut, startedAt]);

  const copy = async () => {
    const payload = pix.data?.payload;
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      toast.success('Código Pix copiado. Cole no app do seu banco, em Pix › Copia e cola.');
    } catch {
      const field = document.getElementById('pix-copia-e-cola') as HTMLTextAreaElement | null;
      field?.select();
      toast.push('Selecionamos o código: copie com Ctrl+C (ou toque e segure, no celular).');
    }
  };

  if (paid) {
    return (
      <Notice tone="success" title="Pagamento confirmado" action={<button type="button" className="btn btn--secondary btn--sm" onClick={onClose}>Fechar</button>}>
        O Pix foi recebido e o plano Equipe já está ativo para toda a empresa.
      </Notice>
    );
  }

  if (pix.isLoading) {
    return (
      <Card title="Pague com Pix">
        <p className="muted">Gerando o QR Code…</p>
      </Card>
    );
  }

  if (pix.error || !pix.data) {
    return (
      <Notice
        tone="warning"
        title="Não foi possível mostrar o QR Code aqui"
        action={
          fallbackUrl ? (
            <a className="btn btn--primary btn--sm" href={fallbackUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={15} /> Abrir fatura
            </a>
          ) : undefined
        }
      >
        {fallbackUrl ? 'Abra a fatura para pagar com Pix na página segura do Asaas. Depois de pagar, volte para esta página.' : 'A fatura aparece nesta página em instantes. Atualize se ela não aparecer.'}
      </Notice>
    );
  }

  const charge = pix.data;
  const src = charge.encodedImage.startsWith('data:') ? charge.encodedImage : `data:image/png;base64,${charge.encodedImage}`;
  return (
    <Card title="Pague com Pix" subtitle={`${fmtCents(charge.valueCents)}${charge.expirationDate ? ` · vence em ${fmtDate(charge.expirationDate)}` : ''}`}>
      <div className="pix-panel">
        <img className="pix-panel__qr" src={src} alt="QR Code do Pix" width={220} height={220} />
        <div className="pix-panel__body">
          <p style={{ margin: 0 }}>Abra o app do seu banco, escolha Pix e leia o QR Code, ou copie o código abaixo.</p>
          <label className="field__label" htmlFor="pix-copia-e-cola">Pix copia e cola</label>
          <textarea id="pix-copia-e-cola" className="input pix-panel__code" readOnly value={charge.payload} onFocus={(event) => event.currentTarget.select()} />
          <div className="pix-panel__actions">
            <button type="button" className="btn btn--primary" onClick={() => void copy()}>
              <Icon name="copy" size={16} /> Copiar código
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => void check(true)} disabled={checking}>
              {checking ? 'Conferindo…' : 'Já paguei'}
            </button>
          </div>
          {timedOut ? (
            <p className="caption">
              Paramos de conferir sozinhos depois de 15 minutos. Se já pagou, toque em "Já paguei".{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setStartedAt(Date.now());
                  setTimedOut(false);
                }}
              >
                Voltar a conferir
              </button>
            </p>
          ) : (
            <p className="caption">Esta página confere o pagamento sozinha. O plano é liberado assim que o Pix cair.</p>
          )}
          {fallbackUrl && (
            <p className="caption">
              Prefere outra forma?{' '}
              <a href={fallbackUrl} target="_blank" rel="noopener noreferrer">
                Abrir a fatura no Asaas
              </a>
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

/**
 * Os dois planos lado a lado. Números (teto de produtos, preços) só aparecem
 * quando a API os informa; sem preço cadastrado ou sem venda pela web, o
 * cartão não inventa valor.
 */
function PlanComparison({
  pricing,
  current,
  freeProductLimit,
  freeAnalysis,
  paidProductLimit,
  action,
}: {
  pricing: BillingOverview['pricing'] | null;
  /** Plano em vigor; `null` enquanto os direitos da empresa não carregaram. */
  current: 'free' | 'paid' | null;
  /** `undefined` = a empresa não está no gratuito, então o teto dele não é conhecido aqui. */
  freeProductLimit: number | null | undefined;
  freeAnalysis: boolean;
  paidProductLimit: number | null;
  action: ReactNode;
}) {
  const options = cycleOptions(pricing);
  const monthlyOption = options.find((option) => option.cycle === 'MONTHLY') ?? null;
  const discounted = options.filter((option) => option.months > 1);
  // O destaque é o menor valor por mês (o anual): é como o lojista compara preço.
  const headline = options.reduce<typeof options[number] | null>((best, option) => (best === null || option.perMonthCents < best.perMonthCents ? option : best), null) ?? monthlyOption;
  const saving = maxSavingPct(pricing);

  return (
    <div className="grid grid--2">
      <section className="card plan-card" aria-label="Plano gratuito">
        <div className="plan-card__head">
          <span className="plan-card__name">Gratuito</span>
          {current === 'free' && <Badge>Plano atual</Badge>}
        </div>
        <div className="plan-card__price">Grátis</div>
        <ul className="check-list">
          <li><Icon name="check" /> Estoque na nuvem para 1 pessoa: quem criou a empresa</li>
          <li>
            <Icon name="check" />{' '}
            {freeProductLimit === undefined ? 'Quantidade limitada de produtos na nuvem' : freeProductLimit === null ? 'Produtos sem limite' : `Até ${fmtInteger(freeProductLimit)} produtos na nuvem`}
          </li>
          <li><Icon name="check" /> Aplicativo Android e navegador com os mesmos dados</li>
          <li><Icon name="check" /> Até 5 clientes, com o histórico de compras de cada um</li>
          {!freeAnalysis && <li className="off"><Icon name="minus" /> Sem Análise Avançada</li>}
          <li className="off"><Icon name="minus" /> Conferências de estoque limitadas por mês</li>
          <li className="off"><Icon name="minus" /> Sem identidade visual personalizada</li>
          <li className="off"><Icon name="minus" /> Só você acessa: sem outras pessoas na empresa</li>
        </ul>
      </section>

      <section className="card plan-card plan-card--featured" aria-label="Plano Equipe">
        <div className="plan-card__head">
          <span className="plan-card__name">Equipe</span>
          {current === 'paid' && <Badge tone="solid">Plano atual</Badge>}
        </div>
        {headline && (
          <div>
            <div className="plan-card__price">
              {fmtCents(headline.perMonthCents)} <small>por mês{headline.months > 1 ? ` no ${headline.label.toLowerCase()}` : ''}</small>
            </div>
            {headline.months > 1 && (
              <div className="caption" style={{ marginTop: 2 }}>
                {fmtCents(headline.totalCents)} à vista
                {monthlyOption ? ` · ou ${fmtCents(monthlyOption.perMonthCents)} no mensal` : ''}
                {saving > 0 ? ` · economize até ${saving}%` : ''}
              </div>
            )}
            {headline.months === 1 && discounted.length > 0 && (
              <div className="caption" style={{ marginTop: 2 }}>
                {discounted.map((option) => `${option.label}: ${fmtCents(option.perMonthCents)}/mês`).join(' · ')}
                {saving > 0 ? ` · economize até ${saving}%` : ''}
              </div>
            )}
          </div>
        )}
        <ul className="check-list">
          <li><Icon name="check" /> {paidProductLimit !== null ? `Até ${fmtInteger(paidProductLimit)} produtos na nuvem` : 'Produtos sem limite na nuvem'}</li>
          <li><Icon name="check" /> Análise Avançada: o que vende, o que está parado e quanto dinheiro está na prateleira</li>
          <li><Icon name="check" /> Conferências de estoque ilimitadas, com histórico</li>
          <li><Icon name="check" /> Clientes sem limite: quem comprou o quê e o relatório de quem compra mais</li>
          <li><Icon name="check" /> Empréstimo e devolução de ferramentas, e caminhões com limite de peso</li>
          <li><Icon name="check" /> Identidade visual da sua empresa: cores, logotipo e página de entrada própria</li>
          <li><Icon name="check" /> Mais espaço para fotos dos produtos</li>
          <li><Icon name="check" /> Se alguém for te ajudar: equipe com papéis, sem custo por pessoa</li>
        </ul>
        <div className="plan-card__foot">
          {action}
          {options.length > 0 && current !== 'paid' && (
            <p className="caption">Mensal no cartão, que renova sozinho. Semestral e anual também no Pix (aqui mesmo) ou boleto. Sem fidelidade: cancele por aqui e use até o fim do período pago. Nada é apagado.</p>
          )}
        </div>
      </section>
    </div>
  );
}

function PaymentLinks({ payment }: { payment: PaymentView }) {
  const invoice = safeUrl(payment.invoiceUrl);
  const receipt = safeUrl(payment.receiptUrl);
  if (!invoice && !receipt) return <span className="faint">—</span>;
  return (
    <span className="link-row">
      {invoice && <a href={invoice} target="_blank" rel="noopener noreferrer">Fatura</a>}
      {receipt && <a href={receipt} target="_blank" rel="noopener noreferrer">Recibo</a>}
    </span>
  );
}

function PaymentsCard({ payments }: { payments: PaymentView[] }) {
  return (
    <Card flush title="Cobranças" subtitle="Faturas desta empresa, da mais recente para a mais antiga.">
      <div className="table-wrap hide-mobile">
        <table className="table">
          <thead>
            <tr>
              <th>Vencimento</th>
              <th>Situação</th>
              <th>Pago em</th>
              <th>Forma</th>
              <th className="num">Valor</th>
              <th>Documentos</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((payment) => {
              const status = paymentStatus(payment.status);
              return (
                <tr key={payment.id}>
                  <td className="nowrap">{fmtDate(payment.dueDate)}</td>
                  <td><Badge tone={status.tone}>{status.label}</Badge></td>
                  <td className="nowrap">{payment.paidAt ? fmtDate(payment.paidAt) : <span className="faint">—</span>}</td>
                  <td>{payment.billingType ? (BILLING_TYPE[payment.billingType] ?? payment.billingType) : <span className="faint">—</span>}</td>
                  <td className="num nowrap">{fmtCents(payment.valueCents)}</td>
                  <td><PaymentLinks payment={payment} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="list show-mobile">
        {payments.map((payment) => {
          const status = paymentStatus(payment.status);
          return (
            <div key={payment.id} className="list__item co-row">
              <div className="list__main">
                <div className="list__title num">{fmtCents(payment.valueCents)}</div>
                <div className="list__sub">
                  Vence em {fmtDate(payment.dueDate)}
                  {payment.billingType ? ` · ${BILLING_TYPE[payment.billingType] ?? payment.billingType}` : ''}
                  {payment.paidAt ? ` · pago em ${fmtDate(payment.paidAt)}` : ''}
                </div>
                <div style={{ marginTop: 6, fontSize: 'var(--fs-label)' }}><PaymentLinks payment={payment} /></div>
              </div>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function HistoryCard({ history }: { history: BillingOverview['history'] }) {
  return (
    <Card flush title="Histórico de assinaturas">
      <div className="list">
        {history.map((item) => {
          const status = subscriptionState(item.state);
          const period = [
            item.startedAt ? `início em ${fmtDate(item.startedAt)}` : `pedido em ${fmtDate(item.createdAt)}`,
            item.currentPeriodEnd ? `período pago até ${fmtDate(item.currentPeriodEnd)}` : null,
            item.canceledAt ? `cancelada em ${fmtDate(item.canceledAt)}` : null,
          ].filter(Boolean);
          return (
            <div key={item.id} className="list__item co-row">
              <div className="list__main">
                <div className="list__title">
                  {PROVIDER_LABEL[item.provider] ?? item.provider}
                  {item.billingCycle ? ` · ${CYCLE_LABEL[item.billingCycle] ?? item.billingCycle}` : ''}
                </div>
                <div className="list__sub">{period.join(' · ')}</div>
              </div>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Cupom aplicado no checkout, com os preços que ele dá. */
interface AppliedCoupon {
  code: string;
  prices: PromoPrices;
}

/**
 * Contratação: ciclo, forma de pagamento e dados do pagador (o Asaas exige
 * CPF ou CNPJ). A API cria a assinatura; cartão e boleto abrem a fatura
 * hospedada em outra aba, e o Pix mostra o QR Code na própria página.
 *
 * Cupom: o guardado neste navegador (link `?cupom=`) já vem aplicado; há
 * também o campo "Tenho um cupom". Os preços com cupom são só exibição: quem
 * valida e cobra é a API, que recusa com mensagem pronta (409).
 */
function CheckoutDialog({
  open,
  overview,
  offer,
  presetCycle,
  onClose,
  onDone,
}: {
  open: boolean;
  overview: BillingOverview;
  offer: Offer | null;
  presetCycle: Cycle | null;
  onClose: () => void;
  onDone: (result: CheckoutResult, opened: boolean, method: BillingMethod) => void;
}) {
  const { workspaceId } = useCurrentWorkspace();
  const { user } = useAuth();
  const groupId = useId();
  const { pricing, customer, subscription } = overview;
  const options = cycleOptions(pricing);

  const [cycle, setCycle] = useState<Cycle>(() => defaultCycle(options));
  const [method, setMethod] = useState<BillingMethod>('PIX');
  const [name, setName] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [invalid, setInvalid] = useState<{ name?: string; document?: string; phone?: string }>({});
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);

  const yearlyOption = options.find((option) => option.cycle === 'YEARLY') ?? null;
  const monthlyFull = options.find((option) => option.cycle === 'MONTHLY')?.totalCents ?? null;
  // Um ano de mensalidades, para a comparação com o anual (com cupom, o 1º mês promocional).
  const monthlyYearCents = monthlyFull === null ? null : monthlyFull * 11 + (promoPriceFirst() ?? monthlyFull);
  function promoPriceFirst(): number | null {
    return coupon && COUPON_CYCLES.has('MONTHLY') ? coupon.prices.monthly.firstCents : null;
  }

  // Trocar de ciclo leva a forma de pagamento para uma aceita nele.
  useEffect(() => {
    if (!methodsFor(cycle).some((item) => item.key === method)) setMethod(methodsFor(cycle)[0]!.key);
  }, [cycle, method]);

  const couponFits = coupon !== null && COUPON_CYCLES.has(cycle);
  const promoPrice = (target: Cycle): number | null =>
    coupon && COUPON_CYCLES.has(target) ? (target === 'YEARLY' ? coupon.prices.yearly.promoCents : coupon.prices.monthly.firstCents) : null;
  const price = promoPrice(cycle) ?? options.find((option) => option.cycle === cycle)?.totalCents ?? null;

  const applyCoupon = (applied: AppliedCoupon, forCycle: Cycle) => {
    setCoupon(applied);
    setCouponError(null);
    setCouponOpen(false);
    setCouponInput('');
    saveCoupon(applied.code, offer?.code === applied.code ? offer.endsAt : null);
    track('coupon.applied', { code: applied.code, cycle: forCycle });
  };

  useEffect(() => {
    if (!open) return;
    // Pedido ainda não pago: parte da escolha anterior, que é o que a pessoa quer trocar.
    const pending = subscription?.state === 'pendente' ? subscription : null;
    const wanted = options.find((option) => option.cycle === (presetCycle ?? pending?.billingCycle))?.cycle;
    // Cupom guardado pelo link da campanha: já vem aplicado (anual, o destaque, se nada foi escolhido).
    const stored = readCoupon();
    const autoCoupon = offer?.code && stored === offer.code ? { code: offer.code, prices: offer } : null;
    const startCycle = wanted ?? (autoCoupon && options.some((option) => option.cycle === 'YEARLY') ? 'YEARLY' : defaultCycle(options));
    setCycle(startCycle);
    track('checkout.opened', { origin: originOf() });
    setMethod(methodsFor(startCycle).find((item) => item.key === pending?.billingType)?.key ?? methodsFor(startCycle)[0]!.key);
    setName(customer?.name ?? user?.name ?? '');
    setCpfCnpj('');
    setEmail(customer?.email ?? user?.email ?? '');
    setPhone('');
    setBusy(false);
    setError(null);
    setInvalid({});
    setCoupon(null);
    setCouponOpen(false);
    setCouponInput('');
    setCouponError(null);
    if (autoCoupon) applyCoupon(autoCoupon, startCycle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const checkCoupon = async () => {
    const code = normalizeCoupon(couponInput);
    if (!code) {
      setCouponError('Digite o código do cupom, só com letras e números (ex.: BF26).');
      return;
    }
    // O cupom da campanha em vigor já tem os preços aqui; os outros, a API confere.
    if (offer?.code === code) {
      applyCoupon({ code, prices: offer }, cycle);
      return;
    }
    setCouponBusy(true);
    setCouponError(null);
    try {
      const result = await getCoupon(code);
      if (result.valid && hasPrices(result)) applyCoupon({ code, prices: result }, cycle);
      else setCouponError(couponErrorMessage(result.valid ? 'invalido' : result.reason));
    } catch (caught) {
      setCouponError(caught instanceof ApiError && caught.status === 404 ? couponErrorMessage('invalido') : errorMessage(caught));
    } finally {
      setCouponBusy(false);
    }
  };

  const removeCoupon = () => {
    setCoupon(null);
    clearCoupon();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;

    // Conferência só de formato, para avisar na hora. Os dígitos verificadores
    // do documento são validados pela API.
    const digits = onlyDigits(cpfCnpj);
    const phoneDigits = onlyDigits(phone);
    const problems: typeof invalid = {};
    setError(null);
    if (name.trim().length < 3) problems.name = 'Informe o nome completo ou a razão social.';
    if (digits.length !== 11 && digits.length !== 14) problems.document = 'Informe os 11 dígitos do CPF ou os 14 do CNPJ.';
    if (phoneDigits.length > 0 && phoneDigits.length < 10) problems.phone = 'Informe o telefone com DDD.';
    setInvalid(problems);
    if (Object.keys(problems).length > 0) {
      track('checkout.failed', { reason: `validation:${Object.keys(problems).join(',')}` });
      return;
    }

    // Cartão e boleto: a aba da fatura é aberta já no clique, antes da
    // chamada: depois de uma espera de rede o navegador trataria a abertura
    // como pop-up e bloquearia (e com `noopener` o `window.open` não devolve
    // nada que permita saber). Ela nasce em branco, sem vínculo com esta
    // página (`opener = null`), e recebe o endereço da fatura quando a API
    // responde. No Pix não há aba: o QR Code aparece na página.
    const tab = method === 'PIX' ? null : window.open('', '_blank');
    if (tab) {
      try {
        tab.opener = null;
        tab.document.title = 'Estoque Simples';
        tab.document.body.textContent = 'Abrindo a página de pagamento…';
      } catch {
        // Sem acesso à aba nova: ela só fica em branco até receber o endereço.
      }
    }

    setBusy(true);
    track('purchase.started', { cycle, billingType: method, value: (price ?? 0) / 100, currency: 'BRL', origin: originOf(), ...(couponFits && coupon ? { coupon: coupon.code } : {}) });
    try {
      const result = await checkout(workspaceId, {
        name: name.trim(),
        cpfCnpj: digits,
        cycle,
        billingType: method,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phoneDigits ? { mobilePhone: phoneDigits } : {}),
        ...(couponFits && coupon ? { coupon: coupon.code } : {}),
      });
      const url = safeUrl(result.payment?.invoiceUrl);
      if (tab && url) tab.location.replace(url);
      else tab?.close();
      onDone(result, tab !== null && url !== null, method);
    } catch (caught) {
      tab?.close();
      setError(caught);
      track('checkout.failed', { reason: caught instanceof ApiError ? caught.code ?? `http_${caught.status}` : 'network' });
    } finally {
      setBusy(false);
    }
  };

  const apiError = error instanceof ApiError ? error : null;
  const fieldErrors = {
    name: invalid.name ?? apiError?.fieldError('name'),
    document: invalid.document ?? apiError?.fieldError('cpfCnpj'),
    email: apiError?.fieldError('email'),
    phone: invalid.phone ?? apiError?.fieldError('mobilePhone'),
  };
  // Erro que a API atribuiu a um campo aparece no campo; os demais, no aviso do topo.
  const hasFieldError = apiError !== null && ['name', 'cpfCnpj', 'email', 'mobilePhone'].some((field) => apiError.fieldError(field) !== undefined);
  const paidUntil = subscription?.state === 'cancelada_mas_ativa' ? subscription.currentPeriodEnd : null;
  const couponTexts = coupon ? promoTexts(coupon.prices) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Assinar o plano Equipe"
      description="Escolha o plano e a forma de pagamento. No Pix, o QR Code aparece aqui mesmo; cartão e boleto abrem na página segura do Asaas."
      wide
    >
      <form className="stack" onSubmit={submit} noValidate>
        {error !== null && !hasFieldError && <Notice tone="error">{errorMessage(error)}</Notice>}
        {paidUntil && (
          <Notice tone="info">
            O período já pago vai até {fmtDate(paidUntil)}. A nova assinatura só começa a ser cobrada nessa data.
          </Notice>
        )}

        <fieldset className={`option-list option-list--grid ${options.length === 3 ? 'option-list--cycles' : ''}`}>
          <legend className="field__label">Plano</legend>
          {options.map((option) => {
            const promo = promoPrice(option.cycle);
            return (
              <label key={option.cycle} className={`option ${cycle === option.cycle ? 'option--selected' : ''}`}>
                <input type="radio" name={`${groupId}-cycle`} checked={cycle === option.cycle} onChange={() => setCycle(option.cycle)} />
                <span className="option__body">
                  <span className="option__title">
                    {option.label}
                    {promo !== null ? <span className="option__badge">Cupom {coupon?.code}</span> : option.badge && <span className="option__badge">{option.badge}</span>}
                  </span>
                  {promo !== null && couponTexts && option.cycle === 'YEARLY' ? (
                    <>
                      <span className="option__was">De {fmtCents(option.totalCents)}</span>
                      <span className="option__price">{fmtCents(promo)}<small>/ano</small></span>
                      <span className="option__sub">Equivale a {couponTexts.yearlyPerMonth}/mês. {couponTexts.yearlyRenewal}</span>
                    </>
                  ) : promo !== null && couponTexts ? (
                    <>
                      <span className="option__was">De {fmtCents(option.totalCents)}</span>
                      <span className="option__price">{fmtCents(promo)}<small> {couponTexts.monthlyFirstLabel === '1º mês' ? 'no' : 'nos'} {couponTexts.monthlyFirstLabel}</small></span>
                      <span className="option__sub">Depois {couponTexts.monthlyFull}/mês, com aviso antes.</span>
                    </>
                  ) : (
                    <>
                      <span className="option__price">{fmtCents(option.perMonthCents)}<small>/mês</small></span>
                      <span className="option__sub">{chargeLine(option)}{coupon && !COUPON_CYCLES.has(option.cycle) ? ' Sem cupom.' : ''}</span>
                    </>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>

        {coupon ? (
          <div className="coupon-applied" role="status">
            <Icon name="check" size={16} />
            <span>
              Cupom <strong>{coupon.code}</strong> aplicado
              {couponFits ? '.' : ': vale só no mensal e no anual.'}
            </span>
            <button type="button" className="link-button" onClick={removeCoupon}>Remover</button>
          </div>
        ) : couponOpen ? (
          <Field label="Cupom" error={couponError ?? undefined}>
            <div className="coupon-box">
              <input
                className="input"
                value={couponInput}
                onChange={(event) => {
                  setCouponInput(event.target.value);
                  setCouponError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void checkCoupon();
                  }
                }}
                maxLength={32}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="Ex.: BF26"
                aria-invalid={couponError ? true : undefined}
                autoFocus
              />
              <button type="button" className="btn btn--secondary" onClick={() => void checkCoupon()} disabled={couponBusy}>
                {couponBusy ? 'Conferindo…' : 'Aplicar'}
              </button>
            </div>
          </Field>
        ) : (
          <button type="button" className="link-button" style={{ alignSelf: 'flex-start' }} onClick={() => setCouponOpen(true)}>
            Tenho um cupom
          </button>
        )}

        {cycle === 'MONTHLY' && yearlyOption && (
          <div className="upsell-nudge" role="note">
            <p>
              <strong>Prefere Pix?</strong> No anual você paga uma vez só, {fmtCents(promoPrice('YEARLY') ?? yearlyOption.totalCents)}, e sai por{' '}
              {fmtCents(Math.round((promoPrice('YEARLY') ?? yearlyOption.totalCents) / 12))}/mês
              {monthlyYearCents !== null && monthlyYearCents > (promoPrice('YEARLY') ?? yearlyOption.totalCents)
                ? `: ${fmtCents(monthlyYearCents - (promoPrice('YEARLY') ?? yearlyOption.totalCents))} a menos que 12 mensalidades.`
                : '.'}
            </p>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setCycle('YEARLY')}>Mudar para o anual</button>
          </div>
        )}

        <fieldset className="option-list option-list--grid">
          <legend className="field__label">Forma de pagamento</legend>
          {cycle === 'MONTHLY' && <p className="caption" style={{ margin: '0 0 6px' }}>O mensal é cobrado no cartão de crédito e renova sozinho, sem você precisar lembrar.</p>}
          {methodsFor(cycle).map((item) => (
            <label key={item.key} className={`option ${method === item.key ? 'option--selected' : ''}`}>
              <input type="radio" name={`${groupId}-method`} checked={method === item.key} onChange={() => setMethod(item.key)} />
              <span className="option__body">
                <span className="option__title">{item.label}</span>
                <span className="option__sub">{item.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="form-grid">
          <Field label="Nome completo ou razão social" error={fieldErrors.name} full>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoComplete="name" aria-invalid={fieldErrors.name ? true : undefined} />
          </Field>
          <Field
            label="CPF ou CNPJ"
            error={fieldErrors.document}
            hint={customer ? `Da última vez: ${customer.documentType} ${customer.documentHint}. Por segurança, o número não fica guardado aqui; digite de novo.` : 'O Asaas exige CPF ou CNPJ para emitir a cobrança e o recibo. Não fica guardado aqui.'}
            full
          >
            <input
              className="input num"
              value={cpfCnpj}
              onChange={(event) => setCpfCnpj(maskDocument(event.target.value))}
              inputMode="numeric"
              autoComplete="off"
              placeholder="000.000.000-00"
              aria-invalid={fieldErrors.document ? true : undefined}
            />
          </Field>
          <Field label="E-mail para a fatura" optional error={fieldErrors.email}>
            <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} autoComplete="email" aria-invalid={fieldErrors.email ? true : undefined} />
          </Field>
          <Field label="Celular" optional error={fieldErrors.phone}>
            <input className="input num" value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} inputMode="tel" autoComplete="tel-national" placeholder="(00) 00000-0000" aria-invalid={fieldErrors.phone ? true : undefined} />
          </Field>
        </div>

        <ul className="trust-list">
          <li><Icon name="check" /> Pagamento seguro pelo Asaas: dados de cartão não passam pelo Estoque Simples.</li>
          <li><Icon name="check" /> Pix liberado na hora; o plano entra assim que o pagamento é confirmado.</li>
          <li><Icon name="check" /> Sem fidelidade: cancele quando quiser e use até o fim do período pago.</li>
        </ul>
        {method === 'PIX' && <p className="caption">O QR Code do Pix aparece nesta página, e o plano é liberado sozinho assim que o pagamento cai.</p>}

        <div className="row row--end" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="btn btn--primary" disabled={busy || price === null}>
            {busy ? (method === 'PIX' ? 'Gerando o Pix…' : 'Gerando fatura…') : `${method === 'PIX' ? 'Gerar Pix' : 'Ir para o pagamento'}${price !== null ? ` · ${fmtCents(price)}` : ''}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
