import { useEffect, useRef } from 'react';

/**
 * Camadas abertas por cima da tela (janela, menu, balão). Uma lista só para
 * todas: o Esc fecha a de cima e não a pilha inteira.
 */
const layers: Array<{ current: () => void }> = [];

document.addEventListener('keydown', (event) => {
  // Durante a composição de um acento, o Esc é do teclado, não da janela.
  if (event.key !== 'Escape' || event.isComposing) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  event.preventDefault();
  top.current();
});

export function useEscapeLayer(active: boolean, onEscape: () => void): void {
  const handler = useRef(onEscape);
  useEffect(() => {
    handler.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    layers.push(handler);
    return () => {
      const index = layers.lastIndexOf(handler);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [active]);
}

/** Trava a rolagem do fundo enquanto houver janela aberta, sem a tela "pular" quando a barra some. */
let locks = 0;
let previousStyle = { overflow: '', paddingRight: '' };

export function lockScroll(): () => void {
  if (locks === 0) {
    const { body } = document;
    previousStyle = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
    const bar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = 'hidden';
    if (bar > 0) body.style.paddingRight = `${bar}px`;
  }
  locks += 1;
  return () => {
    locks -= 1;
    if (locks === 0) Object.assign(document.body.style, previousStyle);
  };
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled)';

/** Janelas abertas, da mais antiga para a mais nova: só a de cima prende o foco. */
const dialogs: HTMLElement[] = [];

/** Leva o foco para dentro da janela e o mantém lá. Devolve a limpeza. */
export function trapFocus(dialog: HTMLElement): () => void {
  dialogs.push(dialog);
  // `autoFocus` de um campo já agiu antes deste efeito: respeita.
  if (!dialog.contains(document.activeElement)) {
    (dialog.querySelector<HTMLElement>(FIELD) ?? dialog.querySelector<HTMLElement>(FOCUSABLE) ?? dialog).focus();
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || dialogs[dialogs.length - 1] !== dialog) return;
    const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.getClientRects().length > 0);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const active = document.activeElement;
    const outside = !dialog.contains(active) || active === dialog;
    if (event.shiftKey ? outside || active === first : outside || active === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  document.addEventListener('keydown', onKey);
  return () => {
    document.removeEventListener('keydown', onKey);
    dialogs.splice(dialogs.lastIndexOf(dialog), 1);
  };
}
