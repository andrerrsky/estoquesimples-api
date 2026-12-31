import { signupAttribution } from '../lib/attribution';
import { deviceInfo } from '../lib/device';
import type { WebAuth } from './types';
import { reportApiFailure, setErrorReporterAuth } from '../lib/error-reporter';

/**
 * Cliente HTTP da aplicação web.
 *
 * A API é a mesma do app Android, na mesma origem (`/v1`). O que muda é a
 * guarda da sessão: o refresh token mora num cookie `httpOnly` que o
 * JavaScript não enxerga, e o access token (15 min) fica só em memória —
 * nada de credencial em `localStorage`. Ao recarregar a página, a sessão é
 * retomada chamando `/v1/auth/web/refresh`.
 */

const CSRF = { 'x-requested-with': 'estoquesimples-web' };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Array<{ field?: string; message: string }>;
  /** Campos extras do erro (limite do plano, versão do servidor num conflito…). */
  readonly extra: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown> | null, fallback: string) {
    const error = (body?.['error'] ?? {}) as Record<string, unknown>;
    super(typeof error['message'] === 'string' ? (error['message'] as string) : fallback);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof error['code'] === 'string' ? (error['code'] as string) : status === 0 ? 'NETWORK' : 'UNKNOWN';
    this.details = Array.isArray(error['details']) ? (error['details'] as ApiError['details']) : [];
    this.extra = error;
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }

  /** Código que liga este erro ao registro do servidor (Admin › Erros). */
  get correlationId(): string | null {
    return typeof this.extra['correlationId'] === 'string' ? (this.extra['correlationId'] as string) : null;
  }

  /** O plano não permite a ação (equipe, teto de produtos, análise). */
  get isPlanBlocked(): boolean {
    return this.code === 'SUBSCRIPTION_REQUIRED' || this.code === 'PLAN_LIMIT_REACHED';
  }

  fieldError(field: string): string | undefined {
    return this.details.find((detail) => detail.field === field)?.message;
  }
}

function waitText(seconds: unknown): string {
  if (typeof seconds !== 'number' || !(seconds > 0)) return 'Aguarde um instante e tente de novo.';
  if (seconds < 90) return `Tente de novo em ${Math.ceil(seconds)} segundos.`;
  return `Tente de novo em ${Math.ceil(seconds / 60)} minutos.`;
}

/** Mensagem pronta para a tela, qualquer que seja o erro. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'TIMEOUT') return 'O servidor demorou para responder. Confira a internet e tente de novo.';
    if (error.isNetwork) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
    if (error.status === 429) return `Muitas tentativas em pouco tempo. ${waitText(error.extra['retryAfterSeconds'])}`;
    if (error.status === 413) return 'O arquivo ou o texto é grande demais para enviar.';
    if (error.status >= 500 && error.code === 'UNKNOWN') return 'O servidor está indisponível no momento. Tente de novo em instantes.';
    // Erro do servidor: o código curto liga o que a pessoa viu ao registro em Admin › Erros.
    if (error.status >= 500 && error.correlationId) return `${error.message} (código ${error.correlationId.slice(0, 8)})`;
    // Resposta sem corpo nosso (proxy, rede de hotel): "Erro 404" não ajuda ninguém.
    if (error.code === 'UNKNOWN') return 'Não foi possível concluir. Tente de novo.';
    // Validação sem lugar próprio na tela: diz qual é o problema em vez de "dados inválidos".
    if (error.code === 'VALIDATION_FAILED' && error.details.length > 0) return [...new Set(error.details.map((detail) => detail.message))].join(' ');
    return error.message;
  }
  if (typeof error === 'string') return error;
  return error instanceof Error ? error.message : 'Algo deu errado. Tente de novo.';
}

export type QueryParams = Record<string, string | number | boolean | Date | null | undefined>;

function buildQuery(params?: QueryParams): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, value instanceof Date ? value.toISOString() : String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

// ---------------------------------------------------------------------------
// Sessão
// ---------------------------------------------------------------------------

let accessToken: string | null = null;
setErrorReporterAuth(() => accessToken);
let accessExpiresAt = 0;
let refreshing: Promise<WebAuth | null> | null = null;

type SessionListener = (auth: WebAuth | null) => void;
const listeners = new Set<SessionListener>();

/** O AuthProvider se inscreve para saber quando a sessão nasce, renova ou cai. */
export function onSessionChange(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * O cookie do refresh é `httpOnly`, invisível ao JavaScript. Este marcador
 * no `localStorage` lembra se há sessão neste navegador: '1' depois de um
 * login, '0' depois de um logout ou de uma renovação recusada. Com '0', a
 * abertura da página não pede renovação à API (seria um 401 por visita na
 * página mais vista do site). Sem marcador (navegador que nunca passou por
 * aqui, ou sessão anterior a esta versão) a renovação é tentada uma vez.
 */
const SESSION_HINT = 'es_web_sessao';

function rememberSession(active: boolean): void {
  try {
    localStorage.setItem(SESSION_HINT, active ? '1' : '0');
  } catch {
    // Armazenamento bloqueado: só perde a economia da requisição.
  }
}

function mayHaveSession(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT) !== '0';
  } catch {
    return false;
  }
}

const PENDING_LOGOUT = 'es_web_sair';

function rememberPendingLogout(pending: boolean): void {
  try {
    if (pending) localStorage.setItem(PENDING_LOGOUT, '1');
    else localStorage.removeItem(PENDING_LOGOUT);
  } catch {
    // sem armazenamento: a sessão no servidor vence sozinha
  }
}

function hasPendingLogout(): boolean {
  try {
    return localStorage.getItem(PENDING_LOGOUT) === '1';
  } catch {
    return true;
  }
}

function setSession(auth: WebAuth | null, notify = true): void {
  accessToken = auth?.accessToken ?? null;
  accessExpiresAt = auth ? Date.now() + auth.expiresIn * 1000 : 0;
  rememberSession(auth !== null);
  // Entrou de novo: a saída antiga não pode derrubar esta sessão.
  if (auth) rememberPendingLogout(false);
  if (notify) for (const listener of listeners) listener(auth);
}

/**
 * Sem limite, uma conexão que aceita e não responde deixa a tela carregando
 * para sempre. Gravações esperam mais que leituras: desistir cedo de algo que
 * ia dar certo confunde mais do que esperar.
 */
const READ_TIMEOUT = 30_000;
const WRITE_TIMEOUT = 90_000;
const FILE_TIMEOUT = 120_000;

function connectionError(caught: unknown): ApiError {
  if (caught instanceof DOMException && caught.name === 'TimeoutError') return new ApiError(0, { error: { code: 'TIMEOUT', message: 'O servidor demorou para responder.' } }, '');
  return new ApiError(0, null, 'Sem conexão com o servidor.');
}

/** `AbortSignal.timeout` não existe em navegadores antigos (Safari 15): lá, segue sem limite. */
const limit = (ms: number): { signal?: AbortSignal } => ('timeout' in AbortSignal ? { signal: AbortSignal.timeout(ms) } : {});

async function rawFetch(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  try {
    return await fetch(path, {
      ...limit(method === 'GET' ? READ_TIMEOUT : WRITE_TIMEOUT),
      method,
      credentials: 'same-origin',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (caught) {
    throw connectionError(caught);
  }
}

async function parse<T>(response: Response): Promise<T> {
  // A conexão pode cair no meio da resposta: também é falha de rede, não um erro técnico.
  const text = await response.text().catch((caught: unknown) => {
    throw connectionError(caught);
  });
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!response.ok) {
    const error = new ApiError(response.status, json as Record<string, unknown> | null, `Erro ${response.status}`);
    if (response.status >= 500) {
      let path = response.url;
      try {
        path = new URL(response.url).pathname;
      } catch {
        // URL relativa
      }
      reportApiFailure({ path, status: response.status, code: error.code, message: error.message, correlationId: error.correlationId });
    }
    throw error;
  }
  return json as T;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const ACCOUNT_SUSPENDED = 'AUTH_ACCOUNT_SUSPENDED';

/**
 * Conta bloqueada pelo suporte com a pessoa logada: a sessão cai como qualquer
 * outra, e este marcador faz a tela de entrada explicar o motivo em vez de só
 * pedir login de novo. Vale só para esta aba e é lido uma vez.
 */
const BLOCKED_HINT = 'es_conta_bloqueada';

function markAccountBlocked(): void {
  try {
    sessionStorage.setItem(BLOCKED_HINT, '1');
  } catch {
    // sem sessionStorage: a tela de entrada aparece sem o aviso
  }
}

/** Se a última sessão desta aba caiu porque a conta foi bloqueada. */
export function wasAccountBlocked(): boolean {
  try {
    return sessionStorage.getItem(BLOCKED_HINT) === '1';
  } catch {
    return false;
  }
}

/** O aviso já foi mostrado (ou a pessoa entrou de novo): some na próxima visita. */
export function clearAccountBlocked(): void {
  try {
    sessionStorage.removeItem(BLOCKED_HINT);
  } catch {
    // nada a limpar
  }
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: string } };
    return body.error?.code ?? null;
  } catch {
    return null;
  }
}

/**
 * Renova a sessão a partir do cookie.
 *
 * Uma renovação por vez nesta aba (promessa compartilhada) e, entre abas,
 * uma por vez no navegador (Web Locks): o refresh token é de uso único e
 * duas abas apresentando o mesmo perderiam a sessão. Se ainda assim houver
 * corrida, a API responde 409 e a tentativa é refeita com o cookie novo.
 *
 * @returns a sessão renovada, ou `null` se não há sessão (cookie ausente,
 *   expirado ou revogado).
 */
export function refreshSession(): Promise<WebAuth | null> {
  if (refreshing) return refreshing;
  if (!accessToken && !mayHaveSession()) return Promise.resolve(null);

  const attempt = async (): Promise<WebAuth | null> => {
    for (let tries = 0; tries < 4; tries += 1) {
      const response = await rawFetch('POST', '/v1/auth/web/refresh', undefined, CSRF);
      if (response.status === 409) {
        await sleep(350 * (tries + 1));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        if ((await errorCode(response)) === ACCOUNT_SUSPENDED) markAccountBlocked();
        setSession(null);
        return null;
      }
      const auth = await parse<WebAuth>(response);
      setSession(auth);
      return auth;
    }
    throw new ApiError(409, null, 'Não foi possível renovar a sessão. Tente de novo.');
  };

  const locked = 'locks' in navigator ? navigator.locks.request('es-web-refresh', attempt) : attempt();
  refreshing = (locked as Promise<WebAuth | null>).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function ensureToken(): Promise<string> {
  // Renova um pouco antes de vencer, para a requisição não ir com token no limite.
  if (accessToken && Date.now() < accessExpiresAt - 30_000) return accessToken;
  const auth = await refreshSession();
  if (!auth) throw new ApiError(401, { error: { code: 'AUTH_REQUIRED', message: 'Sua sessão terminou. Entre novamente.' } }, 'Sessão encerrada.');
  return auth.accessToken;
}

interface RequestOptions {
  body?: unknown;
  query?: QueryParams;
  /** `false` para rotas públicas (login, convite, legal). */
  auth?: boolean;
  /** Mantém o Bearer se houver sessão, mas não exige (suporte, analytics). */
  optionalAuth?: boolean;
  headers?: Record<string, string>;
}

/**
 * 401 de senha conferida (trocar senha, excluir conta) não é sessão vencida:
 * renovar e repetir só mandaria a senha errada de novo.
 */
async function isWrongPassword(response: Response): Promise<boolean> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: string } };
    return body.error?.code === 'AUTH_INVALID_CREDENTIALS';
  } catch {
    return false;
  }
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${path}${buildQuery(options.query)}`;
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  if (options.auth !== false) {
    if (options.optionalAuth) {
      if (accessToken) headers['authorization'] = `Bearer ${await ensureToken().catch(() => '')}`.trim();
      if (headers['authorization'] === 'Bearer') delete headers['authorization'];
    } else {
      headers['authorization'] = `Bearer ${await ensureToken()}`;
    }
  }

  let response = await rawFetch(method, url, options.body, headers);

  // Token recusado no meio do caminho (expirou, papel mudou): renova uma vez
  // e repete. Se a renovação falhar, a sessão caiu de verdade.
  if (response.status === 401 && options.auth !== false && !options.optionalAuth && !(await isWrongPassword(response))) {
    accessToken = null;
    const auth = await refreshSession();
    if (auth) {
      headers['authorization'] = `Bearer ${auth.accessToken}`;
      response = await rawFetch(method, url, options.body, headers);
    }
  }
  return parse<T>(response);
}

export const api = {
  get: <T>(path: string, query?: QueryParams, options: Omit<RequestOptions, 'query' | 'body'> = {}) => request<T>('GET', path, { ...options, ...(query ? { query } : {}) }),
  post: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'body'> = {}) => request<T>('POST', path, { ...options, body: body ?? {} }),
  put: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'body'> = {}) => request<T>('PUT', path, { ...options, body: body ?? {} }),
  patch: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'body'> = {}) => request<T>('PATCH', path, { ...options, body: body ?? {} }),
  delete: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'body'> = {}) => request<T>('DELETE', path, { ...options, ...(body === undefined ? {} : { body }) }),
};

/** Baixa um conteúdo autenticado como `Blob` (imagens). Erros viram `ApiError`. */
export async function fetchBlob(path: string): Promise<Blob> {
  const send = async (token: string) => {
    try {
      return await fetch(path, { ...limit(FILE_TIMEOUT), headers: { authorization: `Bearer ${token}` }, credentials: 'same-origin' });
    } catch (caught) {
      throw connectionError(caught);
    }
  };
  let response = await send(await ensureToken());
  if (response.status === 401) {
    accessToken = null;
    const auth = await refreshSession();
    if (auth) response = await send(auth.accessToken);
  }
  if (!response.ok) await parse(response);
  return response.blob();
}

/**
 * Envia um arquivo como corpo bruto, com progresso. Usa XMLHttpRequest porque
 * `fetch` ainda não informa o andamento do envio. Uma sessão vencida é
 * renovada e o envio repetido uma vez.
 */
export function uploadBinary<T>(path: string, body: Blob, onProgress?: (ratio: number) => void): Promise<T> {
  const attempt = (token: string) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('PUT', path);
      request.setRequestHeader('authorization', `Bearer ${token}`);
      request.setRequestHeader('content-type', body.type);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(event.loaded / event.total);
      };
      request.onload = () => resolve({ status: request.status, text: request.responseText });
      request.onerror = () => reject(new ApiError(0, null, 'Sem conexão com o servidor.'));
      request.ontimeout = () => reject(new ApiError(0, null, 'O envio demorou demais.'));
      request.timeout = 60_000;
      request.send(body);
    });

  return (async () => {
    let result = await attempt(await ensureToken());
    if (result.status === 401) {
      accessToken = null;
      const auth = await refreshSession();
      if (auth) result = await attempt(auth.accessToken);
    }
    let json: unknown = null;
    try {
      json = result.text ? JSON.parse(result.text) : null;
    } catch {
      json = null;
    }
    if (result.status < 200 || result.status >= 300) {
      const error = new ApiError(result.status, json as Record<string, unknown> | null, `Erro ${result.status}`);
      if (result.status >= 500) reportApiFailure({ method: 'PUT', path, status: result.status, code: error.code, message: error.message, correlationId: error.correlationId });
      throw error;
    }
    return json as T;
  })();
}

/** Baixa um arquivo autenticado (CSV, JSON) e entrega ao navegador. */
export async function download(path: string, filename: string, query?: QueryParams): Promise<void> {
  const token = await ensureToken();
  let response: Response;
  try {
    response = await fetch(`${path}${buildQuery(query)}`, { ...limit(FILE_TIMEOUT), headers: { authorization: `Bearer ${token}` }, credentials: 'same-origin' });
  } catch (caught) {
    throw connectionError(caught);
  }
  if (!response.ok) await parse(response);
  const blob = await response.blob().catch((caught: unknown) => {
    throw connectionError(caught);
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
// Entrada e saída da sessão
// ---------------------------------------------------------------------------

let webConfig: Promise<{ googleClientId: string | null }> | null = null;

export const sessionApi = {
  async login(email: string, password: string): Promise<WebAuth> {
    const auth = await parse<WebAuth>(await rawFetch('POST', '/v1/auth/web/login', { email, password, device: deviceInfo() }, CSRF));
    setSession(auth);
    return auth;
  },
  async register(name: string, email: string, password: string): Promise<WebAuth> {
    // Origem da visita (campanha) e escolha de cookies: ver lib/attribution.ts.
    const attribution = signupAttribution();
    const auth = await parse<WebAuth>(
      await rawFetch('POST', '/v1/auth/web/register', { name, email, password, device: deviceInfo(), ...(attribution ? { attribution } : {}) }, CSRF),
    );
    setSession(auth);
    return auth;
  },
  /**
   * "Continuar com o Google": troca o ID token do Google por uma sessão. A
   * sessão só é aplicada depois de `beforeApply(isNew)` (a tela marca as
   * boas-vindas antes de a navegação reagir à entrada).
   */
  async google(credential: string): Promise<WebAuth & { isNew: boolean }> {
    const attribution = signupAttribution();
    const auth = await parse<WebAuth & { isNew: boolean }>(
      await rawFetch('POST', '/v1/auth/web/google', { credential, device: deviceInfo(), ...(attribution ? { attribution } : {}) }, CSRF),
    );
    setSession(auth);
    return auth;
  },
  /** Opções públicas da tela de entrada (Client ID do Google, se ligado). Em cache por página. */
  config(): Promise<{ googleClientId: string | null }> {
    webConfig ??= rawFetch('GET', '/v1/auth/web/config')
      .then((response) => parse<{ googleClientId: string | null }>(response))
      .catch(() => ({ googleClientId: null }));
    return webConfig;
  },
  /** Código de uso único vindo do app ("Abrir na web"): vira uma sessão web própria. */
  async handoff(code: string): Promise<WebAuth> {
    const auth = await parse<WebAuth>(await rawFetch('POST', '/v1/auth/web/handoff', { code, device: deviceInfo() }, CSRF));
    setSession(auth);
    return auth;
  },
  /** Aceita um convite; quando a conta nasce agora, a sessão vem junto. */
  async acceptInvite(token: string, account?: { name: string; password: string }): Promise<{ workspaceId: string; roleKey: string; auth: WebAuth | null }> {
    const headers: Record<string, string> = { ...CSRF };
    if (accessToken) headers['authorization'] = `Bearer ${await ensureToken()}`;
    const result = await parse<{ workspaceId: string; roleKey: string; auth: WebAuth | null }>(
      await rawFetch('POST', `/v1/auth/web/invites/${encodeURIComponent(token)}/accept`, account ? { ...account, device: deviceInfo() } : {}, headers),
    );
    if (result.auth) setSession(result.auth);
    return result;
  },
  /**
   * Sair vale na hora neste navegador, com ou sem rede. Sem rede, o encerramento
   * no servidor fica pendente e é refeito na próxima abertura (`finishLogout`).
   */
  async logout(): Promise<void> {
    setSession(null, false);
    rememberPendingLogout(true);
    await sessionApi.finishLogout();
  },
  /** Devolve `false` enquanto a saída não chegou ao servidor. */
  async finishLogout(): Promise<boolean> {
    if (!hasPendingLogout()) return true;
    const response = await rawFetch('POST', '/v1/auth/web/logout', {}, CSRF).catch(() => null);
    const done = response !== null && response.status < 500;
    if (done) rememberPendingLogout(false);
    return done;
  },
  /** Permissões mudaram no servidor (convite aceito, papel alterado): pega um token novo. */
  async renew(): Promise<void> {
    accessToken = null;
    await refreshSession();
  },
  hasToken(): boolean {
    return accessToken !== null;
  },
};
