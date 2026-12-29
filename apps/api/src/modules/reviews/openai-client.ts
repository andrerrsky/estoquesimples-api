import { AppError, ErrorCode } from '../../platform/http/errors.js';
import { PRODUCT_FACT_LINES, PRODUCT_LIMIT_LINES } from '../blog/product-facts.js';
import { nameAlreadyUsed, replyRulesPrompt } from '../support/reply-rules.js';

/**
 * Cliente mínimo da API de chat da OpenAI, só para rascunhar respostas a
 * avaliações. Implementado sobre `fetch`, sem SDK: é uma chamada.
 */
const API_URL = 'https://api.openai.com/v1/chat/completions';

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
const TIMEOUT_MS = 30_000;

export interface ReviewDraftInput {
  starRating: number;
  text: string;
  authorName: string | null;
  appVersionName: string | null;
  language: string | null;
  previousReply: string | null;
  instructions: string | null;
  maxLength: number;
}

const SYSTEM_PROMPT = `Você escreve respostas públicas do desenvolvedor a avaliações do aplicativo "Estoque Simples" na Google Play Store.
O Estoque Simples é um app Android brasileiro de controle de estoque para pequenos negócios: cadastro de produtos com foto e código de barras, entradas e saídas, histórico, relatórios em PDF, importação/exportação, e um plano pago (assinatura) que liga a sincronização em nuvem e o uso em equipe com vários aparelhos.
Regras:
- Responda em português do Brasil, no tom de uma pessoa do time: cordial, direto, sem formalidade excessiva e sem emojis.
- Agradeça brevemente, trate o ponto específico que a pessoa levantou e, se houver um problema, diga o que ela pode fazer ou peça detalhes por e-mail (suporte@estoquesimples.com.br).
- Nunca prometa prazos, recursos futuros, reembolsos ou descontos. Não peça para mudar a nota.
- Não invente funcionalidades que o app não tem.
- Máximo de {MAX} caracteres. Não use aspas, títulos, hashtags nem assinatura.`;

export interface SupportDraftInput {
  subject: string;
  category: string;
  userName: string | null;
  signedIn: boolean;
  device: string | null;
  diagnostics: string | null;
  transcript: Array<{ author: string; body: string }>;
  instructions: string | null;
  maxLength: number;
}

/**
 * Rascunho de resposta no painel. Mesmas regras da resposta automática
 * (`support/reply-rules.ts`) e os mesmos fatos do produto; uma pessoa lê
 * antes de enviar.
 */
function supportDraftSystemPrompt(maxLength: number): string {
  return [
    'Você é do time de atendimento do Estoque Simples e escreve a próxima resposta numa solicitação de suporte, em português do Brasil.',
    '',
    'O QUE O PRODUTO É E FAZ (só pode citar o que está aqui):',
    ...[...PRODUCT_FACT_LINES, ...PRODUCT_LIMIT_LINES].map((line) => `- ${line}`),
    '',
    'REGRAS DE RESPOSTA:',
    replyRulesPrompt(),
    '- Responda ao que foi perguntado por último. Se faltar informação, faça no máximo uma pergunta objetiva.',
    '- Não peça senha. Sem emoji, sem título, sem lista longa, sem assinatura, sem aspas.',
    `- No máximo ${maxLength} caracteres.`,
  ].join('\n');
}

/** O corpo de erro da OpenAI: `{ "error": { "code", "type", "message" } }`. */
async function openAiError(response: Response): Promise<{ code: string | null; message: string | null }> {
  try {
    const body = (await response.json()) as { error?: { code?: string | null; type?: string | null; message?: string | null } };
    return { code: body.error?.code ?? body.error?.type ?? null, message: body.error?.message ?? null };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * Traduz a recusa da OpenAI em algo que quem olha a fila consegue resolver.
 * O 429 tem dois significados bem diferentes: limite de chamadas por minuto
 * (passa sozinho) e conta sem crédito (`insufficient_quota`, que só passa
 * depois de colocar saldo) — mostrar os dois como "tente em instantes" fazia
 * a pessoa repetir a tarefa à toa.
 */
export async function rejectIfFailed(response: Response): Promise<void> {
  if (response.ok) return;
  if (response.status === 401) {
    throw new AppError(409, ErrorCode.CONFLICT, 'A OpenAI recusou a chave configurada. Cadastre uma nova.');
  }
  const { code, message } = await openAiError(response);
  if (response.status === 429) {
    if (code === 'insufficient_quota' || /quota|billing/i.test(message ?? '')) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        'A conta da OpenAI está sem crédito (insufficient_quota): a chave é válida, mas o projeto não tem saldo. Adicione crédito em platform.openai.com › Settings › Billing e repita a tarefa.',
      );
    }
    throw new AppError(
      429,
      ErrorCode.RATE_LIMITED,
      `A OpenAI está limitando as chamadas (${code ?? 'rate_limit'}): limite de requisições por minuto do modelo. Tente em instantes.`,
    );
  }
  if (response.status === 403 && code === 'model_not_found') {
    throw new AppError(409, ErrorCode.CONFLICT, `A OpenAI não libera o modelo configurado para esta chave (${message ?? 'model_not_found'}).`);
  }
  throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, `A OpenAI respondeu ${response.status}${message ? `: ${message.slice(0, 200)}` : '.'}`);
}

export class OpenAiClient {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  /** Chamada barata só para confirmar que a chave é aceita. */
  async verify(): Promise<void> {
    const response = await this.fetchWithTimeout('https://api.openai.com/v1/models?limit=1', {
      headers: { authorization: `Bearer ${this.apiKey}` },
    });
    if (response.status === 401) {
      throw new AppError(400, ErrorCode.VALIDATION_FAILED, 'A OpenAI recusou esta chave.');
    }
    if (!response.ok) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, `A OpenAI respondeu ${response.status} ao validar a chave.`);
    }
  }

  /**
   * Chamada real ao modelo configurado, de 1 token (custo desprezível). Ao
   * contrário de `verify()`, que só lista modelos, ela pega conta sem
   * crédito (insufficient_quota) e modelo não liberado para a chave.
   */
  async ping(): Promise<void> {
    const response = await this.fetchWithTimeout(API_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
    });
    await rejectIfFailed(response);
  }

  async draftReviewReply(input: ReviewDraftInput): Promise<string> {
    const userMessage = [
      `Nota: ${input.starRating} de 5 estrelas.`,
      input.authorName ? `Nome de quem avaliou: ${input.authorName}.` : null,
      input.appVersionName ? `Versão do app usada: ${input.appVersionName}.` : null,
      input.language && !input.language.toLowerCase().startsWith('pt')
        ? `Idioma da avaliação: ${input.language} (responda nesse idioma).`
        : null,
      input.previousReply ? `Já existe uma resposta anterior, que será substituída: "${input.previousReply}"` : null,
      input.instructions ? `Orientação de quem vai responder: ${input.instructions}` : null,
      '',
      'Avaliação:',
      input.text.trim().length > 0 ? input.text.trim() : '(a pessoa só deu a nota, sem texto)',
    ]
      .filter((line) => line !== null)
      .join('\n');

    const response = await this.fetchWithTimeout(API_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.6,
        max_tokens: 300,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT.replace('{MAX}', String(input.maxLength)) },
          { role: 'user', content: userMessage },
        ],
      }),
    });

    await rejectIfFailed(response);

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = body.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'A OpenAI não devolveu texto.');
    }
    // Garantia final do limite do Google, mesmo que o modelo passe do ponto.
    return text.length > input.maxLength ? `${text.slice(0, input.maxLength - 1).trimEnd()}…` : text;
  }

  /**
   * Rascunho de resposta a uma solicitação de suporte, a partir da conversa
   * e do diagnóstico que o app mandou. Quem atende revisa antes de enviar.
   */
  async draftSupportReply(input: SupportDraftInput): Promise<string> {
    const context = [
      `Assunto: ${input.subject}`,
      `Categoria: ${input.category}`,
      input.userName ? `Primeiro nome da pessoa: ${firstName(input.userName)}.` : 'A pessoa não informou o nome.',
      input.userName && nameAlreadyUsed(firstName(input.userName), input.transcript.filter((entry) => entry.author === 'suporte').map((entry) => entry.body))
        ? 'Já chamamos a pessoa pelo nome numa resposta anterior: não use o nome de novo.'
        : null,
      input.signedIn ? 'A pessoa tem conta.' : 'A pessoa não estava conectada a uma conta de onde escreveu (pode ter conta e só não ter entrado).',
      input.device ? `Aparelho: ${input.device}.` : null,
      input.diagnostics ? `Diagnóstico enviado pelo app: ${input.diagnostics}` : null,
      input.instructions ? `Orientação de quem vai responder: ${input.instructions}` : null,
      '',
      'Conversa até agora (mais antiga primeiro):',
      ...input.transcript.map((entry) => `[${entry.author}] ${entry.body}`),
    ]
      .filter((line) => line !== null)
      .join('\n');

    const text = await this.complete(supportDraftSystemPrompt(input.maxLength), context, 700);
    return text.length > input.maxLength ? `${text.slice(0, input.maxLength - 1).trimEnd()}…` : text;
  }

  /**
   * Resposta obrigatoriamente em JSON (um objeto). Usado pelo blog: o modelo
   * devolve título, resumo, texto e perguntas num formato que a API valida.
   */
  async completeJson(system: string, user: string, maxTokens: number, temperature = 0.5): Promise<unknown> {
    const response = await this.fetchWithTimeout(API_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    await rejectIfFailed(response);
    const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = body.choices?.[0]?.message?.content?.trim() ?? '';
    try {
      // Alguns modelos embrulham o JSON em ```json … ```.
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'A OpenAI não devolveu um JSON válido.');
    }
  }

  /**
   * Gera uma imagem (horizontal) e devolve os bytes. Tenta o modelo pedido e,
   * se a conta não puder usá-lo (o gpt-image-1 exige organização verificada
   * na OpenAI), o dall-e-3. A API muda os parâmetros aceitos com o tempo:
   * parâmetro recusado ("Unknown parameter") sai e a chamada é repetida;
   * imagem devolvida como link é baixada. Cada tentativa recusada vai para
   * `onAttempt`, que o log da tarefa mostra.
   * Leva de 15 s a 1 min: o tempo-limite aqui é maior que o das conversas.
   */
  async generateImage(
    prompt: string,
    options: { model: string; quality: 'low' | 'medium' | 'high'; onAttempt?: (message: string) => Promise<void> },
  ): Promise<{ bytes: Buffer; model: string; revisedPrompt: string | null }> {
    const onAttempt = options.onAttempt ?? (async () => undefined);
    // Os modelos de imagem que esta chave enxerga: "does not exist" da OpenAI
    // também quer dizer "o projeto desta chave não tem acesso", então tentar
    // às cegas não diz nada. Ordem: o configurado, depois os mais novos.
    const visible = await this.imageModels();
    if (visible.length === 0) {
      throw new AppError(
        409,
        ErrorCode.CONFLICT,
        'Esta chave da OpenAI não tem acesso a nenhum modelo de imagem. Em platform.openai.com › Settings › Project › Limits, libere o gpt-image-1 (ou todos os modelos) para o projeto da chave; o gpt-image-1 também pede a organização verificada em Settings › Organization › General.',
      );
    }
    const preference = [options.model, 'gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini', 'dall-e-3', 'dall-e-2'];
    const ranked = [...visible].sort((a, b) => {
      const rank = (id: string) => {
        const index = preference.indexOf(id);
        return index >= 0 ? index : id.startsWith('gpt-image') ? preference.length : preference.length + 1;
      };
      return rank(a) - rank(b);
    });
    await onAttempt(`Modelos de imagem disponíveis para a chave: ${ranked.join(', ')}.`);
    const bodyFor = (model: string): Record<string, unknown> =>
      model.startsWith('gpt-image')
        ? { model, prompt, n: 1, size: '1536x1024', quality: options.quality }
        : { model, prompt, n: 1, size: '1792x1024', quality: options.quality === 'high' ? 'hd' : 'standard', response_format: 'b64_json', style: 'natural' };
    const models = ranked.slice(0, 3);
    let lastResponse: Response | null = null;
    for (const model of models) {
      const body = bodyFor(model);
      for (let tries = 0; tries < 4; tries += 1) {
        const response = await this.fetchWithTimeout(
          'https://api.openai.com/v1/images/generations',
          { method: 'POST', headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body) },
          120_000,
        );
        if (response.ok) {
          const json = (await response.json()) as { data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }> };
          const item = json.data?.[0];
          let bytes: Buffer | null = item?.b64_json ? Buffer.from(item.b64_json, 'base64') : null;
          if (!bytes && item?.url) {
            const download = await this.fetchWithTimeout(item.url, {}, 60_000);
            if (download.ok) bytes = Buffer.from(await download.arrayBuffer());
          }
          if (!bytes) throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'A OpenAI não devolveu a imagem.');
          return { bytes, model, revisedPrompt: item?.revised_prompt ?? null };
        }
        const text = await response.clone().text();
        const message = (() => {
          try {
            return (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
          } catch {
            return text;
          }
        })().slice(0, 300);
        lastResponse = response;
        const unknown = /Unknown parameter: '([a-z_]+)'/i.exec(message)?.[1];
        if (response.status === 400 && unknown && unknown in body && unknown !== 'model' && unknown !== 'prompt') {
          await onAttempt(`${model} recusou o parâmetro "${unknown}"; repetindo sem ele.`);
          delete body[unknown];
          continue;
        }
        const unavailable = [400, 403, 404].includes(response.status) && /verif|organization|model_not_found|does not exist|not have access|invalid model|not supported|deprecated/i.test(message);
        if (unavailable && model !== models[models.length - 1]) {
          await onAttempt(`${model} indisponível para esta conta (${response.status}: ${message}); tentando o próximo modelo.`);
          break;
        }
        await onAttempt(`${model} falhou (${response.status}: ${message}).`);
        await rejectIfFailed(response);
      }
    }
    if (lastResponse) await rejectIfFailed(lastResponse);
    throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'Nenhum modelo de imagem da OpenAI aceitou o pedido.');
  }

  /** Ids dos modelos de imagem visíveis para a chave (GET /v1/models). */
  async imageModels(): Promise<string[]> {
    const response = await this.fetchWithTimeout('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${this.apiKey}` } });
    await rejectIfFailed(response);
    const body = (await response.json()) as { data?: Array<{ id?: string }> };
    return (body.data ?? []).map((item) => String(item.id ?? '')).filter((id) => /^(gpt-image|dall-e|chatgpt-image)/.test(id));
  }

  /** Texto livre (sem JSON): usado pelo blog para escrever uma seção por vez. */
  async completeText(system: string, user: string, maxTokens: number): Promise<string> {
    return this.complete(system, user, maxTokens);
  }

  private async complete(system: string, user: string, maxTokens: number): Promise<string> {
    const response = await this.fetchWithTimeout(API_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.5,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });

    await rejectIfFailed(response);
    const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = body.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'A OpenAI não devolveu texto.');
    }
    return text;
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'Não foi possível falar com a OpenAI agora.', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }
}
