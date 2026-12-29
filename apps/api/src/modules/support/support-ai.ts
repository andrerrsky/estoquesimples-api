import { asc, eq } from 'drizzle-orm';

import { planFeatures, plans } from '../../platform/db/schema/index.js';
import type { Database } from '../../platform/db/client.js';
import type { AppServices } from '../../platform/http/context.js';
import { relatedHelpArticles } from '../blog/help-content.js';
import { PRODUCT_FACT_LINES, PRODUCT_LIMIT_LINES } from '../blog/product-facts.js';
import { Feature } from '../billing/plan-limits.js';
import { OpenAiClient } from '../reviews/openai-client.js';
import { dropRepeatedName, nameAlreadyUsed, replyRulesPrompt, revealsAutomation } from './reply-rules.js';

/**
 * A IA que responde sozinha no atendimento.
 *
 * O prompt é montado em duas partes, e nenhuma delas tem número escrito à
 * mão:
 *
 * - **O que o produto faz**: `PRODUCT_FACT_LINES` (`modules/blog/product-facts.ts`),
 *   a mesma fonte única que a IA do blog e o `llms.txt` usam.
 * - **Planos, limites e preços**: lidos de `plans` e `plan_features` a cada
 *   resposta — as mesmas linhas que o dono edita em **Painel › Planos**, que
 *   é a fonte da verdade (ver seção 2 do CLAUDE.md). Mudar o preço no painel
 *   muda o que a IA diz, sem deploy.
 *
 * O tom e as regras de atendimento são os da seção 4 do CLAUDE.md, iguais
 * para a IA e para quem atende: resposta curta, resolver do nosso lado,
 * reembolso só se o cliente pedir, nada de cupom, só o primeiro nome.
 */

/** Teto da resposta automática: mais curta que a de uma pessoa, de propósito. */
export const AI_REPLY_MAX_LENGTH = 700;

/** Quantas respostas a IA pode dar na mesma solicitação antes de chamar uma pessoa. */
export const AI_MAX_REPLIES_PER_TICKET = 3;

/**
 * O que a IA devolve. `human` é o valor combinado do escalonamento: nada é
 * enviado ao cliente, a solicitação é marcada como "precisa de humano" e o
 * dono recebe o aviso por e-mail.
 */
export type SupportAiOutcome = { action: 'reply'; text: string } | { action: 'human'; reason: string };

export interface SupportAiInput {
  subject: string;
  category: string;
  /** Só o primeiro nome: é o que a regra de atendimento permite usar. */
  firstName: string | null;
  signedIn: boolean;
  planLabel: string | null;
  device: string | null;
  diagnostics: string | null;
  transcript: Array<{ author: 'user' | 'support' | 'system'; body: string }>;
}

const REAIS_FORMAT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * "R$ 24,99". O `Intl` separa o símbolo com espaço não separável (U+00A0);
 * aqui ele vira espaço comum, para o texto do prompt ser igual ao que se
 * escreve e se procura em qualquer lugar.
 */
function reais(cents: number): string {
  return REAIS_FORMAT.format(cents / 100).replace(/\u00a0/g, ' ');
}

/** Nome legível das chaves de `plan_features` que o cliente pergunta. */
const FEATURE_LABEL: Record<string, string> = {
  [Feature.SYNC]: 'sincronização na nuvem',
  [Feature.PRODUCTS]: 'produtos sincronizados na nuvem',
  [Feature.MEMBERS]: 'pessoas na empresa',
  [Feature.DEVICES]: 'aparelhos sincronizados',
  [Feature.ANALYSIS]: 'análise avançada',
  [Feature.IMAGES_MB]: 'armazenamento de fotos (MB)',
  'marca.personalizada': 'identidade visual da empresa',
  [Feature.CUSTOMERS]: 'clientes cadastrados',
  [Feature.LOANS]: 'empréstimo e devolução',
  [Feature.SIGNATURES]: 'assinatura de quem retira',
  [Feature.VEHICLES]: 'caminhões com limite de peso',
};

/**
 * Recursos cujo `limit_value` é um número que o cliente pergunta ("quantos
 * produtos?"). Os outros são liga/desliga: para eles, `limit_value` nulo não
 * quer dizer "sem limite", e dizer isso faria a IA responder "análise
 * avançada: sem limite" no lugar de "sim".
 */
const NUMERIC_FEATURES = new Set<string>([Feature.PRODUCTS, Feature.MEMBERS, Feature.DEVICES, Feature.IMAGES_MB, Feature.CUSTOMERS]);

/** Como um recurso do plano é descrito para a IA. */
function describeFeature(featureKey: string, enabled: boolean, limitValue: number | null): string {
  const label = FEATURE_LABEL[featureKey] ?? featureKey;
  if (!NUMERIC_FEATURES.has(featureKey)) return `${label}: ${enabled ? 'sim' : 'não'}`;
  // No gratuito, `equipe.membros` vem desligado com limite 1 (só o
  // proprietário): o número é a resposta, não o "não".
  if (limitValue !== null) return `${label}: ${limitValue}`;
  return `${label}: ${enabled ? 'sem limite' : 'não'}`;
}

/**
 * Planos, limites e preços como estão agora no banco. Texto curto, em
 * português, para entrar no prompt — e sempre com o aviso de que `null` é
 * "sem limite", como a coluna `limit_value` define.
 */
export async function planFactsFor(db: Database): Promise<string> {
  const [planRows, featureRows] = await Promise.all([
    db.select().from(plans).where(eq(plans.isActive, true)).orderBy(asc(plans.createdAt)),
    db.select().from(planFeatures),
  ]);
  if (planRows.length === 0) return '(os planos não foram lidos do banco; não cite limites nem preços)';

  return planRows
    .map((plan) => {
      const features = featureRows
        .filter((row) => row.planKey === plan.key)
        .map((row) => describeFeature(row.featureKey, row.enabled, row.limitValue));
      const prices = [
        plan.webPriceMonthlyCents ? `mensal ${reais(plan.webPriceMonthlyCents)}` : null,
        plan.webPriceSemiannualCents ? `semestral ${reais(plan.webPriceSemiannualCents)} (total)` : null,
        plan.webPriceYearlyCents ? `anual ${reais(plan.webPriceYearlyCents)} (total)` : null,
      ].filter((line) => line !== null);
      const offer =
        plan.googleOfferPriceCents && plan.googleOfferCycles
          ? `Oferta de entrada no app Android: ${reais(plan.googleOfferPriceCents)} por mês nos ${plan.googleOfferCycles} primeiros meses.`
          : null;
      return [
        `Plano "${plan.name}" (chave ${plan.key})${plan.description ? `: ${plan.description}` : ''}`,
        features.length > 0 ? `  Limites: ${features.join('; ')}.` : null,
        prices.length > 0 ? `  Preço na web (Pix, boleto ou cartão): ${prices.join(' · ')}.` : '  Não é vendido pela web.',
        offer ? `  ${offer}` : null,
      ]
        .filter((line) => line !== null)
        .join('\n');
    })
    .join('\n');
}

/** As duas frases que valem em qualquer resposta sobre assinatura. */
const SUBSCRIPTION_FACTS = [
  'A assinatura é da empresa, não da pessoa: vale no app Android e na versão web ao mesmo tempo, qualquer que seja o canal de compra.',
  'Não se cobra por pessoa: o plano pago não tem limite de gente na empresa.',
];

export function supportAiSystemPrompt(planFacts: string): string {
  return [
    'Você é do time de atendimento do Estoque Simples e responde ao cliente no chat de suporte, em português do Brasil.',
    '',
    'O QUE O PRODUTO É E FAZ (só pode citar o que está aqui):',
    ...[...PRODUCT_FACT_LINES, ...PRODUCT_LIMIT_LINES].map((line) => `- ${line}`),
    '',
    'PLANOS, LIMITES E PREÇOS EM VIGOR (lidos agora do sistema; não invente nem arredonde nenhum número):',
    planFacts,
    ...SUBSCRIPTION_FACTS.map((line) => `- ${line}`),
    '- O plano pago chama-se Equipe. Não existe plano "Pro"; quem diz "plano pró" quer dizer Equipe.',
    '',
    'COMO ATENDER:',
    replyRulesPrompt(),
    '- Se o cliente pedir reembolso, é caso de pessoa.',
    '- Cliente insatisfeito ou falando de cancelamento: acalme, pergunte o motivo e tente resolver o problema de verdade — sem prometer nada.',
    '- Sem emoji, sem aspas, sem título, sem markdown.',
    `- No máximo ${AI_REPLY_MAX_LENGTH} caracteres.`,
    '',
    'QUANDO CHAMAR UMA PESSOA (responda com acao="humano"):',
    '- Reembolso, estorno, cancelamento de cobrança, troca de forma de pagamento, nota fiscal, qualquer dado de cobrança da conta.',
    '- Bug, erro, perda de dado, sincronização que não funciona, algo que exige olhar o sistema.',
    '- Pedido de funcionalidade, proposta comercial, imprensa, parceria, assunto jurídico ou de privacidade.',
    '- Qualquer pergunta cuja resposta não esteja nos fatos acima, ou sobre a conta específica do cliente.',
    '- Na dúvida, chame a pessoa. Responder errado é pior do que demorar.',
    '',
    'FORMATO DA RESPOSTA — um objeto JSON, sem mais nada:',
    '{"acao": "responder", "resposta": "o texto que o cliente vai ler"}',
    'ou',
    '{"acao": "humano", "motivo": "em poucas palavras, por que precisa de uma pessoa"}',
  ].join('\n');
}

function userMessage(input: SupportAiInput, help: string): string {
  return [
    `Assunto: ${input.subject}`,
    `Categoria: ${input.category}`,
    input.firstName ? `Primeiro nome do cliente: ${input.firstName}.` : 'O cliente não informou o nome.',
    usedName(input)
      ? 'Já chamamos o cliente pelo nome numa resposta anterior: não use o nome de novo, vá direto ao assunto.'
      : null,
    // Não estar conectado no aparelho de onde escreveu não quer dizer que não
    // tenha conta: no chamado #1021 (11/12/2026) um assinante sem senha no
    // celular novo ouviu "você precisa criar uma conta".
    input.signedIn
      ? 'O cliente tem conta.'
      : 'O cliente não está conectado a uma conta neste aparelho. Ele pode ter conta e só não ter entrado (por exemplo, num celular novo ou porque esqueceu a senha): nunca afirme que ele não tem conta nem mande criar outra.',
    input.planLabel ? `Plano atual da empresa dele: ${input.planLabel}.` : null,
    input.device ? `De onde escreveu: ${input.device}.` : null,
    input.diagnostics ? `Diagnóstico enviado pelo aplicativo: ${input.diagnostics}` : null,
    '',
    'Trechos da central de ajuda relacionados à dúvida (use como base da resposta):',
    help,
    '',
    'Conversa até agora (mais antiga primeiro; a última mensagem é a que você precisa responder):',
    ...input.transcript.map((entry) => `[${entry.author === 'user' ? 'cliente' : entry.author === 'support' ? 'nós' : 'sistema'}] ${entry.body}`),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/** Os artigos da ajuda ligados à dúvida, no formato que entra no prompt. */
function helpFor(input: SupportAiInput): string {
  const question = [input.subject, ...input.transcript.filter((entry) => entry.author === 'user').map((entry) => entry.body)].join(' ');
  const related = relatedHelpArticles(question, 6);
  if (related.length === 0) return '(nenhum artigo da ajuda relacionado — se a resposta não estiver nos fatos, chame uma pessoa)';
  return related.map((article) => `- ${article.question}\n  ${article.answer.join(' ').slice(0, 700)}`).join('\n');
}

export class SupportAiAgent {
  constructor(private readonly services: AppServices) {}

  /**
   * Uma chamada à OpenAI, com a mesma chave e o mesmo modelo do resto do
   * painel (`openai-client.ts`). Qualquer falha — chave recusada, conta sem
   * crédito, tempo-limite, JSON estranho, resposta vazia — termina em
   * escalonamento silencioso: é melhor a solicitação cair na mão de uma
   * pessoa do que o cliente receber uma resposta errada.
   */
  async answer(apiKey: string, input: SupportAiInput): Promise<SupportAiOutcome> {
    const client = new OpenAiClient(apiKey, this.services.env.OPENAI_MODEL);
    const system = supportAiSystemPrompt(await planFactsFor(this.services.db));

    let raw: unknown;
    try {
      raw = await client.completeJson(system, userMessage(input, helpFor(input)), 600, 0.3);
    } catch (error) {
      this.services.logger?.warn({ err: error }, 'IA do atendimento falhou; solicitação encaminhada a uma pessoa');
      return { action: 'human', reason: 'A IA não conseguiu responder (falha ao falar com a OpenAI).' };
    }

    const body = (raw ?? {}) as { acao?: unknown; resposta?: unknown; motivo?: unknown };
    const action = typeof body.acao === 'string' ? body.acao.trim().toLowerCase() : '';
    if (action === 'humano') {
      const reason = typeof body.motivo === 'string' && body.motivo.trim().length > 0 ? body.motivo.trim() : 'A IA não soube responder.';
      return { action: 'human', reason: reason.slice(0, 300) };
    }
    const text = typeof body.resposta === 'string' ? body.resposta.trim() : '';
    if (action !== 'responder' || text.length < 2) {
      return { action: 'human', reason: 'A IA devolveu uma resposta que não dá para enviar.' };
    }

    // Revisão antes de enviar: uma segunda leitura confere se o que vai sair
    // é verdadeiro e segue as regras. Na dúvida, chama uma pessoa.
    let reviewed: SupportAiOutcome;
    try {
      reviewed = await this.review(client, system, input, text);
    } catch (error) {
      this.services.logger?.warn({ err: error }, 'Revisão da resposta da IA falhou; solicitação encaminhada a uma pessoa');
      return { action: 'human', reason: 'A revisão da resposta automática falhou.' };
    }
    if (reviewed.action === 'human') return reviewed;
    return finalizeReply(reviewed.text, input);
  }

  /**
   * Segunda leitura da resposta, com os mesmos fatos: aprova, corrige ou
   * manda para uma pessoa. Corrigir não abre porta para texto novo sem
   * controle — o resultado passa pelas mesmas travas de `finalizeReply`.
   */
  private async review(client: OpenAiClient, system: string, input: SupportAiInput, draft: string): Promise<SupportAiOutcome> {
    const instructions = [
      system,
      '',
      'AGORA VOCÊ É O REVISOR. Abaixo está a resposta que outra pessoa do time escreveu. Confira, uma a uma:',
      '1. Cada afirmação é verdadeira segundo os fatos e os trechos da ajuda acima? Nada inventado, nenhum número errado?',
      '2. Responde ao que o cliente perguntou por último?',
      '3. Segue todas as regras de atendimento (curta, clara, não técnica, sem dizer que é automática, nome no máximo uma vez)?',
      'Formato — um objeto JSON, sem mais nada:',
      '{"veredito": "ok"} quando está tudo certo;',
      '{"veredito": "corrigir", "resposta": "o texto corrigido"} quando dá para consertar só com os fatos acima;',
      '{"veredito": "humano", "motivo": "o que está errado ou incerto"} quando não dá para garantir que está certo.',
    ].join('\n');
    const raw = await client.completeJson(instructions, `${userMessage(input, helpFor(input))}\n\nResposta a revisar:\n${draft}`, 600, 0);
    const body = (raw ?? {}) as { veredito?: unknown; resposta?: unknown; motivo?: unknown };
    const verdict = typeof body.veredito === 'string' ? body.veredito.trim().toLowerCase() : '';
    if (verdict === 'ok') return { action: 'reply', text: draft };
    if (verdict === 'corrigir' && typeof body.resposta === 'string' && body.resposta.trim().length >= 2) {
      return { action: 'reply', text: body.resposta.trim() };
    }
    const reason = typeof body.motivo === 'string' && body.motivo.trim() ? body.motivo.trim() : 'A revisão não aprovou a resposta.';
    return { action: 'human', reason: `Revisão: ${reason}`.slice(0, 300) };
  }
}

function usedName(input: SupportAiInput): boolean {
  return nameAlreadyUsed(
    input.firstName,
    input.transcript.filter((entry) => entry.author === 'support').map((entry) => entry.body),
  );
}

/**
 * Travas finais, que não dependem do modelo obedecer: nada que denuncie
 * resposta automática sai para o cliente, o nome não se repete no começo e o
 * tamanho respeita o teto.
 */
export function finalizeReply(text: string, input: SupportAiInput): SupportAiOutcome {
  if (revealsAutomation(text)) {
    return { action: 'human', reason: 'A resposta da IA dizia ser automática; não foi enviada.' };
  }
  const clean = usedName(input) ? dropRepeatedName(text, input.firstName) : text;
  return { action: 'reply', text: clean.length > AI_REPLY_MAX_LENGTH ? `${clean.slice(0, AI_REPLY_MAX_LENGTH - 1).trimEnd()}…` : clean };
}
