/** Rola até o elemento se ele não estiver inteiro na tela (suave, se o sistema permitir). */
export function revealIfHidden(element: Element | null): void {
  if (!element || typeof window === 'undefined') return;
  const box = element.getBoundingClientRect();
  // Dentro de uma gaveta ou diálogo, o que vale é a área rolável dela.
  const scroller = element.closest('.drawer__body, .dialog__body, .modal__body');
  const area = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const topbar = scroller ? 0 : 72;
  if (box.top >= area.top + topbar && box.bottom <= area.bottom) return;
  const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
}

/**
 * Página travada enquanto houver gaveta, diálogo ou confirmação aberta.
 *
 * No iPhone, `overflow: hidden` no body não basta: o Safari continua rolando a
 * lista por trás, e ao abrir o teclado empurra a página inteira (o cabeçalho
 * da gaveta some e os últimos campos ficam atrás do teclado). Por isso:
 *  - o body fica `position: fixed` no ponto onde estava (e volta para lá ao fechar);
 *  - a sobreposição acompanha a área VISÍVEL (VisualViewport): com o teclado
 *    aberto, ela encolhe até a borda dele (`--vv-top`/`--vv-height`, ver .overlay);
 *  - o campo em foco é rolado para dentro da área visível quando o teclado
 *    abre ou o foco muda.
 * Contagem de travas: uma confirmação aberta sobre uma gaveta não destrava a página ao fechar.
 */
let pageLocks = 0;
let lockedScrollY = 0;
let previousBodyStyle = '';
let lockedPath = '';

const FIELD = 'input, textarea, select, [contenteditable="true"]';
const SCROLLERS = '.drawer__body, .modal__body';

function revealFocusedField(): void {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || !element.matches(FIELD) || !element.closest(SCROLLERS)) return;
  revealIfHidden(element);
}

function trackViewport(): void {
  const viewport = window.visualViewport;
  const root = document.documentElement.style;
  // Com zoom de pinça a área visível não é "a tela": a sobreposição volta a ocupar tudo.
  if (!viewport || viewport.scale > 1.01) {
    root.removeProperty('--vv-top');
    root.removeProperty('--vv-height');
    return;
  }
  root.setProperty('--vv-top', `${Math.round(viewport.offsetTop)}px`);
  root.setProperty('--vv-height', `${Math.round(viewport.height)}px`);
}

let revealTimer = 0;
function onViewportChange(): void {
  trackViewport();
  // O teclado termina de abrir em ~250 ms: revela depois que a área visível assentou.
  window.clearTimeout(revealTimer);
  revealTimer = window.setTimeout(revealFocusedField, 60);
}

function onFocusIn(event: FocusEvent): void {
  if (event.target instanceof HTMLElement && event.target.closest(SCROLLERS)) {
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(revealFocusedField, 300);
  }
}

/**
 * Link de dentro da sobreposição que leva a outra tela: com o body preso, a
 * rolagem lida pelo roteador é zero, e Voltar abriria a lista no topo. Solta
 * a página no ponto certo antes de o roteador guardar a posição; se a
 * navegação não acontecer (a pessoa preferiu não descartar), prende de novo.
 */
function onLinkClick(event: MouseEvent): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link || link.getAttribute('target') === '_blank') return;
  const top = lockedScrollY;
  releaseBody();
  window.scrollTo({ top, behavior: 'instant' });
  window.setTimeout(() => {
    if (pageLocks > 0 && window.location.pathname === lockedPath) holdBody();
  }, 0);
}

function holdBody(): void {
  Object.assign(document.body.style, { position: 'fixed', top: `-${lockedScrollY}px`, left: '0', right: '0', width: '100%', overflow: 'hidden' });
}

function releaseBody(): void {
  if (previousBodyStyle) document.body.setAttribute('style', previousBodyStyle);
  else document.body.removeAttribute('style');
}

export function lockPage(): void {
  pageLocks += 1;
  if (pageLocks > 1) return;
  lockedScrollY = window.scrollY;
  lockedPath = window.location.pathname;
  previousBodyStyle = document.body.getAttribute('style') ?? '';
  holdBody();
  document.addEventListener('click', onLinkClick, { capture: true });
  trackViewport();
  window.visualViewport?.addEventListener('resize', onViewportChange);
  window.visualViewport?.addEventListener('scroll', onViewportChange);
  document.addEventListener('focusin', onFocusIn);
}

export function unlockPage(): void {
  pageLocks = Math.max(0, pageLocks - 1);
  if (pageLocks > 0) return;
  document.removeEventListener('click', onLinkClick, { capture: true });
  releaseBody();
  // Fechou porque um link levou a outra tela: a posição guardada é da anterior.
  if (window.location.pathname === lockedPath) window.scrollTo({ top: lockedScrollY, behavior: 'instant' });
  window.visualViewport?.removeEventListener('resize', onViewportChange);
  window.visualViewport?.removeEventListener('scroll', onViewportChange);
  document.removeEventListener('focusin', onFocusIn);
  window.clearTimeout(revealTimer);
  document.documentElement.style.removeProperty('--vv-top');
  document.documentElement.style.removeProperty('--vv-height');
}
