import {
  cloneElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';

import { ApiError } from '../api/client';
import { fmtNumber, fmtRelative, fmtDateTime } from '../lib/format';
import { withListSearch } from '../lib/hooks';
import { PLATFORM_LABEL, PLATFORM_TONE, SUBSCRIPTION_PROVIDER, type Tone } from '../lib/labels';
import { Icon, type IconName } from './Icon';
import { lockScroll, trapFocus, useEscapeLayer } from './overlay';

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

interface Toast {
  id: number;
  message: string;
  tone: 'default' | 'success' | 'error';
}

const ToastContext = createContext<{ push: (message: string, tone?: Toast['tone']) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  const close = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);

  const push = useCallback(
    (message: string, tone: Toast['tone'] = 'default') => {
      const id = (counter.current += 1);
      // O mesmo erro repetido não empilha: fica só o mais recente.
      setToasts((current) => [...current.filter((toast) => tone !== 'error' || toast.tone !== 'error' || toast.message !== message), { id, message, tone }]);
      // Erro fica até a pessoa fechar: quem olhou para o lado não pode achar
      // que a ação deu certo.
      if (tone !== 'error') window.setTimeout(() => close(id), 4500);
    },
    [close],
  );

  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts">
        <div className="toasts__group" role="alert">
          {toasts
            .filter((toast) => toast.tone === 'error')
            .map((toast) => (
              <div key={toast.id} className="toast toast--error">
                <Icon name="alert" size={16} />
                <span>{toast.message}</span>
                <button type="button" className="toast__close" onClick={() => close(toast.id)} aria-label="Fechar aviso">
                  <Icon name="x" size={16} />
                </button>
              </div>
            ))}
        </div>
        <div className="toasts__group" role="status">
          {toasts
            .filter((toast) => toast.tone !== 'error')
            .map((toast) => (
              <div key={toast.id} className={`toast ${toast.tone === 'success' ? 'toast--success' : ''}`}>
                <Icon name={toast.tone === 'success' ? 'check' : 'info'} size={16} />
                {toast.message}
              </div>
            ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast fora do ToastProvider');
  return context;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.details.length > 0) return error.details.map((detail) => detail.message).join(' ');
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Algo deu errado.';
}

/** Mensagem da API para um campo do formulário (`details[].field`). */
export function fieldError(error: unknown, field: string): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const messages = error.details.filter((detail) => detail.field === field || detail.field?.startsWith(`${field}.`)).map((detail) => detail.message);
  return messages.length > 0 ? messages.join(' ') : undefined;
}

/** Erro de validação da própria tela, no mesmo formato do da API: aparece no campo. */
export function invalidField(field: string, message: string): ApiError {
  return new ApiError(400, { error: { code: 'VALIDATION_FAILED', message, details: [{ field, message }] } }, message);
}

/** O que sobra para o rodapé do formulário: `null` quando tudo já aparece nos campos. */
export function formError(error: unknown, fields: readonly string[]): string | null {
  if (!error) return null;
  if (error instanceof ApiError && error.details.length > 0) {
    const rest = error.details.filter((detail) => !fields.some((field) => detail.field === field || detail.field?.startsWith(`${field}.`)));
    return rest.length > 0 ? rest.map((detail) => detail.message).join(' ') : null;
  }
  return errorMessage(error);
}

/** O registro não existe (404), diferente de não ter conseguido carregar. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** O que a tela precisa de uma consulta para mostrar a falha (react-query). */
export interface QueryLike {
  data: unknown;
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
}

/**
 * Falha ao carregar, com "Tentar de novo". Se já havia dados na tela, eles
 * ficam e isto vira um aviso curto; sem erro, não mostra nada. Aceita várias
 * consultas da mesma área e repete só as que falharam.
 */
export function QueryError({ query, title = 'Não foi possível carregar' }: { query: QueryLike | QueryLike[]; title?: string }) {
  const failed = (Array.isArray(query) ? query : [query]).filter((item) => item.error);
  const first = failed[0];
  if (!first) return null;
  return (
    <LoadError
      title={title}
      error={first.error}
      stale={failed.every((item) => item.data !== undefined)}
      busy={failed.some((item) => item.isFetching)}
      onRetry={() => failed.forEach((item) => void item.refetch())}
    />
  );
}

export function LoadError({ title = 'Não foi possível carregar', error, stale, busy, onRetry }: { title?: string; error: unknown; stale?: boolean; busy?: boolean; onRetry?: () => void }) {
  return (
    <div className="notice notice--error" role="alert">
      <Icon name="alert" />
      <div className="notice__body">
        <div className="notice__title">{stale ? 'Não foi possível atualizar: os dados abaixo podem estar antigos' : title}</div>
        <div>{errorMessage(error)}</div>
      </div>
      {onRetry && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry} disabled={busy}>
          {busy ? 'Tentando…' : 'Tentar de novo'}
        </button>
      )}
    </div>
  );
}

/**
 * Campo com rótulo, dica e erro ligados ao controle, para o leitor de tela
 * dizer o erro junto com o campo.
 */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactElement<{ 'aria-invalid'?: boolean; 'aria-describedby'?: string }>;
}) {
  const id = useId();
  const described = [error ? `${id}-erro` : null, hint ? `${id}-dica` : null].filter(Boolean).join(' ') || undefined;
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {cloneElement(children, { 'aria-invalid': error ? true : undefined, 'aria-describedby': described })}
      {error && (
        <span className="field__error" id={`${id}-erro`} role="alert">
          {error}
        </span>
      )}
      {hint && (
        <span className="field__hint" id={`${id}-dica`}>
          {hint}
        </span>
      )}
    </label>
  );
}

/**
 * Número digitado como texto: enquanto se digita nada é corrigido (apagar o
 * "1" de "12" não pode virar outro número). O limite vale ao sair do campo.
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  className = 'input',
  ...rest
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const [text, setText] = useState(String(value));
  const shown = useRef(value);
  useEffect(() => {
    if (value === shown.current) return;
    shown.current = value;
    setText(String(value));
  }, [value]);

  const report = (next: number) => {
    shown.current = next;
    if (next !== value) onChange(next);
  };
  const settle = () => {
    const parsed = text.trim() === '' ? Number.NaN : Number(text);
    const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : value;
    setText(String(next));
    report(next);
  };
  return (
    <input
      {...rest}
      className={className}
      type="text"
      inputMode="numeric"
      value={text}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '');
        setText(digits);
        const parsed = Number(digits);
        if (digits !== '' && parsed >= min && parsed <= max) report(parsed);
      }}
      onBlur={settle}
      onKeyDown={(event) => {
        if (event.key === 'Enter') settle();
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Page scaffolding
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  subtitle,
  crumbs,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  crumbs?: Array<{ label: string; to?: string }>;
  actions?: ReactNode;
}) {
  return (
    <div>
      {crumbs && crumbs.length > 0 && (
        <nav className="crumbs" aria-label="Navegação">
          {crumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="row" style={{ gap: 6 }}>
              {index > 0 && <Icon name="chevronRight" size={14} />}
              {crumb.to ? <Link to={withListSearch(crumb.to)}>{crumb.label}</Link> : <span>{crumb.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header">
        <div>
          <h1 className="page-header__title">{title}</h1>
          {subtitle && <div className="page-header__sub">{subtitle}</div>}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  flush,
  children,
  className,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${flush ? 'card--flush' : ''} ${className ?? ''}`}>
      {(title || actions) && (
        <header className="card__header">
          <div>
            {title && <h2 className="card__title">{title}</h2>}
            {subtitle && <div className="card__sub">{subtitle}</div>}
          </div>
          {actions && <div className="card__actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ tone = 'neutral', children, plain }: { tone?: Tone; children: ReactNode; plain?: boolean }) {
  const cls = tone === 'neutral' ? '' : `badge--${tone}`;
  return <span className={`badge ${cls} ${plain ? 'badge--plain' : ''}`}>{children}</span>;
}

/** De onde veio: app Android, web… Mesmo selo em usuários, aparelhos, eventos e suporte. */
export function PlatformBadge({ platform }: { platform: string | null | undefined }) {
  if (!platform) return <span className="muted">—</span>;
  return (
    <Badge tone={PLATFORM_TONE[platform] ?? 'neutral'} plain>
      {PLATFORM_LABEL[platform] ?? platform}
    </Badge>
  );
}

export function PlatformBadges({ platforms, empty = '—' }: { platforms: string[] | null | undefined; empty?: ReactNode }) {
  if (!platforms || platforms.length === 0) return <span className="muted">{empty}</span>;
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
      {platforms.map((platform) => (
        <PlatformBadge key={platform} platform={platform} />
      ))}
    </span>
  );
}

/** Provedor da assinatura: Google Play (app) ou Asaas (web). */
export function ProviderBadge({ provider, short }: { provider: string | null | undefined; short?: boolean }) {
  if (!provider) return <span className="muted">—</span>;
  const info = SUBSCRIPTION_PROVIDER[provider];
  return (
    <span title={info?.hint}>
      <Badge tone={info?.tone ?? 'neutral'} plain>
        {info ? (short ? info.short : info.label) : provider}
      </Badge>
    </span>
  );
}

/**
 * Link para fora do painel (fatura, comprovante). A URL vem de terceiros:
 * só `https://` vira link, e sempre em aba nova sem `opener` nem `referrer`.
 */
export function ExternalLink({ href, children }: { href: string | null | undefined; children: ReactNode }) {
  if (!href || !/^https:\/\//i.test(href)) return <span className="muted">—</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function StatTile({
  label,
  value,
  foot,
  delta,
  tone,
  spark,
  hint,
}: {
  label: string;
  value: ReactNode;
  foot?: ReactNode;
  delta?: number | null;
  tone?: 'accent' | 'alert';
  spark?: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className={`tile ${tone ? `tile--${tone}` : ''}`}>
      <div className="tile__label">
        <span className="tile__title">{label}{hint && <InfoTip label={`O que é: ${label}`}>{hint}</InfoTip>}</span>
        {delta !== undefined && <Delta value={delta} />}
      </div>
      <div className="tile__value">{value}</div>
      {spark && <div className="tile__spark">{spark}</div>}
      {foot && <div className="tile__foot">{foot}</div>}
    </div>
  );
}

/**
 * Ícone de informação com a explicação de um número. Abre ao passar o mouse,
 * ao focar pelo teclado ou ao tocar (celular); o texto fica num portal fixo,
 * então não é cortado pelo cartão nem pela tabela.
 */
export function InfoTip({ children, label = 'Saiba mais' }: { children: ReactNode; label?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const show = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(300, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 12);
    setPos({ top: rect.bottom + 8, left });
  };
  const hide = () => setPos(null);
  useEscapeLayer(pos !== null, hide);
  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [pos]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="infotip"
        aria-label={label}
        aria-expanded={pos !== null}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(event) => {
          event.stopPropagation();
          if (pos) hide();
          else show();
        }}
      >
        <Icon name="info" size={14} />
      </button>
      {pos &&
        createPortal(
          <div className="infotip__pop" role="tooltip" style={{ top: pos.top, left: pos.left }}>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * A partir daqui a porcentagem deixa de informar: de 21 para 14.696 dá
 * "69881%", que ninguém lê e que não cabe no cartão. Vira "700×".
 */
const DELTA_AS_MULTIPLE = 10;

export function Delta({ value }: { value: number | null }) {
  if (value === null) return <span className="delta delta--flat">novo</span>;
  const rounded = Math.round(value * 100);
  if (rounded === 0) return <span className="delta delta--flat">0%</span>;
  const up = rounded > 0;
  return (
    <span
      className={`delta ${up ? 'delta--up' : 'delta--down'}`}
      title={value >= DELTA_AS_MULTIPLE ? `${fmtNumber(Math.round(value + 1))} vezes o período anterior` : undefined}
    >
      <Icon name={up ? 'arrowUp' : 'arrowDown'} size={12} />
      {value >= DELTA_AS_MULTIPLE ? `${fmtNumber(Math.round(value + 1))}×` : `${Math.abs(rounded)}%`}
    </span>
  );
}

export function Notice({ tone, title, children }: { tone: 'warning' | 'error' | 'info' | 'success'; title?: string; children: ReactNode }) {
  const icon: IconName = tone === 'success' ? 'check' : tone === 'info' ? 'info' : 'alert';
  return (
    <div className={`notice notice--${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <Icon name={icon} />
      <div>
        {title && <div className="notice__title">{title}</div>}
        <div>{children}</div>
      </div>
    </div>
  );
}

/**
 * Lista vazia que não acusa falta de dados quando o vazio é do filtro.
 */
export function Waiting({ query, lines = 3 }: { query: { error: unknown }; lines?: number }) {
  return query.error ? <div className="muted">Sem dados agora.</div> : <Skeleton lines={lines} />;
}

export function NoResults({ onClear, children }: { onClear: () => void; children?: ReactNode }) {
  return (
    <Empty icon="search" title="Nada encontrado com estes filtros">
      {children}
      <div className="empty__actions">
        <button type="button" className="btn btn--secondary btn--sm" onClick={onClear}>
          Limpar filtros
        </button>
      </div>
    </Empty>
  );
}

export function Empty({ icon = 'package', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__icon">
        <Icon name={icon} />
      </div>
      <div className="strong">{title}</div>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function Skeleton({ lines = 3, height = 14 }: { lines?: number; height?: number }) {
  return (
    <div className="stack stack--tight" aria-busy="true">
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="skeleton" style={{ height, width: `${100 - (index % 3) * 12}%` }} />
      ))}
    </div>
  );
}

export function KeyValue({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="kv">
      {items.map((item) => (
        <div key={item.label} style={{ display: 'contents' }}>
          <dt>{item.label}</dt>
          <dd>{item.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Time({ value, relative = true }: { value: string | null | undefined; relative?: boolean }) {
  if (!value) return <span className="muted">—</span>;
  return (
    <time dateTime={value} title={fmtDateTime(value)}>
      {relative ? fmtRelative(value) : fmtDateTime(value)}
    </time>
  );
}

/** Setas, Home e End entre abas ou opções; só a escolhida entra na ordem do Tab. */
function moveChoice<T extends string>(event: ReactKeyboardEvent<HTMLElement>, items: Array<{ key: T }>, value: T, onChange: (value: T) => void): void {
  const current = Math.max(0, items.findIndex((item) => item.key === value));
  const step = { ArrowRight: current + 1, ArrowDown: current + 1, ArrowLeft: current - 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
  if (step === undefined) return;
  event.preventDefault();
  const index = (step + items.length) % items.length;
  const next = items[index];
  if (!next) return;
  event.currentTarget.querySelectorAll<HTMLElement>('button')[index]?.focus();
  onChange(next.key);
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  items: Array<{ key: T; label: string; count?: number }>;
  label?: string;
}) {
  const known = items.some((item) => item.key === value);
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={(event) => moveChoice(event, items, value, onChange)}>
      {items.map((item, index) => (
        <button
          key={item.key}
          type="button"
          role="tab"
          aria-selected={item.key === value}
          tabIndex={item.key === value || (!known && index === 0) ? 0 : -1}
          className={`tab ${item.key === value ? 'active' : ''}`}
          onClick={() => onChange(item.key)}
        >
          {item.label}
          {item.count !== undefined && <span className="tab__count">{fmtNumber(item.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  items: Array<{ key: T; label: string }>;
  label?: string;
}) {
  const known = items.some((item) => item.key === value);
  return (
    <div className="chips" role="radiogroup" aria-label={label} onKeyDown={(event) => moveChoice(event, items, value, onChange)}>
      {items.map((item, index) => (
        <button
          key={item.key}
          type="button"
          role="radio"
          aria-checked={item.key === value}
          tabIndex={item.key === value || (!known && index === 0) ? 0 : -1}
          className={`chip ${item.key === value ? 'active' : ''}`}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal e confirmação
// ---------------------------------------------------------------------------

interface ModalProps {
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Enviando: nem Esc nem clique fora fecham. */
  busy?: boolean;
  /** Há algo digitado: Esc e clique fora perguntam antes de descartar. */
  dirty?: boolean;
}

export function Modal({ open, ...props }: ModalProps & { open: boolean }) {
  // O conteúdo só existe com a janela aberta: foco, rolagem e pilha seguem a montagem.
  return open ? <ModalLayer {...props} /> : null;
}

function ModalLayer({ onClose, title, description, children, wide, busy, dirty }: ModalProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  // Lido no primeiro desenho, antes de o `autoFocus` de um campo levar o foco.
  const [opener] = useState(() => document.activeElement);

  // Esc e clique fora costumam ser sem querer. O botão Cancelar é decisão: fecha direto.
  const dismiss = () => {
    if (busy) return;
    if (dirty) setAsking(true);
    else onClose();
  };
  useEscapeLayer(true, dismiss);

  useEffect(() => {
    if (!dialog.current) return;
    const releaseFocus = trapFocus(dialog.current);
    const releaseScroll = lockScroll();
    return () => {
      releaseFocus();
      releaseScroll();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [opener]);

  return createPortal(
    <div
      className="modal-backdrop"
      // O portal repassa os eventos ao pai no React: um clique aqui não é clique na linha da tabela.
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        dismiss();
      }}
    >
      <div ref={dialog} className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div>
          <h2 className="modal__title" id={titleId}>
            {title}
          </h2>
          {description && <div className="modal__desc">{description}</div>}
        </div>
        {children}
        <DiscardDialog open={asking} onKeep={() => setAsking(false)} onDiscard={onClose} />
      </div>
    </div>,
    document.body,
  );
}

/** Pergunta única do painel antes de jogar fora o que foi digitado. */
export function DiscardDialog({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  return (
    <Modal open={open} onClose={onKeep} title="Descartar o que você digitou?" description="O texto ainda não foi salvo e será perdido.">
      <div className="modal__actions">
        <button type="button" className="btn btn--ghost" onClick={onKeep}>
          Continuar editando
        </button>
        <button type="button" className="btn btn--danger-solid" onClick={onDiscard}>
          Descartar
        </button>
      </div>
    </Modal>
  );
}

/**
 * Confirmação de ação sensível.
 *
 * Toda ação que altera dado de cliente pede um motivo (vai para a auditoria)
 * e, quando `confirmWord` é informado, exige digitar a palavra — o padrão para
 * o que não se desfaz com um clique (excluir empresa, transferir propriedade).
 */
interface ConfirmProps {
  onClose: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  requireReason?: boolean;
  confirmWord?: string;
  onConfirm: (reason: string) => Promise<void>;
  /** Como função, recebe o erro da API para mostrá-lo no campo certo (`fieldError`). */
  children?: ReactNode | ((error: unknown) => ReactNode);
  /** Campos dos filhos que mostram o próprio erro: não se repetem no rodapé. */
  fields?: readonly string[];
  /** Os filhos têm algo digitado (o motivo já conta sozinho). */
  dirty?: boolean;
}

const MIN_REASON = 3;

export function ConfirmDialog({ open, ...props }: ConfirmProps & { open: boolean }) {
  return open ? <ConfirmLayer {...props} /> : null;
}

function ConfirmLayer({ onClose, title, description, confirmLabel = 'Confirmar', danger, requireReason = true, confirmWord, onConfirm, children, fields = [], dirty }: ConfirmProps) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  /** Já tentou confirmar: a partir daí os campos dizem o que falta. */
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const missingReason = requireReason && reason.trim().length < MIN_REASON;
  const missingWord = Boolean(confirmWord) && typed !== confirmWord;
  const reasonError = (tried && missingReason ? `Escreva o motivo com pelo menos ${MIN_REASON} letras.` : undefined) ?? (requireReason ? fieldError(error, 'reason') : undefined);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Uma janela aberta dentro de outra repassa o envio ao formulário de fora.
    event.stopPropagation();
    if (busy) return;
    setTried(true);
    if (missingReason || missingWord) {
      form.current?.querySelector<HTMLElement>(missingReason ? '[name="motivo"]' : '[name="confirmacao"]')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  const footer = formError(error, requireReason ? ['reason', ...fields] : fields);
  return (
    <Modal open onClose={onClose} title={title} description={description} busy={busy} dirty={Boolean(reason.trim()) || dirty}>
      <form ref={form} onSubmit={submit} className="stack">
        {typeof children === 'function' ? children(error) : children}
        {requireReason && (
          <Field label="Motivo" hint={`Pelo menos ${MIN_REASON} letras. Fica registrado na auditoria junto com a ação.`} error={reasonError}>
            <textarea
              name="motivo"
              className="textarea"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ex.: cliente relatou pelo WhatsApp em 30/09 que perdeu o aparelho"
              maxLength={500}
              autoFocus={!children}
            />
          </Field>
        )}
        {confirmWord && (
          <Field
            label={
              <>
                Digite <code>{confirmWord}</code> para confirmar
              </>
            }
            error={tried && missingWord ? `Digite ${confirmWord} exatamente assim.` : undefined}
          >
            <input name="confirmacao" className="input" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
          </Field>
        )}
        {footer && (
          <div className="field__error" role="alert">
            {footer}
          </div>
        )}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className={`btn ${danger ? 'btn--danger-solid' : 'btn--primary'}`} disabled={busy}>
            {busy ? 'Aguarde…' : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Menu de ações
// ---------------------------------------------------------------------------

export function ActionMenu({ label = 'Ações', items }: { label?: string; items: Array<{ label: string; icon?: IconName; danger?: boolean; onClick: () => void; disabled?: boolean } | 'sep'> }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // A lista é renderizada num portal com posição fixa: dentro de cartões com
  // overflow (tabelas roláveis, card--flush) ela seria cortada pelo pai.
  const place = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
  };

  useEscapeLayer(open, () => {
    setOpen(false);
    buttonRef.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    place();
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onScroll);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  return (
    <div className="menu">
      <button ref={buttonRef} type="button" className="btn btn--secondary" onClick={() => setOpen((value) => !value)} aria-haspopup="menu" aria-expanded={open}>
        {label}
        <Icon name="chevronDown" size={16} />
      </button>
      {open &&
        position &&
        createPortal(
          <div ref={listRef} className="menu__list menu__list--portal" role="menu" style={{ top: position.top, right: position.right }}>
            {items.map((item, index) =>
              item === 'sep' ? (
                <div key={`sep-${index}`} className="menu__sep" />
              ) : (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  className={`menu__item ${item.danger ? 'menu__item--danger' : ''}`}
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    // O item some com o menu: a janela que ele abre devolve o foco ao botão.
                    buttonRef.current?.focus();
                    item.onClick();
                  }}
                >
                  {item.icon && <Icon name={item.icon} />}
                  {item.label}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabela e paginação
// ---------------------------------------------------------------------------

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  numeric?: boolean;
  sortKey?: string;
  width?: string | number;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  rowHref,
  loading,
  error,
  onRetry,
  empty,
  sort,
  onSort,
  compact,
}: {
  rows: T[];
  columns: Array<Column<T>>;
  rowKey: (row: T) => string;
  /** Endereço da ficha: a primeira coluna vira link e a linha toda responde ao clique. */
  rowHref?: (row: T) => string;
  loading?: boolean;
  /** Falha da consulta. Linhas que já estavam na tela continuam nela. */
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  sort?: { key: string; order: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const stale = Boolean(error) && rows.length > 0;
  return (
    <>
    {stale && <div className="table-alert"><LoadError error={error} stale onRetry={onRetry} /></div>}
    <div className="table-wrap">
      <table className={`table ${compact ? 'table--compact' : ''}`}>
        <thead>
          <tr>
            {columns.map((column) => {
              const sortable = Boolean(column.sortKey && onSort);
              const active = sort && column.sortKey === sort.key;
              return (
                <th
                  key={column.key}
                  className={`${column.numeric ? 'num' : ''} ${sortable ? 'sortable' : ''}`}
                  style={column.width ? { width: column.width } : undefined}
                  aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {sortable ? (
                    <button type="button" className="th-sort" onClick={() => onSort?.(column.sortKey as string)}>
                      {column.header}
                      {active && <Icon name={sort.order === 'asc' ? 'arrowUp' : 'arrowDown'} size={12} />}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0 ? (
            Array.from({ length: 5 }, (_, index) => (
              <tr key={`sk-${index}`}>
                {columns.map((column) => (
                  <td key={column.key}>
                    <div className="skeleton" style={{ width: `${55 + ((index * 17) % 40)}%` }} />
                  </td>
                ))}
              </tr>
            ))
          ) : rows.length === 0 && error ? (
            <tr>
              <td colSpan={columns.length}>
                <LoadError error={error} onRetry={onRetry} />
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length}>{empty ?? <Empty title="Nada por aqui" />}</td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                className={rowHref ? 'clickable' : ''}
                onClick={
                  rowHref
                    ? (event) => {
                        // Links e botões da linha respondem por si; selecionar texto para copiar não abre a ficha.
                        if ((event.target as HTMLElement).closest('a, button, input, select, label') || window.getSelection()?.toString()) return;
                        navigate(rowHref(row));
                      }
                    : undefined
                }
              >
                {columns.map((column, index) => (
                  <td key={column.key} className={column.numeric ? 'num' : ''}>
                    {rowHref && index === 0 ? (
                      <Link to={rowHref(row)} className="row-link">
                        {column.render(row)}
                      </Link>
                    ) : (
                      column.render(row)
                    )}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
    </>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="pagination">
      <span>
        {total === 0 ? 'Nenhum registro' : `${fmtNumber(from)}–${fmtNumber(to)} de ${fmtNumber(total)}`}
      </span>
      <div className="pagination__controls">
        {onPageSize && (
          <select className="select select--sm" value={pageSize} onChange={(event) => onPageSize(Number(event.target.value))} aria-label="Itens por página">
            {[25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size} por página
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn--ghost btn--sm btn--icon" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Página anterior">
          <Icon name="chevronLeft" />
        </button>
        <span>
          {page} / {pages}
        </span>
        <button type="button" className="btn btn--ghost btn--sm btn--icon" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Próxima página">
          <Icon name="chevronRight" />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dados brutos
// ---------------------------------------------------------------------------

export function Props({ value }: { value: Record<string, unknown> }) {
  const entries = Object.entries(value ?? {});
  if (entries.length === 0) return null;
  return (
    <div className="props">
      {entries.map(([key, item]) => (
        <span key={key} className="props__item">
          <span className="props__key">{key}:</span>
          <span>{typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)}</span>
        </span>
      ))}
    </div>
  );
}

export function Json({ value }: { value: unknown }) {
  return <pre className="json">{JSON.stringify(value, null, 2)}</pre>;
}

export function Details({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn btn--link small" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {summary} <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      {open && <div style={{ marginTop: 6 }}>{children}</div>}
    </div>
  );
}

/**
 * Copia para a área de transferência. Devolve `false` quando o navegador não
 * deixa (página sem HTTPS, permissão negada), para a tela avisar.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyId({ id }: { id: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="btn btn--link mono small"
      title="Copiar identificador"
      onClick={() => {
        void copyText(id).then((copied) =>
          copied ? toast.push('Identificador copiado.') : toast.push('Não foi possível copiar. Selecione o texto e copie manualmente.', 'error'),
        );
      }}
    >
      {id}
    </button>
  );
}
