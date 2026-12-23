import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Tokens opacos (refresh, convite, reset de senha, verificação de e-mail).
 *
 * Guardamos apenas o SHA-256 do token. O valor em claro existe uma única vez,
 * na resposta HTTP ou no e-mail. SHA-256 sem sal é adequado aqui — ao
 * contrário de senhas, estes são valores aleatórios de 256 bits, então não há
 * espaço de busca a proteger e queremos uma busca indexada barata.
 */

const TOKEN_BYTES = 32;

export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

/**
 * Token de convite com prefixo legível.
 *
 * O prefixo ajuda o suporte a reconhecer o valor num print de tela e permite
 * detectar em varreduras de segredo que um convite vazou em algum lugar.
 */
export function generateInviteToken(): string {
  return `esinv_${randomBytes(TOKEN_BYTES).toString('base64url')}`;
}

/** Sem chave no ambiente (só desenvolvimento), os links valem até reiniciar. */
const processKey = randomBytes(TOKEN_BYTES).toString('hex');

/**
 * Token do link que o dono copia ou manda pelo WhatsApp.
 *
 * O do e-mail existe só no e-mail (aqui fica o hash), então não dá para
 * mostrá-lo de novo, e gerar outro derrubaria o que a pessoa já recebeu. Este
 * é o id do convite assinado: calcula-se quando a tela pede, sem guardar nada
 * no banco. O tamanho o distingue do token do e-mail.
 */
export function shareInviteToken(inviteId: string, secret: string | undefined): string {
  const id = Buffer.from(inviteId.replaceAll('-', ''), 'hex');
  const key = Buffer.from(hkdfSync('sha256', secret || processKey, 'estoquesimples', 'invite-share-link', 32));
  return `esinv_${id.toString('base64url')}${createHmac('sha256', key).update(id).digest('base64url')}`;
}

/** Id do convite, se o token for um link copiado com assinatura válida. */
export function readShareInviteToken(token: string, secret: string | undefined): string | null {
  const match = /^esinv_([A-Za-z0-9_-]{22})[A-Za-z0-9_-]{43}$/.exec(token);
  if (!match?.[1]) return null;
  const inviteId = Buffer.from(match[1], 'base64url')
    .toString('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return safeEquals(token, shareInviteToken(inviteId, secret)) ? inviteId : null;
}

export function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

export function addDays(date: Date, days: number): Date {
  return addSeconds(date, days * 86_400);
}

export function addMinutes(date: Date, minutes: number): Date {
  return addSeconds(date, minutes * 60);
}

export function addHours(date: Date, hours: number): Date {
  return addSeconds(date, hours * 3600);
}
