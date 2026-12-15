/**
 * Regras de resposta ao cliente — fonte única.
 *
 * Valem para tudo o que sai para um cliente: a resposta automática da IA, o
 * rascunho gerado no painel e quem atende à mão (pessoa ou Claude). O texto
 * humano destas regras está em `docs/regras-de-resposta.md`; o painel mostra
 * esta mesma lista ao lado do campo de resposta (`GET /admin/api/support/reply-rules`).
 * Mudou uma regra? Mude aqui e no documento, no mesmo trabalho.
 */
export const REPLY_RULES: readonly string[] = [
  'Escreva como uma pessoa do time. Nunca diga nem dê a entender que a mensagem é automática, gerada por IA, robô ou assistente virtual.',
  'Seja objetivo, claro e não técnico: um cliente leigo precisa entender de primeira. Nada de termos como API, sincronização de fila, token, servidor ou nome de tela interna.',
  'Texto curto. Responda o que foi perguntado em poucas frases; nada de textão, saudação longa, passo a passo extenso ou assinatura.',
  'Use o nome do cliente no máximo uma vez na conversa. Se ele já foi chamado pelo nome numa mensagem anterior, vá direto ao assunto, sem repetir o nome.',
  'Só o primeiro nome, nunca o e-mail.',
  'Antes de enviar, revise: cada afirmação precisa ser verdadeira hoje no produto. Na dúvida, não afirme — confira ou passe para uma pessoa.',
  'Se uma resposta anterior nossa estava errada, corrija de forma simples, sem se alongar no erro.',
  'Resolva do nosso lado sempre que possível; não peça print nem tarefa ao cliente só para confirmar o que já sabemos.',
  'Reembolso só se o cliente pedir. Nunca ofereça desconto nem cupom.',
  'Não prometa prazo, funcionalidade futura nem nada que o produto não faz hoje.',
];

/** Frases que denunciam resposta automática. Se a IA escrever uma, a resposta não sai. */
const AUTOMATION_HINTS = [
  /mensagem\s+autom[aá]tica/i,
  /resposta\s+autom[aá]tica/i,
  /gerad[ao]\s+automaticamente/i,
  /intelig[eê]ncia\s+artificial/i,
  /\bsou\s+(uma?\s+)?(ia|i\.a\.|rob[oô]|bot|assistente\s+virtual|chatbot)\b/i,
  /\bassistente\s+virtual\b/i,
  /\bchat\s?bot\b/i,
];

export function revealsAutomation(text: string): boolean {
  return AUTOMATION_HINTS.some((pattern) => pattern.test(text));
}

const fold = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** O nome já apareceu numa resposta nossa anterior? */
export function nameAlreadyUsed(firstName: string | null, ourMessages: string[]): boolean {
  if (!firstName || firstName.trim().length < 2) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${escape(fold(firstName.trim()))}([^a-z0-9]|$)`);
  return ourMessages.some((body) => pattern.test(fold(body)));
}

/**
 * Tira o nome do começo da resposta quando ele já foi usado antes
 * ("Bom dia, Luciana. No relatório…" → "Bom dia. No relatório…";
 * "Luciana, dá para…" → "Dá para…"). Só mexe no começo: nome no meio da
 * frase pode ser parte do sentido.
 */
export function dropRepeatedName(text: string, firstName: string | null): string {
  if (!firstName || firstName.trim().length < 2) return text;
  const name = escape(firstName.trim());
  const greeting = new RegExp(`^((?:oi|ol[aá]|bom dia|boa tarde|boa noite|tudo bem)[!,]?)\\s*,?\\s*${name}\\s*([!.,])\\s*`, 'i');
  const match = greeting.exec(text);
  if (match) {
    const punct = match[2] === ',' ? '.' : (match[2] ?? '.');
    return `${(match[1] ?? "").replace(/[!,]$/, '')}${punct} ${text.slice(match[0].length)}`.trim();
  }
  const leading = new RegExp(`^${name}\\s*[,!.]\\s*`, 'i');
  if (leading.test(text)) {
    const rest = text.replace(leading, '');
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return text;
}

/** As regras como bloco de prompt. */
export function replyRulesPrompt(): string {
  return REPLY_RULES.map((rule) => `- ${rule}`).join('\n');
}
