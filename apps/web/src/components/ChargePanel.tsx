import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api, errorMessage } from '../api/client';
import { getBoleto, getPix, getSeller } from '../api/promo';
import type { BillingOverview } from '../api/types';
import { track } from '../lib/analytics';
import { boletoBars, formatBoletoLine, formatDocument } from '../lib/boleto';
import { fmtCents, fmtDate } from '../lib/format';
import { Icon, Logo } from './Icon';
import { useToast } from './ui';

export type ChargeMethod = 'PIX' | 'BOLETO';

/** Pix na página: reconsulta a cada 5 s por até 15 min. */
const PIX_POLL_MS = 5_000;
/** A cada quantas conferências automáticas pedir reconsulta ao Asaas (~30 s). */
const PIX_REFRESH_EVERY = 6;
const PIX_TIMEOUT_MS = 15 * 60_000;

const PERIOD: Record<string, string> = { MONTHLY: '1 mês', SEMIANNUALLY: '6 meses', YEARLY: '12 meses' };
const CYCLE: Record<string, string> = { MONTHLY: 'mensal', SEMIANNUALLY: 'semestral', YEARLY: 'anual' };

/**
 * Quem recebe, em letra menor. Fica à vista antes de pagar porque é o nome que
 * o banco vai mostrar: descobrir só no aplicativo do banco parece golpe.
 */
export function SellerLine({ workspaceId }: { workspaceId: string }) {
  const { data } = useQuery({ queryKey: ['billing', workspaceId, 'seller'], queryFn: () => getSeller(workspaceId), staleTime: 60 * 60_000, retry: 1 });
  return (
    <p className="seller-line">
      {data?.seller && (
        <>
          No seu banco, quem recebe aparece como {data.seller.name} ({formatDocument(data.seller.document)}), responsável pelo Estoque Simples.{' '}
        </>
      )}
      Pagamento processado pelo Asaas.
    </p>
  );
}

/**
 * Pagamento do Pix ou do boleto sem sair da página: marca, resumo do pedido e
 * o código para pagar. A fatura do Asaas fica como saída de emergência.
 */
export function ChargePanel({
  method,
  paymentId,
  workspaceId,
  base,
  cycle,
  valueCents,
  dueDate,
  overdue,
  invoiceUrl,
  scrollOnOpen,
  onFresh,
  actions,
}: {
  method: ChargeMethod;
  paymentId: string;
  workspaceId: string;
  base: string;
  cycle: string | null;
  valueCents: number;
  dueDate: string | null;
  overdue: boolean;
  invoiceUrl: string | null;
  scrollOnOpen: boolean;
  /** Assinatura reconsultada; quem chama decide o que muda na tela. */
  onFresh: (fresh: BillingOverview) => void;
  actions?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    track('checkout.charge_viewed', { method });
  }, [method]);
  useEffect(() => {
    if (!scrollOnOpen) return;
    ref.current?.scrollIntoView({ block: 'start' });
    ref.current?.focus({ preventScroll: true });
  }, [scrollOnOpen]);

  return (
    <section ref={ref} className="charge" aria-labelledby="charge-title" tabIndex={-1}>
      <header className="charge__top">
        <span className="charge__brand"><Logo size={26} /> Estoque Simples</span>
        <span className="charge__safe"><Icon name="lock" size={14} /> Pagamento seguro</span>
      </header>
      <div className="charge__grid">
        <div className="charge__main">
          <h2 id="charge-title" className="charge__title">{method === 'PIX' ? 'Pague com Pix' : 'Pague o boleto'}</h2>
          {method === 'PIX' ? (
            <PixBody paymentId={paymentId} workspaceId={workspaceId} base={base} invoiceUrl={invoiceUrl} onFresh={onFresh} />
          ) : (
            <BoletoBody paymentId={paymentId} workspaceId={workspaceId} invoiceUrl={invoiceUrl} />
          )}
        </div>
        <aside className="charge__summary" aria-label="Resumo do pedido">
          <div>
            <div className="caption">Plano Equipe{cycle && CYCLE[cycle] ? ` ${CYCLE[cycle]}` : ''}</div>
            <div className="charge__value">{fmtCents(valueCents)}</div>
            {cycle && PERIOD[cycle] && <div className="caption">Vale por {PERIOD[cycle]}</div>}
          </div>
          {dueDate && <div className={overdue ? 'charge__late' : 'caption'}>{overdue ? 'Venceu' : 'Vence'} em {fmtDate(dueDate)}</div>}
          <ul className="charge__points">
            <li><Icon name="check" size={15} /> {method === 'PIX' ? 'Plano liberado assim que o Pix cair' : 'Plano liberado quando o banco confirmar'}</li>
            <li><Icon name="check" size={15} /> Vale no celular e no computador</li>
            <li><Icon name="check" size={15} /> Sem fidelidade</li>
          </ul>
        </aside>
      </div>
      <footer className="charge__foot">
        <SellerLine workspaceId={workspaceId} />
        <div className="charge__links">
          {actions}
          {invoiceUrl && <a href={invoiceUrl} target="_blank" rel="noopener noreferrer">Abrir no Asaas</a>}
        </div>
      </footer>
    </section>
  );
}

/** Copia o código; sem permissão do navegador, seleciona o campo para a pessoa copiar. */
function useCopy(method: ChargeMethod, fieldId: string) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 4_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async (value: string) => {
    track('checkout.code_copied', { method, kind: 'code' });
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      (document.getElementById(fieldId) as HTMLTextAreaElement | null)?.select();
      toast.push('Selecionamos o código: copie com Ctrl+C (ou toque e segure, no celular).');
    }
  };
  return { copied, copy };
}

function CodeField({ id, label, value, copyLabel, copied, onCopy }: { id: string; label: string; value: string; copyLabel: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="charge__code">
      <label className="field__label" htmlFor={id}>{label}</label>
      <textarea id={id} className="input" rows={2} readOnly value={value} onFocus={(event) => event.currentTarget.select()} />
      <button type="button" className="btn btn--primary btn--lg" onClick={onCopy}>
        <Icon name={copied ? 'check' : 'copy'} size={17} /> <span aria-live="polite">{copied ? 'Código copiado' : copyLabel}</span>
      </button>
    </div>
  );
}

function ChargeError({ error, invoiceUrl, onRetry }: { error: unknown; invoiceUrl: string | null; onRetry: () => void }) {
  return (
    <div className="stack" role="alert">
      <p style={{ margin: 0 }}>{errorMessage(error)}</p>
      <div className="row row--wrap">
        <button type="button" className="btn btn--primary" onClick={onRetry}>Tentar de novo</button>
        {invoiceUrl && <a className="btn btn--secondary" href={invoiceUrl} target="_blank" rel="noopener noreferrer">Pagar pelo Asaas</a>}
      </div>
    </div>
  );
}

/**
 * QR Code e "copia e cola". A cada 5 s (aba visível, até 15 min) confere o
 * pagamento; ao voltar do aplicativo do banco, confere na hora.
 */
function PixBody({ paymentId, workspaceId, base, invoiceUrl, onFresh }: { paymentId: string; workspaceId: string; base: string; invoiceUrl: string | null; onFresh: (fresh: BillingOverview) => void }) {
  const toast = useToast();
  // A cobrança entra na chave: trocar o pedido nunca mostra o código do anterior.
  const pix = useQuery({ queryKey: ['billing', workspaceId, 'pix', paymentId], queryFn: () => getPix(workspaceId), retry: 1, staleTime: 5 * 60_000, refetchOnMount: 'always' });
  const { copied, copy } = useCopy('PIX', 'pix-copia-e-cola');
  const [checking, setChecking] = useState(false);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);
  const inFlight = useRef(false);
  const onFreshRef = useRef(onFresh);
  onFreshRef.current = onFresh;

  // A conferência automática lê a visão da empresa (atualizada pelo webhook do
  // Asaas, sem o limite estrito por minuto) e só a cada ~30 s pede ao servidor
  // que reconsulte o Asaas, para o caso de o webhook atrasar.
  const ticks = useRef(0);
  const check = async (manual: boolean): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (manual) setChecking(true);
    try {
      ticks.current += 1;
      const askProvider = manual || ticks.current % PIX_REFRESH_EVERY === 0;
      const fresh = askProvider ? await api.post<BillingOverview>(`${base}/billing/web/refresh`) : await api.get<BillingOverview>(`${base}/billing/web`);
      const state = fresh.subscription?.state;
      // Quem trocou antes do fim do período pago já está `ativa` sem ter pago:
      // o que confirma é esta cobrança não estar mais em aberto.
      const settled = fresh.openPayment?.id !== paymentId;
      if (settled && (state === 'ativa' || state === 'cancelada_mas_ativa')) onFreshRef.current(fresh);
      else if (manual) toast.push('Ainda não recebemos a confirmação do Pix. Pode levar alguns segundos; esta página confere sozinha.');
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
    if (!hasPix || timedOut) return;
    const timer = setInterval(() => {
      if (Date.now() - startedAt > PIX_TIMEOUT_MS) {
        setTimedOut(true);
        return;
      }
      if (document.visibilityState === 'visible') void check(false);
    }, PIX_POLL_MS);
    const back = () => {
      if (document.visibilityState === 'visible') void check(false);
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPix, timedOut, startedAt]);

  if (pix.isLoading) return <p className="muted">Gerando o QR Code…</p>;
  if (!pix.data) return <ChargeError error={pix.error} invoiceUrl={invoiceUrl} onRetry={() => void pix.refetch()} />;

  const image = pix.data.encodedImage;
  return (
    <div className="charge__pix">
      <div className="charge__qr">
        <img src={image.startsWith('data:') ? image : `data:image/png;base64,${image}`} alt="QR Code do Pix" width={200} height={200} />
        <span className="caption">Leia com o app do banco</span>
      </div>
      <div className="charge__steps">
        <ol>
          <li className="charge__only-wide">Abra o app do seu banco e escolha Pix.</li>
          <li className="charge__only-wide">Leia o QR Code ou cole o código abaixo.</li>
          <li className="charge__only-narrow">Copie o código abaixo.</li>
          <li className="charge__only-narrow">No app do seu banco, escolha <strong>Pix copia e cola</strong>.</li>
          <li>Confirme. O plano é liberado sozinho.</li>
        </ol>
        <CodeField id="pix-copia-e-cola" label="Pix copia e cola" value={pix.data.payload} copyLabel="Copiar código Pix" copied={copied} onCopy={() => void copy(pix.data.payload)} />
        <div className="charge__status">
          {timedOut ? (
            <span>Paramos de conferir sozinhos.</span>
          ) : (
            <span><span className="charge__dot" aria-hidden="true" /> Aguardando o pagamento</span>
          )}
          <button
            type="button"
            className="link-button"
            disabled={checking}
            onClick={() => {
              setStartedAt(Date.now());
              setTimedOut(false);
              void check(true);
            }}
          >
            {checking ? 'Conferindo…' : 'Já paguei'}
          </button>
        </div>
      </div>
    </div>
  );
}

function BoletoBody({ paymentId, workspaceId, invoiceUrl }: { paymentId: string; workspaceId: string; invoiceUrl: string | null }) {
  // O registro do boleto no banco pode levar alguns segundos: insiste antes de mostrar erro.
  const boleto = useQuery({ queryKey: ['billing', workspaceId, 'boleto', paymentId], queryFn: () => getBoleto(workspaceId), retry: 3, retryDelay: 2_000, staleTime: 5 * 60_000, refetchOnMount: 'always' });
  const { copied, copy } = useCopy('BOLETO', 'boleto-linha');
  if (boleto.isLoading) return <p className="muted">Gerando o boleto…</p>;
  if (!boleto.data) return <ChargeError error={boleto.error} invoiceUrl={invoiceUrl} onRetry={() => void boleto.refetch()} />;

  const { identificationField, barCode, pdfUrl } = boleto.data;
  const code = barCode ? boletoBars(barCode) : null;
  const pdf = pdfUrl && /^https?:\/\//i.test(pdfUrl) ? pdfUrl : null;
  return (
    <div className="charge__steps">
      <p style={{ margin: 0 }}>Copie o código e cole no app do seu banco, em pagar boleto. A confirmação pode levar até 3 dias úteis.</p>
      <CodeField id="boleto-linha" label="Código do boleto" value={formatBoletoLine(identificationField)} copyLabel="Copiar código do boleto" copied={copied} onCopy={() => void copy(identificationField)} />
      {code && (
        <svg className="charge__bars charge__only-wide" viewBox={`-10 0 ${code.width + 20} 50`} preserveAspectRatio="none" role="img" aria-label="Código de barras do boleto" shapeRendering="crispEdges">
          <rect x={-10} width={code.width + 20} height={50} fill="#fff" />
          {code.bars.map((bar) => <rect key={bar.x} x={bar.x} width={bar.width} height={50} fill="#000" />)}
        </svg>
      )}
      {pdf && (
        <a className="btn btn--secondary" href={pdf} target="_blank" rel="noopener noreferrer" onClick={() => track('checkout.code_copied', { method: 'BOLETO', kind: 'pdf' })}>
          <Icon name="external" size={16} /> Abrir o boleto em PDF
        </a>
      )}
    </div>
  );
}
