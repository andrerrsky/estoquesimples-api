import { fmtDate } from './format';

/** Texto pronto para mandar com o link do convite. */
export function inviteMessage(workspaceName: string, link: string, expiresAt: string): string {
  return `Oi! Este é o seu convite para entrar no estoque de ${workspaceName} no Estoque Simples. Abra o link e toque em "Aceitar convite":\n${link}\n\nO link é só seu e vale até ${fmtDate(expiresAt)}.`;
}
