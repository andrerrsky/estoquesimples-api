import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useBlocker } from 'react-router-dom';

import { errorMessage } from '../api/client';
import { fmtDateTime, fmtInteger, fmtRelative } from '../lib/format';
import type { Tone } from '../lib/labels';
import { Icon, type IconName } from './Icon';
import { LayerContext, useLayer, useLayerClose, type LayerOptions } from './overlay';
import { revealIfHidden } from './page-lock';

export { revealIfHidden } from './page-lock';

// ---------------------------------------------------------------------------
// Avisos (toasts) — com ação opcional, para o "Desfazer" que o app oferece
// ---------------------------------------------------------------------------

interface ToastOptions {
  tone?: 'default' | 'success' | 'error';
  action?: { label: string; onClick: () => void };
  /** Milissegundos na tela. Avisos com ação ficam 15 s, como no app. */
  duration?: number;
}

interface Toast extends ToastOptions {
  id: number;
  message: string;
}

const ToastContext = createContext<{ push: (message: string, options?: ToastOptions) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  // O portal dos avisos só entra depois do primeiro render: a página inicial
  // chega pré-renderizada e é hidratada (main.tsx), e o React não aceita um
  // portal no meio da hidratação.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);

  const push = useCallback(
    (message: string, options: ToastOptions = {}) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((current) => [...current.slice(-2), { id, message, ...options }]);
      window.setTimeout(() => dismiss(id), options.duration ?? (options.action ? 15_000 : options.tone === 'error' ? 7_000 : 4_500));
    },
    [dismiss],
  );

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted && createPortal(
        <div className="toasts" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} role={toast.tone === 'error' ? 'alert' : 'status'} className={`toast ${toast.tone && toast.tone !== 'default' ? `toast--${toast.tone}` : ''}`}>
              <span className="toast__message">{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  className="toast__action"
                  onClick={() => {
                    toast.action?.onClick();
                    dismiss(toast.id);
                  }}
                >
                  {toast.action.label}
                </button>
              )}
              <button type="button" className="toast__close" aria-label="Fechar aviso" onClick={() => dismiss(toast.id)}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast fora do ToastProvider');
  return {
    push: context.push,
    success: (message: string, options?: ToastOptions) => context.push(message, { ...options, tone: 'success' }),
    error: (error: unknown) => context.push(errorMessage(error), { tone: 'error' }),
  };
}

// ---------------------------------------------------------------------------
// Estrutura de página
// ---------------------------------------------------------------------------

/** Nome da tela na aba, no histórico do navegador e no leitor de tela. */
export function usePageTitle(title: string | null): void {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · Estoque Simples`;
  }, [title]);
}

export function PageHeader({
  title,
  subtitle,
  actions,
  crumbs,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  crumbs?: Array<{ label: string; to?: string }>;
}) {
  usePageTitle(typeof title === 'string' ? title : null);
  return (
    <header>
      {crumbs && (
        <nav className="crumbs" aria-label="Você está em">
          {crumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="row" style={{ gap: 6 }}>
              {index > 0 && <Icon name="chevronRight" size={14} />}
              {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : <span>{crumb.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-header__title">{title}</h1>
          {subtitle && <p className="page-header__sub">{subtitle}</p>}
        </div>
        {actions && <div className="page-header__actions no-print">{actions}</div>}
      </div>
    </header>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  flush,
  className,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card ${flush ? 'card--flush' : ''} ${className ?? ''}`}>
      {(title || actions) && (
        <div className="card__header">
          <div style={{ minWidth: 0 }}>
            {title && <h2 className="card__title">{title}</h2>}
            {subtitle && <div className="card__sub">{subtitle}</div>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tile({ label, value, foot, alert, to }: { label: string; value: ReactNode; foot?: ReactNode; alert?: boolean; to?: string }) {
  const content = (
    <>
      <div className="tile__label">{label}</div>
      <div className="tile__value">{value}</div>
      {foot && <div className="tile__foot">{foot}</div>}
    </>
  );
  const className = `tile ${alert ? 'tile--alert' : ''} ${to ? 'tile--link' : ''}`;
  return to ? (
    <Link to={to} className={className}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone | 'solid'; children: ReactNode }) {
  return <span className={`badge ${tone === 'neutral' ? '' : `badge--${tone}`}`}>{children}</span>;
}

export function Notice({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: 'info' | 'warning' | 'error' | 'success';
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const icon: IconName = tone === 'success' ? 'check' : tone === 'info' ? 'info' : 'alert';
  const ref = useRef<HTMLDivElement>(null);
  const text = typeof children === 'string' ? children : title ?? '';
  // Aviso de erro que aparece fora da vista (topo de um formulário longo, de
  // uma gaveta rolada): a tela vai até ele, para a pessoa ver o que houve.
  useEffect(() => {
    if (tone !== 'error') return;
    revealIfHidden(ref.current);
  }, [tone, text]);
  return (
    <div ref={ref} className={`notice notice--${tone}${action ? ' notice--with-action' : ''}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={icon} />
      <div style={{ minWidth: 0 }}>
        {title && <div className="notice__title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {action && <div className="notice__actions">{action}</div>}
    </div>
  );
}

export function Empty({ icon = 'box', title, children, actions }: { icon?: IconName; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__icon">
        <Icon name={icon} size={24} />
      </div>
      <div className="empty__title">{title}</div>
      {children && <div className="empty__text">{children}</div>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}

export function Skeleton({ lines = 3, height = 16 }: { lines?: number; height?: number }) {
  return (
    <div className="stack stack--tight" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="skeleton" style={{ height, width: `${92 - ((index * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row muted" role="status">
      <span className="spinner" />
      {label && <span>{label}</span>}
    </span>
  );
}

/** Estado de carregamento/erro padrão de uma consulta. */
export function QueryState({ loading, error, onRetry }: { loading: boolean; error: unknown; onRetry?: () => void }) {
  if (loading) {
    return (
      <div style={{ padding: 18 }} role="status">
        <span className="sr-only">Carregando…</span>
        <Skeleton lines={5} />
      </div>
    );
  }
  if (error) {
    return (
      <Empty icon="alert" title="Não foi possível carregar" actions={onRetry && <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>Tentar de novo</button>}>
        {errorMessage(error)}
      </Empty>
    );
  }
  return null;
}

export function KeyValue({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="kv">
      {items.map((item) => (
        <div key={item.label} style={{ display: 'contents' }}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Time({ value, relative = true }: { value: string | null | undefined; relative?: boolean }) {
  if (!value) return <span className="muted">—</span>;
  return <time dateTime={value} title={fmtDateTime(value)}>{relative ? fmtRelative(value) : fmtDateTime(value)}</time>;
}

export function Meter({ value, max, label = 'Uso do limite' }: { value: number; max: number; label?: string }) {
  const ratio = max <= 0 ? 1 : Math.min(1, value / max);
  const tone = ratio >= 1 ? 'meter__fill--error' : ratio >= 0.8 ? 'meter__fill--warning' : '';
  return (
    <div className="meter" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div className={`meter__fill ${tone}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controles
// ---------------------------------------------------------------------------

export function Field({
  label,
  optional,
  hint,
  error: givenError,
  check,
  full,
  children,
}: {
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string | undefined;
  /** Conferência ao sair do campo preenchido; devolve a mensagem ou nada. */
  check?: (value: string) => string | undefined;
  full?: boolean;
  children: ReactNode;
}) {
  const root = useRef<HTMLLabelElement>(null);
  const noteId = useId();
  // O erro some assim que a pessoa mexe no campo e volta no próximo envio, se continuar.
  const [touched, setTouched] = useState(false);
  const [local, setLocal] = useState<string | undefined>();
  const error = (touched ? undefined : givenError) ?? local;
  useEffect(() => setTouched(false), [givenError]);
  useEffect(() => {
    const form = root.current?.closest('form');
    const reset = () => setTouched(false);
    form?.addEventListener('submit', reset);
    return () => form?.removeEventListener('submit', reset);
  }, []);
  const described = error || hint ? noteId : null;
  // Liga a mensagem ao campo, seja ele um input simples ou um seletor dentro de
  // outro componente: o leitor de tela lê o erro junto com o campo.
  useLayoutEffect(() => {
    const control = root.current?.querySelector('input:not([type="file"]), textarea, select');
    if (!control) return;
    if (error) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
    if (described) control.setAttribute('aria-describedby', described);
    else control.removeAttribute('aria-describedby');
  });
  return (
    <label
      ref={root}
      className={`field ${full ? 'field--full' : ''}`}
      onInput={() => {
        setTouched(true);
        setLocal(undefined);
      }}
      onBlur={(event) => {
        if (check && event.target instanceof HTMLInputElement) setLocal(event.target.value.trim() ? check(event.target.value) : undefined);
      }}
    >
      <span className="field__label">
        {label} {optional && <span className="field__optional">(opcional)</span>}
      </span>
      {children}
      {error ? <span className="field__error" id={noteId}>{error}</span> : hint ? <span className="field__hint" id={noteId}>{hint}</span> : null}
    </label>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  autoFocus,
  action,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoFocus?: boolean;
  action?: ReactNode;
}) {
  return (
    <div className="input-group toolbar__search">
      <Icon name="search" className="input-group__icon" />
      <input
        className="input"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        style={action ? { paddingRight: 44 } : undefined}
      />
      {action && <span className="input-group__action">{action}</span>}
    </div>
  );
}

/** Setas, Home e End entre os itens de um grupo (chips, abas, menu), como o leitor de tela anuncia. */
export function moveFocusWithArrows(event: KeyboardEvent<HTMLElement>, selector: string, select = false): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== 'Home' && event.key !== 'End') return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (items.length === 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (step ?? 0) + items.length) % items.length;
  items[next]?.focus();
  if (select) items[next]?.click();
}

export function Chips<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  items: Array<{ key: T; label: string; count?: number | undefined }>;
  label: string;
}) {
  return (
    <div className="chips" role="radiogroup" aria-label={label} onKeyDown={(event) => moveFocusWithArrows(event, '[role="radio"]', true)}>
      {items.map((item) => (
        <button key={item.key} type="button" role="radio" aria-checked={item.key === value} tabIndex={item.key === value ? 0 : -1} className={`chip ${item.key === value ? 'active' : ''}`} onClick={() => onChange(item.key)}>
          {item.label}
          {item.count !== undefined && <span className="chip__count">{fmtInteger(item.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (value: T) => void; items: Array<{ key: T; label: string }> }) {
  return (
    <div className="tabs" role="tablist" onKeyDown={(event) => moveFocusWithArrows(event, '[role="tab"]', true)}>
      {items.map((item) => (
        <button key={item.key} type="button" role="tab" aria-selected={item.key === value} tabIndex={item.key === value ? 0 : -1} className={`tab ${item.key === value ? 'active' : ''}`} onClick={() => onChange(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const turned = useRef(false);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  // Página além do fim (último item excluído, link antigo): vai para a última que existe.
  useEffect(() => {
    if (total > 0 && page > pages) onPage(pages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, page, pages]);
  // Depois da troca, e não no clique: com a página na URL, o roteador ainda
  // devolveria a rolagem para onde estava.
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    const top = root.current?.parentElement?.getBoundingClientRect().top;
    if (top !== undefined && top < 72) window.scrollTo({ top: Math.max(0, window.scrollY + top - 84), behavior: 'instant' });
  }, [page]);
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  // A página nova começa do primeiro item, não do rodapé onde está o botão.
  const go = (next: number) => {
    turned.current = true;
    onPage(next);
  };
  return (
    <div className="pagination" ref={root}>
      <span>
        {fmtInteger(from)}–{fmtInteger(to)} de {fmtInteger(total)}
      </span>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="btn btn--ghost btn--sm" disabled={page <= 1} onClick={() => go(page - 1)}>
          <Icon name="chevronLeft" size={16} /> Anterior
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={page >= pages} onClick={() => go(page + 1)}>
          Próxima <Icon name="chevronRight" size={16} />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sobreposições
// ---------------------------------------------------------------------------

const DISCARD_TITLE = 'Descartar o que você preencheu?';

/** Pergunta antes de perder o que foi digitado; abre sobre a própria camada. */
function DiscardDialog({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  return (
    <Modal open={open} onClose={onKeep} title={DISCARD_TITLE} description="As informações ainda não foram salvas." guard={false} initialFocus={keep}>
      <div className="row row--end" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--danger" onClick={onDiscard}>Descartar</button>
        <button type="button" ref={keep} className="btn btn--primary" onClick={onKeep}>Continuar preenchendo</button>
      </div>
    </Modal>
  );
}

/** "Cancelar" de um formulário em diálogo ou gaveta: pergunta se algo foi digitado. */
export function CancelButton({ onClick, disabled, children = 'Cancelar' }: { onClick?: () => void; disabled?: boolean; children?: ReactNode }) {
  const close = useLayerClose();
  return (
    <button type="button" className="btn btn--ghost" disabled={disabled} onClick={close ?? onClick}>
      {children}
    </button>
  );
}

/**
 * Página com formulário: avisa antes de sair (menu, Voltar, fechar a aba) com
 * algo digitado e não salvo.
 */
export function UnsavedGuard({ when }: { when: boolean | (() => boolean) }) {
  // Lido na hora de sair: uma `ref` mudada no envio já vale, sem esperar o React redesenhar.
  const pending = () => (typeof when === 'function' ? when() : when);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => pending() && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pending()) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });
  return <DiscardDialog open={blocker.state === 'blocked'} onKeep={() => blocker.reset?.()} onDiscard={() => blocker.proceed?.()} />;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  wide,
  children,
  actions,
  busy = false,
  dirty = false,
  guard = true,
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
  actions?: ReactNode;
} & LayerOptions) {
  const titleId = useId();
  const layer = useLayer(open, onClose, { busy, dirty, guard, initialFocus });
  if (!open) return null;
  return createPortal(
    <LayerContext.Provider value={layer}>
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && layer.requestClose()}>
      <div className={`modal ${wide ? 'modal--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={layer.root as RefObject<HTMLDivElement>}>
        <div className="modal__header">
          <div>
            <h2 className="modal__title" id={titleId}>{title}</h2>
            {description && <div className="modal__description">{description}</div>}
          </div>
          <button type="button" className="icon-btn" aria-label="Fechar" disabled={busy} onClick={layer.requestClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="modal__body">{children}</div>
        {actions && <div className="modal__actions">{actions}</div>}
      </div>
    </div>
    {guard && <DiscardDialog open={layer.confirming} onKeep={layer.keepEditing} onDiscard={layer.discard} />}
    </LayerContext.Provider>,
    document.body,
  );
}

/** Painel lateral (desktop) ou tela cheia (celular): detalhe e formulários longos. */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  busy = false,
  dirty = false,
  guard = true,
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
} & LayerOptions) {
  const titleId = useId();
  const layer = useLayer(open, onClose, { busy, dirty, guard, initialFocus });
  if (!open) return null;
  return createPortal(
    <LayerContext.Provider value={layer}>
    <div className="overlay overlay--drawer" onMouseDown={(event) => event.target === event.currentTarget && layer.requestClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={layer.root}>
        <div className="drawer__header">
          <div style={{ minWidth: 0 }}>
            <h2 className="drawer__title" id={titleId}>{title}</h2>
            {subtitle && <div className="drawer__sub">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" aria-label="Fechar" disabled={busy} onClick={layer.requestClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="drawer__body">{children}</div>
        {footer && <div className="drawer__footer">{footer}</div>}
      </aside>
    </div>
    <DiscardDialog open={layer.confirming} onKeep={layer.keepEditing} onDiscard={layer.discard} />
    </LayerContext.Provider>,
    document.body,
  );
}

/** Lançado por `onConfirm` quando o erro já está mostrado junto do campo. */
export class FieldRefused extends Error {}

/**
 * Confirmação de uma ação. `onConfirm` pode ser assíncrono: o botão fica
 * ocupado e, se der erro, a mensagem aparece no próprio diálogo.
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel = 'Confirmar',
  danger,
  onConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown> | void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // Ação perigosa: o foco começa em Cancelar, para um Enter distraído não excluir
  // nada. Com campo para preencher, começa nele; senão, no botão de confirmar.
  useEffect(() => {
    if (!open) return;
    const field = form.current?.querySelector<HTMLElement>('input, textarea, select');
    (field ?? (danger ? cancel.current : form.current?.querySelector<HTMLElement>('[type="submit"]')))?.focus({ preventScroll: true });
  }, [open, danger]);

  useEffect(() => {
    if (open) {
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (caught) {
      if (!(caught instanceof FieldRefused)) setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} description={description} busy={busy} guard={false}>
      <form onSubmit={submit} className="stack" ref={form}>
        {children}
        {error && <Notice tone="error">{error}</Notice>}
        <div className="row row--end" style={{ flexWrap: 'wrap' }}>
          <button type="button" ref={cancel} className="btn btn--ghost" onClick={onClose} disabled={busy}>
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

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** Menu suspenso ancorado ao botão, renderizado em portal para não ser cortado. */
export function Menu({
  trigger,
  items,
  label,
  header,
}: {
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu'; ref: React.RefObject<HTMLButtonElement | null> }) => ReactNode;
  items: Array<MenuItem | 'sep'>;
  label: string;
  header?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !menu.current) return;
    const rect = anchor.current.getBoundingClientRect();
    const size = menu.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - size.width, window.innerWidth - size.width - 8));
    const below = rect.bottom + 6;
    const top = below + size.height > window.innerHeight - 8 ? Math.max(8, rect.top - size.height - 6) : below;
    setPosition({ top, left });
  }, [open]);

  // Depois de posicionado (escondido, o navegador não aceita o foco).
  useEffect(() => {
    if (open && position) menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    // O alvo de 'resize' é a window, que não é um Node: chamar contains() com ela
    // quebrava a página em celulares onde a barra de endereço some ao rolar.
    const dentroDoMenu = (event: Event) => {
      const alvo = event.target;
      if (!(alvo instanceof Node)) return false;
      return Boolean(menu.current?.contains(alvo) || anchor.current?.contains(alvo));
    };
    const close = (event: Event) => {
      if (dentroDoMenu(event)) return;
      setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Tab') setOpen(false);
      if (event.key !== 'Escape') return;
      // Só o menu fecha: a camada por baixo (gaveta) não recebe este Esc.
      event.preventDefault();
      setOpen(false);
      anchor.current?.focus();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <>
      {trigger({ onClick: () => setOpen((value) => !value), 'aria-expanded': open, 'aria-haspopup': 'menu', ref: anchor })}
      {open &&
        createPortal(
          <div ref={menu} className="menu" role="menu" aria-label={label} onKeyDown={(event) => moveFocusWithArrows(event, '[role="menuitem"]:not([disabled])')} style={position ? { top: position.top, left: position.left } : { visibility: 'hidden', top: 0, left: 0 }}>
            {header}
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
                    // O que abrir a seguir devolve o foco ao botão do menu ao fechar.
                    anchor.current?.focus({ preventScroll: true });
                    item.onClick();
                  }}
                >
                  {item.icon && <Icon name={item.icon} size={16} />}
                  {item.label}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
