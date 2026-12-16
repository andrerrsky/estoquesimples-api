import { APP_VERSION, installId, newId } from './device';
import { attributionConsent, CAMPAIGN_PARAMS } from './ga';

/**
 * Origem da visita, para o próprio cadastro.
 *
 * Diferente do que vai ao Google Analytics (só com aceite), isto fica no
 * nosso sistema: na primeira página da aba guardamos os parâmetros de
 * campanha (UTMs e o identificador do clique no anúncio) e o caminho de
 * entrada, em `sessionStorage` (some ao fechar a aba, não é cookie). No
 * cadastro eles vão junto com a escolha de cookies e a API grava na conta.
 * O painel usa para saber de onde veio cada conta; o Google Ads só fica
 * sabendo da ativação de quem aceitou o aviso atual (ver
 * `apps/api/src/modules/auth/signup-attribution.ts`).
 *
 * Primeiro toque: a primeira campanha da aba vale até o cadastro; uma
 * navegação interna sem parâmetros não apaga.
 */
const FIRST_TOUCH_KEY = 'es_origem';
const CLICK_ID = /^[A-Za-z0-9_\-.]{1,300}$/;
const CLICK_KEYS = new Set(['gclid', 'gbraid', 'wbraid']);

/**
 * Quem enviou a visita, pelo DOMÍNIO do referenciador (nunca o endereço). Os
 * assistentes de IA quase nunca põem UTM no link; sem isto, quem chega do
 * Claude, Gemini, Perplexity ou Copilot some em "sem origem". Só o rótulo da
 * família é guardado.
 */
export const REF_CLASSES = ['chatgpt', 'perplexity', 'claude', 'gemini', 'copilot', 'google', 'bing', 'duckduckgo', 'social', 'outro'] as const;
export type RefClass = (typeof REF_CLASSES)[number];
const AI_CLASSES: readonly RefClass[] = ['chatgpt', 'perplexity', 'claude', 'gemini', 'copilot'];

export function isAiClass(ref: string | null | undefined): boolean {
  return AI_CLASSES.includes(ref as RefClass);
}

/** Família do referenciador, ou `null` para visita direta e navegação dentro do próprio site. */
export function referrerClass(referrer: string, ownHost: string): RefClass | null {
  if (!referrer) return null;
  let host: string;
  try {
    host = new URL(referrer).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
  if (!host || host === ownHost.replace(/^www\./, '').toLowerCase()) return null;
  const is = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (is('chatgpt.com') || is('chat.openai.com') || host === 'com.openai.chatgpt') return 'chatgpt';
  if (is('perplexity.ai')) return 'perplexity';
  if (is('claude.ai')) return 'claude';
  if (host === 'gemini.google.com' || host === 'bard.google.com') return 'gemini';
  if (is('copilot.microsoft.com') || is('copilot.cloud.microsoft')) return 'copilot';
  if (/(^|\.)google\./.test(host)) return 'google';
  if (is('bing.com')) return 'bing';
  if (is('duckduckgo.com')) return 'duckduckgo';
  if (['facebook.com', 'instagram.com', 'l.instagram.com', 'x.com', 'twitter.com', 't.co', 'linkedin.com', 'lnkd.in', 'youtube.com', 'wa.me', 'whatsapp.com', 'tiktok.com', 'pinterest.com', 'reddit.com', 'telegram.org', 't.me'].some(is)) return 'social';
  return 'outro';
}

/** `utm_source=chatgpt.com` (que o ChatGPT acrescenta aos links) também conta como a família. */
function classOfUtmSource(source: string | undefined): RefClass | null {
  if (!source) return null;
  const value = source.toLowerCase();
  return AI_CLASSES.find((name) => value.startsWith(name)) ?? null;
}

export interface FirstTouch {
  params: Record<string, string>;
  landing: string;
  /** Família de quem enviou a visita (referenciador ou `utm_source` conhecido). */
  ref?: RefClass;
}

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Só a lista fechada, valores curtos, sem `@`; identificadores de clique só com caracteres seguros. */
export function firstTouchParams(search: string): Record<string, string> {
  const from = new URLSearchParams(search);
  const out: Record<string, string> = {};
  for (const key of CAMPAIGN_PARAMS) {
    const value = from.get(key)?.trim();
    if (!value || value.length > 150 || value.includes('@')) continue;
    if (CLICK_KEYS.has(key) && !CLICK_ID.test(value)) continue;
    out[key] = value;
  }
  return out;
}

function safeLanding(pathname: string): string {
  return /^\/[A-Za-z0-9_\-./]{0,199}$/.test(pathname) ? pathname : '/';
}

/** Na abertura de cada página: guarda a origem se ainda não houver uma nesta aba. */
export function captureFirstTouch(): void {
  if (typeof window === 'undefined') return;
  const storage = session();
  if (!storage || readFirstTouch()) return;
  const params = firstTouchParams(window.location.search);
  const ref = referrerClass(document.referrer, window.location.hostname) ?? classOfUtmSource(params.utm_source) ?? undefined;
  if (Object.keys(params).length === 0 && !ref) return;
  try {
    storage.setItem(FIRST_TOUCH_KEY, JSON.stringify({ params, landing: safeLanding(window.location.pathname), ref } satisfies FirstTouch));
  } catch {
    // sem armazenamento: o cadastro sai sem origem
  }
}

export function readFirstTouch(): FirstTouch | null {
  const raw = session()?.getItem(FIRST_TOUCH_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirstTouch>;
    if (!parsed.params || typeof parsed.params !== 'object') return null;
    const params = firstTouchParams(new URLSearchParams(parsed.params as Record<string, string>).toString());
    const ref = REF_CLASSES.find((name) => name === parsed.ref);
    if (Object.keys(params).length === 0 && !ref) return null;
    return { params, landing: safeLanding(String(parsed.landing ?? '/')), ref };
  } catch {
    return null;
  }
}

/** O que vai no POST de cadastro (ou nada, se a visita não veio de campanha). */
export function signupAttribution(): Record<string, string> | undefined {
  const touch = readFirstTouch();
  if (!touch) return undefined;
  return { ...touch.params, landing: touch.landing, ...(touch.ref ? { ref: touch.ref } : {}), consent: attributionConsent() };
}

/** `utm_content` da origem: decide a dica por segmento (salão, roupas...). */
export function originContent(): string | null {
  return readFirstTouch()?.params.utm_content ?? null;
}

/**
 * `landing.viewed` no analytics próprio, sem cookie e sem esperar o aceite:
 * é o primeiro degrau do funil (clique no anúncio → página aberta) e conta só
 * as UTMs e se houve clique, nunca o identificador.
 */
export function sendLandingViewed(): void {
  markEntrySent();
  postWebEvent('landing.viewed', campaignProperties());
}

const ENTRY_SENT_KEY = 'es_entrada';

function markEntrySent(): boolean {
  const storage = session();
  if (!storage) return true;
  if (storage.getItem(ENTRY_SENT_KEY)) return false;
  try {
    storage.setItem(ENTRY_SENT_KEY, '1');
  } catch {
    // sem armazenamento: pode repetir, é só contagem
  }
  return true;
}

/** UTMs, se houve clique em anúncio e a família de quem enviou a visita; nunca o identificador do clique. */
function campaignProperties(): Record<string, string | boolean> {
  const params = firstTouchParams(window.location.search);
  const properties: Record<string, string | boolean> = {};
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const) {
    if (params[key]) properties[key] = params[key];
  }
  properties.has_click_id = Boolean(params.gclid || params.gbraid || params.wbraid);
  const ref = referrerClass(document.referrer, window.location.hostname) ?? classOfUtmSource(params.utm_source);
  if (ref) properties.ref = ref;
  return properties;
}

const PRIVATE_PATH = /^\/(app|convite|redefinir-senha|confirmar-email)(\/|$)/;

/**
 * `entry.viewed`: a primeira página pública aberta na aba, qualquer que seja
 * (blog, ajuda, planilha, plataformas...). A home já manda `landing.viewed`
 * e marca a entrada; as demais não tinham primeiro degrau no funil.
 */
export function sendEntryViewed(): void {
  if (typeof window === 'undefined' || PRIVATE_PATH.test(window.location.pathname)) return;
  if (!markEntrySent()) return;
  postWebEvent('entry.viewed', { ...campaignProperties(), page: safeLanding(window.location.pathname) });
}

function postWebEvent(name: string, properties: Record<string, string | boolean>): void {
  if (typeof window === 'undefined') return;
  const versionCode = Number(APP_VERSION.split('.').map((part) => part.padStart(2, '0')).join('')) || 0;
  const body = JSON.stringify({
    device: { installId: installId(), platform: 'web', appVersionCode: versionCode },
    events: [{ id: newId(), name, occurredAt: Date.now(), properties }],
  });
  void fetch('/v1/analytics/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => undefined);
}

/**
 * Link da Play com a origem REAL da visita. Os links do site saem do servidor
 * com `utm_source=site&utm_medium=<página>`; ao clicar, se a visita veio de um
 * anúncio, UTM ou assistente/buscador, o `referrer` passa a levar essa origem
 * (a página fica em `utm_content`). Visita sem origem conhecida segue igual.
 */
export function playReferrerFor(page: string, touch: FirstTouch | null): string | null {
  const source = touch?.params.utm_source ?? touch?.ref;
  if (!touch || !source) return null;
  const fallbackMedium = isAiClass(touch.ref) ? 'ia' : touch.ref === 'google' || touch.ref === 'bing' || touch.ref === 'duckduckgo' ? 'organic' : 'referencia';
  const out = new URLSearchParams();
  out.set('utm_source', source.slice(0, 100));
  out.set('utm_medium', (touch.params.utm_medium ?? fallbackMedium).slice(0, 100));
  if (touch.params.utm_campaign) out.set('utm_campaign', touch.params.utm_campaign.slice(0, 100));
  out.set('utm_content', (touch.params.utm_content ?? page).slice(0, 100));
  if (touch.params.utm_term) out.set('utm_term', touch.params.utm_term.slice(0, 100));
  return out.toString();
}

/** Mede o clique na Play em qualquer página pública e leva a origem real no `referrer`. */
export function installPlayClickTracking(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const onClick = (event: MouseEvent) => {
    const link = (event.target as Element | null)?.closest?.('a[href^="https://play.google.com/"]');
    if (!(link instanceof HTMLAnchorElement)) return;
    let url: URL;
    try {
      url = new URL(link.href);
    } catch {
      return;
    }
    const page = link.dataset.playPage ?? new URLSearchParams(url.searchParams.get('referrer') ?? '').get('utm_medium') ?? 'site';
    link.dataset.playPage = page;
    const touch = readFirstTouch();
    const referrer = playReferrerFor(page, touch);
    if (referrer) {
      url.searchParams.set('referrer', referrer);
      link.href = url.toString();
    }
    const properties: Record<string, string | boolean> = { page };
    if (touch?.ref) properties.ref = touch.ref;
    if (touch?.params.utm_source) properties.utm_source = touch.params.utm_source;
    postWebEvent('play.clicked', properties);
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
  return () => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('auxclick', onClick, true);
  };
}

/**
 * Segmento escolhido na tela de boas-vindas (quando a visita não veio de
 * anúncio por segmento). Fica só neste navegador: personaliza a dica do
 * estoque vazio e vai como propriedade de `onboarding.name_set`.
 */
const SEGMENT_KEY = 'es_segmento';
export const SEGMENTS = ['salao', 'roupas', 'mercearia', 'cosmeticos', 'outro'] as const;

export function setChosenSegment(segment: string | null): void {
  try {
    if (segment) localStorage.setItem(SEGMENT_KEY, segment);
    else localStorage.removeItem(SEGMENT_KEY);
  } catch {
    // sem armazenamento: segue sem a dica do segmento
  }
}

/** Segmento para personalizar textos: o do anúncio de origem ou o escolhido nas boas-vindas. */
export function segmentContent(): string | null {
  const fromAd = originContent();
  if (fromAd) return fromAd;
  try {
    const chosen = localStorage.getItem(SEGMENT_KEY);
    return chosen && (SEGMENTS as readonly string[]).includes(chosen) ? chosen : null;
  } catch {
    return null;
  }
}

/** Marcas deste navegador para a hora certa de pedir a confirmação do e-mail. */
const FIRST_PRODUCT_KEY = 'es_primeiro_produto';
export function markFirstProduct(): void {
  try {
    localStorage.setItem(FIRST_PRODUCT_KEY, '1');
  } catch {
    // sem armazenamento
  }
}

/**
 * O aviso "confirme seu e-mail" não aparece no primeiro contato: só depois do
 * primeiro produto ou a partir de 24 h de conta (a confirmação não é
 * necessária para usar; o passo que importa no começo é cadastrar produtos).
 */
export function emailReminderDue(createdAt: string, now = Date.now()): boolean {
  try {
    if (localStorage.getItem(FIRST_PRODUCT_KEY) === '1') return true;
  } catch {
    // sem armazenamento: vale só a idade da conta
  }
  const created = Date.parse(createdAt);
  return Number.isFinite(created) ? now - created >= 24 * 3_600_000 : true;
}

/**
 * Clique num e-mail do ciclo de vida: o link traz `le=<id do envio>`. Avisa a
 * API (marca o clique daquele envio) uma vez por aba. Não depende de cookies
 * nem do provedor de e-mail.
 */
export function reportLifecycleClick(search = typeof window === 'undefined' ? '' : window.location.search): void {
  const id = new URLSearchParams(search).get('le');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const key = `es_le_${id}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    // sem armazenamento: pode avisar de novo, a API ignora repetição
  }
  void fetch('/v1/email/clicked', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => undefined);
}
