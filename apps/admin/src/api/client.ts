/**
 * Cliente HTTP do painel.
 *
 * A sessão vive num cookie httpOnly; o navegador o envia sozinho. O que o
 * código precisa garantir é o cabeçalho anti-CSRF em toda mutação e a
 * tradução do envelope de erro da API para uma exceção com código estável.
 */
import { gaEvent, normalizePath } from '../lib/ga';

export const API_BASE = '/admin/api';
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'estoquesimples-admin';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Array<{ field?: string; message: string }>;
  readonly extra: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown> | null, fallback: string) {
    const error = (body?.['error'] ?? {}) as Record<string, unknown>;
    super(typeof error['message'] === 'string' ? (error['message'] as string) : fallback);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof error['code'] === 'string' ? (error['code'] as string) : 'UNKNOWN';
    this.details = Array.isArray(error['details']) ? (error['details'] as ApiError['details']) : [];
    this.extra = error;
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** O AuthProvider se inscreve aqui para saber que a sessão acabou (401). */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

/** Muda a cada entrada: um 401 de antes dela, que chega atrasado, não vale para a sessão nova. */
let sessionEpoch = 0;
/** A sessão acabou e a pessoa ainda não entrou de novo (ver `SessionExpired`). */
let sessionOver = false;

export function markSessionOver(): void {
  sessionOver = true;
}

export function markSessionResumed(): void {
  sessionOver = false;
  sessionEpoch += 1;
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

/**
 * Tempo limite: sem ele, uma conexão que morre no meio deixa a tela em
 * "carregando" para sempre. Escrita espera mais (IA, envio de arquivo) e
 * nunca é repetida sozinha: a primeira tentativa pode ter dado certo.
 */
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 60_000;

function networkError(method: string, timedOut: boolean): ApiError {
  if (method === 'GET') {
    return new ApiError(0, null, timedOut ? 'O servidor demorou demais para responder. Tente de novo.' : 'Sem conexão com o servidor. Verifique a rede e tente de novo.');
  }
  return new ApiError(
    0,
    null,
    timedOut
      ? 'O servidor demorou demais para responder. A ação pode ter sido concluída: confira antes de repetir.'
      : 'A conexão com o servidor falhou. Verifique a rede e confira se a ação foi concluída antes de repetir.',
  );
}

async function request<T>(method: string, path: string, options: { params?: QueryParams; body?: unknown; file?: Blob } = {}): Promise<T> {
  // As telas continuam montadas esperando a pessoa entrar: as atualizações
  // automáticas não precisam ir ao servidor só para receber outro 401.
  if (sessionOver && method === 'GET' && path !== '/auth/me') {
    throw new ApiError(401, null, 'Sua sessão terminou. Entre de novo para continuar.');
  }
  const epoch = sessionEpoch;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (method !== 'GET') headers[CSRF_HEADER] = CSRF_VALUE;
  if (options.file) headers['content-type'] = options.file.type;
  else if (options.body !== undefined) headers['content-type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${API_BASE}${path}${buildQuery(options.params)}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.file ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: controller.signal,
    });
    // Dentro do try: a rede também cai no meio do corpo da resposta.
    text = await response.text();
  } catch {
    throw networkError(method, controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }

  let body: Record<string, unknown> | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const error = new ApiError(response.status, body, `O servidor respondeu com erro ${response.status}. Tente de novo.`);
    // Senha ou código errado (login, desativar o segundo fator) também é 401,
    // mas a sessão continua valendo: só derruba quando ela é que acabou.
    if (response.status === 401 && epoch === sessionEpoch && error.code !== 'AUTH_INVALID_CREDENTIALS' && !path.startsWith('/auth/login')) {
      for (const listener of unauthorizedListeners) listener();
    }
    throw error;
  }
  // Ação feita pelo painel (responder suporte, suspender conta, reembolsar…):
  // vai para o GA só o método e o caminho sem ids, nunca o conteúdo.
  if (method !== 'GET' && !path.startsWith('/auth/')) {
    gaEvent('admin_action', { action: `${method} ${normalizePath(path)}` });
  }
  return body as T;
}

export const api = {
  get: <T>(path: string, params?: QueryParams) => request<T>('GET', path, { params }),
  post: <T>(path: string, body?: unknown, params?: QueryParams) => request<T>('POST', path, { body, params }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Envia o arquivo como corpo da requisição, com as mesmas regras das demais escritas. */
  upload: <T>(path: string, file: Blob) => request<T>('PUT', path, { file }),
};

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SeriesPoint {
  t: string;
  v: number;
}
