import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';

import { lockPage, unlockPage } from './page-lock';

/**
 * O que toda sobreposição (diálogo, gaveta, leitor de código, foto) precisa
 * ter igual: Esc e Voltar fecham só a camada de cima, o foco fica dentro dela
 * e volta para onde estava, e nada digitado some sem a pessoa confirmar.
 */

interface Layer {
  requestClose: () => void;
  root: RefObject<HTMLElement | null>;
}

const layers: Layer[] = [];

// ---------------------------------------------------------------------------
// Voltar do navegador e do Android
// ---------------------------------------------------------------------------

/**
 * Cada camada aberta tem uma entrada no histórico com o mesmo endereço; Voltar
 * consome a entrada e fecha a camada em vez de sair da tela. O roteador não
 * vê essas idas e vindas (são engolidas na captura): para ele, a página é a mesma.
 */
const DEPTH = 'esCamada';
let ownPops = 0;
let basePath = '';
let baseSearch = '';
let syncTimer = 0;

const depthOf = (state: unknown): number => Number((state as Record<string, unknown> | null)?.[DEPTH] ?? 0) || 0;

function syncHistory(): void {
  const current = depthOf(window.history.state);
  if (current < layers.length) {
    for (let depth = current + 1; depth <= layers.length; depth += 1) {
      window.history.pushState({ ...((window.history.state as object | null) ?? {}), [DEPTH]: depth }, '');
    }
  } else if (current > layers.length) {
    ownPops += 1;
    window.history.go(layers.length - current);
  }
}

/** Adiado: fechar e navegar no mesmo clique não pode desfazer a navegação. */
function scheduleSync(): void {
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(syncHistory, 0);
}

function onPopState(event: PopStateEvent): void {
  if (ownPops > 0) {
    ownPops -= 1;
    event.stopImmediatePropagation();
    scheduleSync();
    return;
  }
  if (layers.length === 0) {
    // Entrada que sobrou de uma camada já fechada (um link de dentro dela levou a outra tela).
    if (depthOf(event.state) > 0) scheduleSync();
    return;
  }
  if (window.location.pathname !== basePath) return;
  if (window.location.search === baseSearch) event.stopImmediatePropagation();
  layers.at(-1)?.requestClose();
  // Se a camada não fechou (enviando, ou esperando a confirmação), a entrada volta.
  window.setTimeout(syncHistory, 40);
}

function onKeyDown(event: KeyboardEvent): void {
  const top = layers.at(-1);
  if (!top) return;
  if (event.key === 'Escape') {
    // Quem tratou a tecla antes (lista de sugestões aberta) fica com ela.
    if (event.defaultPrevented) return;
    event.preventDefault();
    top.requestClose();
    return;
  }
  if (event.key === 'Tab') trapTab(event, top.root.current);
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', onPopState, { capture: true });
  document.addEventListener('keydown', onKeyDown);
}

// ---------------------------------------------------------------------------
// Foco
// ---------------------------------------------------------------------------

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapTab(event: KeyboardEvent, root: HTMLElement | null): void {
  if (!root) return;
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.tabIndex >= 0 && item.getClientRects().length > 0);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (!root.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

// ---------------------------------------------------------------------------
// Alterações não salvas
// ---------------------------------------------------------------------------

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isTracked = (target: EventTarget | null): target is Control =>
  (target instanceof HTMLInputElement && !['search', 'file', 'button', 'submit', 'hidden'].includes(target.type)) ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement;

const valueOf = (control: Control): string => (control instanceof HTMLInputElement && /^(checkbox|radio)$/.test(control.type) ? String(control.checked) : control.value);

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface LayerOptions {
  /** Enviando: Esc, Voltar, X e clique fora não fecham (o erro precisa de alguém para ler). */
  busy?: boolean;
  /** Algo além dos campos mudou (foto, assinatura). Os campos são percebidos sozinhos. */
  dirty?: boolean;
  /** `false`: sem formulário para proteger (confirmações, avisos). */
  guard?: boolean;
  /** Elemento que recebe o foco ao abrir; padrão: o `autoFocus` de dentro ou a própria camada. */
  initialFocus?: RefObject<HTMLElement | null>;
}

export function useLayer(open: boolean, onClose: () => void, { busy = false, dirty = false, guard = true, initialFocus }: LayerOptions = {}) {
  const root = useRef<HTMLElement | null>(null);
  const [confirming, setConfirming] = useState(false);
  const initial = useRef(new Map<Control, string>());
  const latest = useRef({ onClose, busy, dirty, guard });
  latest.current = { onClose, busy, dirty, guard };

  // Lido no render, antes de um `autoFocus` de dentro da camada mudar o foco.
  const wasOpen = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  if (typeof document !== 'undefined' && open !== wasOpen.current) {
    if (open) opener.current = document.activeElement as HTMLElement | null;
    wasOpen.current = open;
  }

  const requestClose = useCallback(() => {
    const now = latest.current;
    if (now.busy) return;
    const typed = [...initial.current].some(([control, value]) => control.isConnected && valueOf(control) !== value);
    if (now.guard && (now.dirty || typed)) setConfirming(true);
    else now.onClose();
  }, []);

  useEffect(() => {
    if (!open) return;
    const layer: Layer = { requestClose, root };
    if (layers.length === 0) {
      basePath = window.location.pathname;
      baseSearch = window.location.search;
    }
    layers.push(layer);
    scheduleSync();
    lockPage();
    initial.current.clear();
    setConfirming(false);

    const element = root.current;
    const remember = (event: FocusEvent) => {
      if (isTracked(event.target) && !initial.current.has(event.target)) initial.current.set(event.target, valueOf(event.target));
    };
    element?.addEventListener('focusin', remember);
    // O campo com `autoFocus` já recebeu o foco quando este efeito roda.
    // A espera curta deixa o formulário preencher os valores iniciais primeiro.
    const first = window.setTimeout(() => {
      const active = document.activeElement;
      if (isTracked(active) && element?.contains(active)) initial.current.set(active, valueOf(active));
    }, 60);
    if (initialFocus?.current) initialFocus.current.focus({ preventScroll: true });
    else if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true });

    const path = window.location.pathname;
    return () => {
      window.clearTimeout(first);
      element?.removeEventListener('focusin', remember);
      layers.splice(layers.indexOf(layer), 1);
      scheduleSync();
      unlockPage();
      // Um link de dentro levou a outra tela: lá o foco e a rolagem são outros.
      if (window.location.pathname === path && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, [open, requestClose, initialFocus]);

  return {
    root,
    requestClose,
    confirming: open && confirming,
    keepEditing: () => setConfirming(false),
    discard: () => {
      setConfirming(false);
      latest.current.onClose();
    },
  };
}

/** Fechar "com cuidado" para os botões de dentro da camada (Cancelar). */
export const LayerContext = createContext<{ requestClose: () => void } | null>(null);
export const useLayerClose = () => useContext(LayerContext)?.requestClose;
