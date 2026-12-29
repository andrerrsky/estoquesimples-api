
import { desc, eq, isNotNull } from 'drizzle-orm';

import { blogPosts } from '../../platform/db/schema/index.js';
import type { AppServices } from '../../platform/http/context.js';
import { AppError, ErrorCode } from '../../platform/http/errors.js';
import { OpenAiClient } from '../reviews/openai-client.js';
import { readOpenAiKey } from '../reviews/reviews.service.js';
import { relatedHelpArticles } from './help-content.js';
import { PRODUCT_FACT_LINES, PRODUCT_LIMIT_LINES } from './product-facts.js';
import { BLOG_CATEGORIES, BLOG_CATEGORY_SLUGS } from './blog.categories.js';
import { blogPostBodySchema, type BlogPostBody } from './blog.schemas.js';
import { BlogService } from './blog.service.js';
import { renderMarkdown, slugify } from './markdown.js';

/**
 * Posts escritos pela OpenAI, duas vezes por semana.
 *
 * Para a IA não fugir do assunto, ela não recebe liberdade: recebe uma pauta
 * (escolhida de um banco fixo, sem repetir), os fatos do produto (o que o app
 * faz e o que não faz), trechos da central de ajuda relacionados à pauta
 * (a "base de conhecimento" que fundamenta o texto, estilo RAG) e as regras
 * de SEO e de estilo do blog. A resposta vem em JSON e passa pela mesma
 * validação de um post escrito à mão, mais checagens de tamanho e de
 * aderência; se reprovar, uma segunda tentativa recebe os motivos.
 */

export interface AiTopic {
  /** Chave estável, guardada em `ai_topic` para não repetir. */
  key: string;
  category: (typeof BLOG_CATEGORY_SLUGS)[number];
  /** Tamanho-alvo em palavras para pautas concorridas (padrão: ~950). */
  targetWords?: number;
  /** Pauta, como um editor pediria. */
  brief: string;
  /** Termo que as pessoas buscam no Google. */
  keyword: string;
}

/** Banco de pautas. Quando acabar, a IA propõe uma pauta nova a partir dos mesmos temas. */
export const AI_TOPICS: readonly AiTopic[] = [
  { key: 'estoque-minimo', category: 'controle-de-estoque', keyword: 'estoque mínimo', brief: 'Como definir o estoque mínimo de cada produto para não faltar nem sobrar, com exemplos de mercearia e loja de roupas.' },
  { key: 'contagem-de-estoque', category: 'controle-de-estoque', targetWords: 1600, keyword: 'como fazer contagem de estoque', brief: 'Passo a passo para fazer a contagem (inventário) do estoque de um pequeno negócio sem fechar a loja por um dia inteiro.' },
  { key: 'planilha-vs-app', category: 'controle-de-estoque', keyword: 'planilha de controle de estoque', brief: 'Planilha de estoque: quando ela resolve, quando ela quebra e o que muda ao passar para um aplicativo no celular.' },
  { key: 'codigo-de-barras', category: 'controle-de-estoque', keyword: 'código de barras no estoque', brief: 'Como usar código de barras para cadastrar e dar baixa no estoque com a câmera do celular, mesmo sem leitor.' },
  { key: 'estoque-parado', category: 'financas', keyword: 'estoque parado', brief: 'Estoque parado é dinheiro parado: como identificar, o que fazer com produtos encalhados e como evitar comprar errado.' },
  { key: 'giro-de-estoque', category: 'financas', targetWords: 1600, keyword: 'giro de estoque', brief: 'O que é giro de estoque, como calcular de um jeito simples e o que um giro baixo diz sobre as compras do negócio.' },
  { key: 'reposicao', category: 'financas', targetWords: 1600, keyword: 'reposição de estoque', brief: 'Quando e quanto comprar: um método simples de reposição para quem não tem comprador nem sistema caro.' },
  { key: 'curva-abc', category: 'financas', targetWords: 1600, keyword: 'curva ABC estoque', brief: 'Curva ABC explicada para quem tem uma loja pequena: quais produtos merecem atenção e quais só ocupam prateleira.' },
  { key: 'perdas-e-quebras', category: 'gestao-do-negocio', keyword: 'perdas no estoque', brief: 'Perdas, quebras e validade vencida: como medir e reduzir num mercadinho, padaria ou pet shop.' },
  { key: 'organizar-deposito', category: 'gestao-do-negocio', keyword: 'como organizar o estoque da loja', brief: 'Como organizar fisicamente o estoque e o depósito de uma loja pequena: endereços, PEPS e rotina de arrumação.' },
  { key: 'equipe-no-estoque', category: 'gestao-do-negocio', keyword: 'controle de estoque com funcionários', brief: 'Como dividir o controle do estoque com a equipe sem perder o controle: quem cadastra, quem dá baixa, quem só consulta.' },
  { key: 'abrir-mercearia', category: 'gestao-do-negocio', keyword: 'como montar uma mercearia', brief: 'Estoque inicial de uma mercearia ou minimercado: o que comprar primeiro, quanto, e como acompanhar nas primeiras semanas.' },
  { key: 'pet-shop', category: 'gestao-do-negocio', keyword: 'controle de estoque pet shop', brief: 'Controle de estoque para pet shop: ração por peso, validade, produtos de giro lento e o que acompanhar toda semana.' },
  { key: 'loja-de-roupas', category: 'gestao-do-negocio', keyword: 'controle de estoque loja de roupas', brief: 'Estoque de loja de roupas: tamanhos, cores, coleções e como saber o que repor antes de acabar.' },
  { key: 'vendas-whatsapp', category: 'vendas', keyword: 'vender pelo WhatsApp', brief: 'Vender pelo WhatsApp sem vender o que não tem: como o estoque atualizado evita cancelamento e cliente irritado.' },
  { key: 'marketplace-estoque', category: 'vendas', keyword: 'controle de estoque para marketplace', brief: 'Vender na loja física e em marketplace ao mesmo tempo: como não vender duas vezes o mesmo produto.' },
  { key: 'promocao-encalhado', category: 'vendas', keyword: 'como vender produto encalhado', brief: 'Promoções inteligentes para girar o que está encalhado sem destruir a margem.' },
  { key: 'atendimento-balcao', category: 'vendas', keyword: 'atendimento no balcão', brief: 'Como responder "tem?" na hora: atendimento no balcão com o estoque no celular.' },
  { key: 'black-friday-estoque', category: 'vendas', keyword: 'estoque para Black Friday', brief: 'Preparar o estoque para datas de pico (Black Friday, Natal, Dia das Mães) num negócio pequeno.' },
  { key: 'precificacao', category: 'financas', targetWords: 1600, keyword: 'como precificar produtos', brief: 'Como precificar produtos de revenda: custo, margem, impostos e o papel do valor do estoque nessa conta.' },
  { key: 'capital-de-giro', category: 'financas', targetWords: 1600, keyword: 'capital de giro estoque', brief: 'Capital de giro e estoque: por que comprar demais aperta o caixa e como achar o ponto de equilíbrio.' },
  { key: 'validade', category: 'controle-de-estoque', keyword: 'controle de validade', brief: 'Como controlar a validade dos produtos e vender primeiro o que vence primeiro (PEPS) sem sistema complicado.' },
  { key: 'fornecedores', category: 'gestao-do-negocio', keyword: 'como escolher fornecedor', brief: 'Fornecedores: como comparar, negociar prazo e registrar de quem veio cada produto para repor sem susto.' },
  { key: 'historico-movimentacoes', category: 'como-fazer', keyword: 'histórico de estoque', brief: 'Por que registrar toda entrada e saída e como usar o histórico para descobrir onde o estoque some.' },
  { key: 'relatorios-estoque', category: 'como-fazer', keyword: 'relatório de estoque', brief: 'Os relatórios que todo dono de loja deveria olhar uma vez por semana e como gerar em PDF no Estoque Simples.' },
  { key: 'importar-planilha', category: 'como-fazer', keyword: 'importar estoque de planilha', brief: 'Como migrar o estoque de uma planilha para o aplicativo em minutos, sem digitar tudo de novo.' },
  { key: 'estoque-no-computador', category: 'como-fazer', keyword: 'controle de estoque no computador e celular', brief: 'Usar o mesmo estoque no celular e no computador: quando cada um ajuda mais e como instalar o web app.' },
  { key: 'fotos-de-produtos', category: 'como-fazer', keyword: 'foto de produto no estoque', brief: 'Fotos dos produtos no estoque: por que ajudam na hora de achar e conferir, e como tirar fotos boas com o celular.' },
  { key: 'backup-estoque', category: 'como-fazer', keyword: 'backup do estoque', brief: 'Perdeu o celular? Como garantir que o estoque não se perde junto: nuvem, backup e exportação.' },
  { key: 'estoque-baixo-aviso', category: 'como-fazer', keyword: 'aviso de estoque baixo', brief: 'Como configurar o aviso de estoque baixo e deixar o celular lembrar você de repor.' },
  { key: 'lanchonete', category: 'gestao-do-negocio', keyword: 'controle de estoque lanchonete', brief: 'Controle de estoque para lanchonete e food truck: insumos, porções e o que medir para não desperdiçar.' },
  { key: 'papelaria-escolar', category: 'vendas', keyword: 'estoque volta às aulas', brief: 'Papelaria e volta às aulas: planejar o estoque sazonal e saber o que sobra para o ano seguinte.' },
  { key: 'distribuidora', category: 'gestao-do-negocio', keyword: 'controle de estoque distribuidora', brief: 'Pequena distribuidora: controlar estoque em caixas e unidades, separar pedidos e não prometer o que não tem.' },
  { key: 'erros-comuns', category: 'controle-de-estoque', keyword: 'erros no controle de estoque', brief: 'Os erros mais comuns no controle de estoque de pequenos negócios e como corrigir cada um.' },
  { key: 'rotina-semanal', category: 'gestao-do-negocio', keyword: 'rotina de controle de estoque', brief: 'Uma rotina semanal de 30 minutos para manter o estoque em dia, com checklist.' },
  { key: 'unidades-de-medida', category: 'como-fazer', keyword: 'estoque por peso e unidade', brief: 'Produtos vendidos por peso, litro, caixa ou unidade: como cadastrar e dar baixa sem confundir.' },
] as const;

const SITE = 'https://estoquesimples.com.br';

/** O que o app faz e o que não faz: a IA só pode afirmar o que está aqui. */
const PRODUCT_FACTS = `FATOS SOBRE O ESTOQUE SIMPLES (só afirme o que está aqui):
${[...PRODUCT_FACT_LINES, ...PRODUCT_LIMIT_LINES].map((line) => `- ${line}`).join('\n')}
- Não cite preços. Não prometa recursos futuros.`;

const DEFAULT_TARGET_WORDS = 950;
/** Versões completas (plano + seções) por execução, antes de desistir. */
const MAX_WRITE_ATTEMPTS = 2;
/** O post exclusivo tem mais a oferecer: uma parte prática a mais. */
const MEMBERS_EXTRA_WORDS = 350;
const MEMBERS_ONLY_BRIEF = `POST EXCLUSIVO PARA QUEM TEM CONTA: no site público só o começo (abertura e primeira seção) fica visível, com um convite para criar conta grátis. Por isso:
- A abertura e a primeira seção ("## ") precisam valer por si: responda a dúvida principal de forma útil já ali, para quem não tem conta sair com algo.
- A partir da segunda seção entra o conteúdo a mais, que justifica a conta: um passo a passo detalhado, um modelo pronto (checklist, planilha descrita em tabela Markdown, roteiro), erros comuns com a correção, ou um exemplo completo com números.
- Inclua uma seção "## Checklist" ou "## Modelo pronto" (além do "## Resumo") com esse material prático.
- Não mencione que o post é exclusivo nem peça cadastro no texto: o site cuida disso.`;

const STYLE_RULES = `ESTILO E SEO:
- Português do Brasil, tom de uma pessoa da equipe conversando com quem empreende: direto, útil, sem jargão, sem emojis, sem "neste artigo vamos", sem frases de preenchimento.
- Público: dono ou dona de um pequeno negócio com estoque físico, que vende na loja e muitas vezes também pelo WhatsApp ou marketplace. Exemplos concretos com nomes de produtos reais do dia a dia (ex.: "Café torrado 500 g").
- Tamanho: o indicado em META DE PALAVRAS (±15%). Abra respondendo a dúvida nas primeiras 2 frases (sem introdução longa). Em pautas com conta (curva ABC, giro, precificação, capital de giro, reposição), inclua um exemplo resolvido com números, em uma pequena tabela Markdown ou passo a passo.
- Estrutura em Markdown: de 3 a 5 seções com "## " (sem "# "); use listas e passos numerados onde ajudar; subtítulos descritivos que uma pessoa buscaria no Google.
- A palavra-chave da pauta aparece no título, no resumo (excerpt), no primeiro parágrafo e em pelo menos um "## ", de forma natural (nunca repetida de propósito).
- Links internos em Markdown, só destes: 1 a 3 links para posts já publicados da lista POSTS PUBLICADOS (formato [texto](/blog/slug), onde o assunto se cruza) e, se fizer sentido, um destes: [criar conta grátis](/criar-conta), [onde usar: celular e computador](/plataformas), [central de ajuda](/ajuda). Nenhum link externo. Nenhum link inventado.
- Mencione o Estoque Simples de forma natural, como ferramenta que resolve parte do problema (1 a 3 vezes), sem virar propaganda: o texto precisa ser útil mesmo para quem não usa o app.
- Termine com uma seção "## Resumo" de 3 a 4 itens em lista.
- Nada de afirmações inventadas sobre números de mercado, leis ou pesquisas. Nada de "garantido", "100%", "o melhor".`;

interface AiDraft {
  title: string;
  coverAlt?: string;
  seoTitle?: string;
  excerpt: string;
  category: string;
  tags: string[];
  contentMd: string;
  faq: Array<{ question: string; answer: string }>;
}

interface AiPlan {
  title: string;
  seoTitle?: string;
  excerpt: string;
  category: string;
  tags: string[];
  coverAlt?: string;
  intro: string;
  sections: Array<{ heading: string; points: string[] }>;
  summary: string[];
  faq: Array<{ question: string; answer: string }>;
}


function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** Os artigos da ajuda mais ligados à pauta (por palavras em comum), para fundamentar o texto. */
export function groundingFor(topic: AiTopic, limit = 5): string {
  const related = relatedHelpArticles(`${topic.brief} ${topic.keyword} ${topic.category}`, limit);
  if (related.length === 0) return '(nenhum artigo da ajuda diretamente relacionado)';
  return related.map((article) => `- ${article.question}\n  ${article.answer.join(' ').slice(0, 600)}`).join('\n');
}

export class BlogAiWriter {
  private readonly blog: BlogService;

  constructor(private readonly services: AppServices) {
    this.blog = new BlogService(services);
  }

  /** Próxima pauta do banco ainda não usada; esgotado o banco, uma pauta proposta pelo modelo. */
  async nextTopic(client: OpenAiClient): Promise<AiTopic> {
    const used = await this.services.db.select({ topic: blogPosts.aiTopic }).from(blogPosts).where(isNotNull(blogPosts.aiTopic));
    const usedKeys = new Set(used.map((row) => row.topic));
    // Pauta cuja palavra-chave já está no endereço de um post (escrito à mão
    // ou não) também conta como usada: dois posts para a mesma busca disputam
    // entre si em vez de somar.
    const slugs = (await this.services.db.select({ slug: blogPosts.slug }).from(blogPosts)).map((row) => row.slug);
    const pending = AI_TOPICS.filter((topic) => {
      if (usedKeys.has(topic.key)) return false;
      const keywordSlug = slugify(topic.keyword);
      return !(keywordSlug.length >= 6 && slugs.some((slug) => slug.includes(keywordSlug)));
    });
    if (pending.length > 0) {
      // Alterna as categorias: a próxima pauta é a da categoria há mais tempo sem post.
      const recent = await this.services.db.select({ category: blogPosts.category }).from(blogPosts).orderBy(desc(blogPosts.createdAt)).limit(12);
      const lastIndex = new Map<string, number>();
      recent.forEach((row, index) => {
        if (!lastIndex.has(row.category)) lastIndex.set(row.category, index);
      });
      pending.sort((a, b) => (lastIndex.get(b.category) ?? 99) - (lastIndex.get(a.category) ?? 99));
      return pending[0]!;
    }
    const titles = used.length > 0 ? (await this.services.db.select({ title: blogPosts.title }).from(blogPosts).orderBy(desc(blogPosts.createdAt)).limit(60)).map((row) => row.title) : [];
    const proposal = await client.completeJson(
      `Você é editor do blog do Estoque Simples (controle de estoque para pequenos negócios). Proponha UMA pauta nova, útil e buscada no Google, dentro dos temas: controle de estoque, gestão de pequeno negócio com estoque, vendas (loja física, WhatsApp, marketplace), finanças do estoque, ou como fazer no app. Responda em JSON: {"key": "slug-curto", "category": uma de ${JSON.stringify(BLOG_CATEGORY_SLUGS)}, "keyword": "termo de busca", "brief": "pauta em uma frase"}.`,
      `Pautas já publicadas (não repita nem varie de leve):\n${titles.map((title) => `- ${title}`).join('\n')}`,
      400,
    );
    const parsed = proposal as Partial<AiTopic>;
    if (!parsed.key || !parsed.brief || !parsed.keyword || !BLOG_CATEGORY_SLUGS.includes(parsed.category ?? '')) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, 'A OpenAI não propôs uma pauta válida.');
    }
    return { key: `ia-${parsed.key.slice(0, 40)}`, category: parsed.category as AiTopic['category'], brief: parsed.brief, keyword: parsed.keyword };
  }

  /** Contexto comum a todas as chamadas: quem escreve, fatos do produto, categorias e estilo. */
  private baseSystem(): string {
    const categories = BLOG_CATEGORIES.map((category) => `- ${category.slug}: ${category.label} (${category.description})`).join('\n');
    return `Você escreve os posts do blog do Estoque Simples (${SITE}/blog), assinados por "Equipe Estoque Simples".

${PRODUCT_FACTS}

CATEGORIAS (use o slug):
${categories}

${STYLE_RULES}`;
  }

  /**
   * Primeira chamada: o plano do post (título, resumo, abertura, seções e
   * perguntas). O texto das seções vem depois, uma chamada por seção: modelos
   * menores param por volta de 450 palavras quando escrevem o post inteiro de
   * uma vez, mesmo revisando o próprio rascunho; uma seção de ~200 palavras
   * por chamada eles entregam.
   */
  private planPrompts(topic: AiTopic, published: Array<{ slug: string; title: string }>, sectionCount: number, membersOnly: boolean, problems: string[]) {
    const system = `${this.baseSystem()}

TAREFA DESTA ETAPA: planejar o post. O texto de cada seção será escrito depois, em outra etapa.
FORMATO DA RESPOSTA: um único objeto JSON, sem texto fora dele:
{
  "title": "título do post (40 a 60 caracteres, com a palavra-chave no começo, sem dois-pontos no fim, sem ponto final)",
  "seoTitle": "título para o Google com no máximo 55 caracteres, com a palavra-chave, sem a marca",
  "excerpt": "resumo para o Google e para a lista do blog (120 a 160 caracteres, uma ou duas frases, com a palavra-chave)",
  "category": "slug da categoria",
  "tags": ["3 a 6 tags curtas, minúsculas"],
  "coverAlt": "texto alternativo da capa, que é um cartão com o título do post e a categoria sobre fundo azul (até 120 caracteres)",
  "intro": "abertura do post: um parágrafo de 60 a 90 palavras que responde a dúvida nas duas primeiras frases e contém a palavra-chave exata",
  "sections": [{"heading": "subtítulo da seção (sem ##), descritivo, como alguém buscaria no Google", "points": ["3 a 4 pontos que a seção vai cobrir, sem repetir os das outras seções"]}]  (exatamente ${sectionCount} seções; pelo menos um heading contém a palavra-chave),
  "summary": ["3 a 4 frases curtas para a seção Resumo"],
  "faq": [{"question": "pergunta que as pessoas fazem sobre o tema", "answer": "resposta direta de 1 a 3 frases"}]  (3 itens)
}`;
    const user = [
      `PAUTA: ${topic.brief}`,
      `PALAVRA-CHAVE: ${topic.keyword}`,
      `CATEGORIA SUGERIDA: ${topic.category}`,
      membersOnly ? `${MEMBERS_ONLY_BRIEF}\n- Uma das seções deve se chamar "Checklist", "Modelo pronto", "Passo a passo" ou "Exemplo completo".` : '',
      (topic.targetWords ?? 0) >= 1600 ? 'Uma das seções deve ser um exemplo resolvido com números (quantidades, prazos, R$).' : '',
      '',
      'TRECHOS DA CENTRAL DE AJUDA RELACIONADOS (base do que o app faz):',
      groundingFor(topic),
      published.length > 0 ? `\nPOSTS JÁ PUBLICADOS (não repita assunto nem título):\n${published.map((post) => `- ${post.title}`).join('\n')}` : '',
      problems.length > 0 ? `\nA VERSÃO ANTERIOR FOI REPROVADA. Corrija no plano:\n${problems.map((problem) => `- ${problem}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return { system, user };
  }

  /** Uma seção do post, em Markdown puro, com a meta de palavras dela. */
  private sectionPrompts(
    topic: AiTopic,
    plan: AiPlan,
    index: number,
    words: number,
    published: Array<{ slug: string; title: string }>,
    options: { numbers: boolean; link: { slug: string; title: string } | null },
  ) {
    const section = plan.sections[index]!;
    const system = `${this.baseSystem()}

TAREFA DESTA ETAPA: escrever o texto de UMA seção do post. Responda só com o Markdown da seção: sem o subtítulo "## " dela (ele é inserido depois), sem introdução do post, sem conclusão, sem "Resumo", sem texto fora da seção. Pode usar "### " para subtópicos, listas e passos numerados.`;
    const outline = plan.sections.map((item, position) => `${position + 1}. ${item.heading}${position === index ? '   <- ESTA' : ''}`).join('\n');
    const user = [
      `POST: ${plan.title}`,
      `PALAVRA-CHAVE: ${topic.keyword}`,
      `PAUTA: ${topic.brief}`,
      `ABERTURA JÁ ESCRITA: ${plan.intro}`,
      `SEÇÕES DO POST:\n${outline}`,
      '',
      `ESCREVA A SEÇÃO: "${section.heading}"`,
      `COBRIR: ${section.points.join('; ')}`,
      `TAMANHO: entre ${words} e ${Math.round(words * 1.25)} palavras. Explique, dê um exemplo concreto com um produto do dia a dia (ex.: "Café torrado 500 g") e termine com um passo prático. Não repita o que as outras seções cobrem.`,
      options.numbers ? 'Inclua um exemplo resolvido com números (quantidades, prazos, R$) em tabela Markdown ou passo a passo.' : '',
      options.link ? `Inclua, onde fizer sentido no texto, este link interno em Markdown: [${options.link.title}](/blog/${options.link.slug}).` : '',
      index === 0 ? 'Mencione o Estoque Simples uma vez, de forma natural, como ferramenta que ajuda nisso (sem propaganda).' : '',
    ]
      .filter(Boolean)
      .join('\n');
    return { system, user };
  }

  /** O post publicado mais próximo da pauta (palavras em comum), para o link interno. */
  private static relatedPost(topic: AiTopic, published: Array<{ slug: string; title: string }>) {
    const terms = fold(`${topic.keyword} ${topic.brief}`).split(/[^a-z0-9]+/).filter((word) => word.length > 3);
    let best: { slug: string; title: string } | null = null;
    let bestScore = 0;
    for (const post of published) {
      const haystack = fold(post.title);
      const score = terms.filter((term) => haystack.includes(term)).length;
      if (score > bestScore) {
        best = post;
        bestScore = score;
      }
    }
    return best ?? published[0] ?? null;
  }

  /** Seção como o modelo devolveu, limpa: sem o próprio "## ", sem "## " internos e sem cercas de código. */
  private static cleanSection(text: string, heading: string): string {
    let out = text.trim().replace(/^```(?:markdown|md)?\s*|\s*```$/g, '').trim();
    const first = out.split('\n')[0] ?? '';
    if (/^#{1,3}\s/.test(first) && fold(first).includes(fold(heading).slice(0, 12))) out = out.split('\n').slice(1).join('\n').trim();
    return out.replace(/^##\s+(?!#)/gm, '### ').replace(/^#\s+/gm, '### ');
  }

  /**
   * Confere o que a validação de post comum não vê: tamanho, estrutura e
   * aderência à pauta. `published` são os posts já no ar (slug e título):
   * links para eles são exigidos quando existem, e um título que disputa a
   * mesma palavra-chave de um post publicado é recusado (canibalização).
   */
  static check(draft: AiDraft, topic: AiTopic, published: Array<{ slug: string; title: string }> = [], options: { membersOnly?: boolean } = {}): string[] {
    const problems: string[] = [];
    const md = draft.contentMd ?? '';
    const rendered = renderMarkdown(md);
    const target = (topic.targetWords ?? DEFAULT_TARGET_WORDS) + (options.membersOnly ? MEMBERS_EXTRA_WORDS : 0);
    if (options.membersOnly) {
      const h2s = rendered.headings.filter((heading) => heading.level === 2);
      if (h2s.length < 4) problems.push('Post exclusivo: use pelo menos 4 seções com "## " (a primeira responde a dúvida; as seguintes trazem o conteúdo a mais).');
      if (!h2s.some((heading) => /checklist|modelo pronto|passo a passo|exemplo completo/i.test(heading.text))) {
        problems.push('Post exclusivo: inclua uma seção "## Checklist", "## Modelo pronto", "## Passo a passo" ou "## Exemplo completo".');
      }
      if (/exclusiv|cadastre-se|crie sua conta para (ler|continuar)/i.test(md)) problems.push('Não mencione que o post é exclusivo nem peça cadastro no texto.');
    }
    const minWords = Math.round(target * 0.75);
    const maxWords = Math.round(target * 1.3);
    if (rendered.words < minWords) problems.push(`O texto tem ${rendered.words} palavras; escreva por volta de ${target} (no mínimo ${minWords}).`);
    if (rendered.words > maxWords) problems.push(`O texto tem ${rendered.words} palavras; encurte para por volta de ${target} (no máximo ${maxWords}).`);
    const h2 = rendered.headings.filter((heading) => heading.level === 2).length;
    if (h2 < 3) problems.push('Use pelo menos 3 seções com "## ".');
    if (!/##\s+Resumo/i.test(md)) problems.push('Termine com a seção "## Resumo" em lista.');
    // Pautas com conta precisam do exemplo resolvido: números com unidade, prazo ou valor.
    if ((topic.targetWords ?? 0) >= 1600 && (!/\d+(?:[.,]\d+)?\s*(un|unidades|r\$|%|dias|semanas|meses|reais)/i.test(md) || (md.match(/\d/g) ?? []).length < 12)) {
      problems.push('Inclua um exemplo resolvido com números (quantidades, prazos, R$), em tabela Markdown ou passo a passo.');
    }
    // Palavra-chave: todas as palavras relevantes dela, no título, no resumo, no primeiro parágrafo e em um "##".
    const hasKeyword = (text: string) => BlogAiWriter.hasKeyword(text, topic.keyword);
    const firstParagraph = md.split(/\n\s*\n/).map((block) => block.trim()).find((block) => block && !block.startsWith('#')) ?? '';
    if (!hasKeyword(draft.title ?? '')) problems.push(`A palavra-chave "${topic.keyword}" precisa aparecer no título.`);
    if (!hasKeyword(draft.excerpt ?? '')) problems.push(`A palavra-chave "${topic.keyword}" precisa aparecer no resumo (excerpt).`);
    if (!hasKeyword(firstParagraph)) problems.push(`A palavra-chave "${topic.keyword}" precisa aparecer no primeiro parágrafo.`);
    if (!rendered.headings.some((heading) => hasKeyword(heading.text))) problems.push(`A palavra-chave "${topic.keyword}" precisa aparecer em pelo menos um "## ".`);
    if (!/estoque simples/i.test(md)) problems.push('Mencione o Estoque Simples pelo menos uma vez, de forma natural.');
    const internalLinks = [...md.matchAll(/\]\(\/(criar-conta|plataformas|ajuda|blog(?:\/([a-z0-9-]+))?)\)/g)];
    if (internalLinks.length === 0) problems.push('Inclua pelo menos um link interno em Markdown (/blog/slug de um post publicado, /criar-conta, /plataformas ou /ajuda).');
    const postLinks = internalLinks.map((match) => match[2]).filter((slug): slug is string => Boolean(slug));
    const unknown = postLinks.filter((slug) => !published.some((post) => post.slug === slug));
    if (unknown.length > 0) problems.push(`Estes posts não existem, remova os links: ${unknown.map((slug) => `/blog/${slug}`).join(', ')}.`);
    if (published.length >= 3 && postLinks.length === 0) problems.push('Linke pelo menos um post da lista POSTS PUBLICADOS, no formato [texto](/blog/slug).');
    if (/\]\(\/(?!criar-conta|plataformas|ajuda|blog)/.test(md)) problems.push('Use só os links internos permitidos.');
    const keywordSlug = slugify(topic.keyword);
    const rival = published.find((post) => keywordSlug.length >= 6 && post.slug.includes(keywordSlug));
    if (rival) problems.push(`Já existe um post para "${topic.keyword}" (${rival.title}); mude o ângulo e a palavra-chave para não disputar a mesma busca.`);
    if (/\]\((https?:)?\/\//.test(md)) problems.push('Remova os links externos.');
    if (/garantid|100%|o melhor app/i.test(draft.contentMd ?? '')) problems.push('Remova promessas como "garantido", "100%" ou "o melhor".');
    if (/nota fiscal|emite nf|frente de caixa|pdv/i.test(draft.contentMd ?? '') && /estoque simples[^.]{0,80}(nota fiscal|nf-e|pdv|frente de caixa)/i.test(draft.contentMd ?? '')) {
      problems.push('Não afirme que o Estoque Simples emite nota fiscal ou tem PDV.');
    }
    if ((draft.title ?? '').length < 35 || (draft.title ?? '').length > 65) problems.push(`O título tem ${(draft.title ?? '').length} caracteres; precisa ter entre 35 e 65.`);
    if ((draft.seoTitle ?? draft.title ?? '').length > 60) problems.push(`O seoTitle tem ${(draft.seoTitle ?? draft.title ?? '').length} caracteres; no máximo 60 (ideal até 55).`);
    if ((draft.excerpt ?? '').length < 110 || (draft.excerpt ?? '').length > 165) problems.push(`O resumo (excerpt) tem ${(draft.excerpt ?? '').length} caracteres; precisa ter entre 110 e 165 (ideal 120 a 160).`);
    if (!Array.isArray(draft.faq) || draft.faq.length < 3) problems.push('Inclua 3 perguntas e respostas em "faq".');
    return problems;
  }

  /** Todas as palavras relevantes da palavra-chave estão no texto (sem acento, sem caixa, em qualquer ordem). */
  static hasKeyword(text: string, keyword: string): boolean {
    const words = fold(keyword).split(/\s+/).filter((word) => word.length > 2);
    return words.every((word) => fold(text).includes(word));
  }

  /**
   * Links para fora do site viram só o texto. O modelo às vezes cita a
   * página de ajuda da Apple ou do Google; o post não pode linkar para fora
   * (regra da validação), e refazer o post inteiro por isso custava a pauta
   * (tarefa de 15/12/2026, "estoque-no-computador").
   */
  static stripExternalLinks(md: string): { md: string; removed: number } {
    let removed = 0;
    const out = md.replace(/\[([^\]]+)\]\((?:https?:)?\/\/[^)\s]+\)/g, (_match, text: string) => {
      removed += 1;
      return text;
    });
    return { md: out, removed };
  }

  /**
   * Garante a palavra-chave em um "##" já no plano, antes de escrever as
   * seções: palavra-chave longa ("controle de estoque no computador e
   * celular") quase nunca cabe sozinha num subtítulo, e era só isso que
   * reprovava as duas versões. Uma chamada pequena reescreve os subtítulos;
   * se ainda assim faltar, o primeiro subtítulo ganha a palavra-chave na frente.
   */
  private async ensureKeywordHeading(client: OpenAiClient, topic: AiTopic, headings: string[]): Promise<{ headings: string[]; how: 'ok' | 'model' | 'prefix' }> {
    if (headings.some((heading) => BlogAiWriter.hasKeyword(heading, topic.keyword))) return { headings, how: 'ok' };
    try {
      const raw = (await client.completeJson(
        'Você ajusta subtítulos de posts de blog em português do Brasil. Responda só com JSON {"headings": [...]}, na mesma ordem e na mesma quantidade.',
        [
          `Palavra-chave: "${topic.keyword}".`,
          'Reescreva o mínimo para que UM dos subtítulos contenha todas as palavras da palavra-chave, de forma natural (até 90 caracteres). Mantenha o assunto de cada subtítulo.',
          ...headings.map((heading, index) => `${index + 1}. ${heading}`),
        ].join('\n'),
        300,
        0.2,
      )) as { headings?: unknown };
      const next = Array.isArray(raw.headings) ? raw.headings.map((item) => String(item).replace(/^#+\s*/, '').trim()) : [];
      if (next.length === headings.length && next.every((item) => item.length > 0 && item.length <= 120) && next.some((item) => BlogAiWriter.hasKeyword(item, topic.keyword))) {
        return { headings: next, how: 'model' };
      }
    } catch {
      // Cai no prefixo abaixo.
    }
    const keyword = topic.keyword.charAt(0).toUpperCase() + topic.keyword.slice(1);
    const first = headings[0] ?? '';
    return { headings: [`${keyword}: ${first.charAt(0).toLowerCase()}${first.slice(1)}`, ...headings.slice(1)], how: 'prefix' };
  }

  /** Problemas que se resolvem reescrevendo só título, seoTitle e resumo. */
  static isMetadataProblem(problem: string): boolean {
    return /^O (título|seoTitle|resumo \(excerpt\)) tem \d+ caracteres/.test(problem) || /precisa aparecer no (título|resumo \(excerpt\))\.$/.test(problem);
  }

  /** Reescreve só título, seoTitle e resumo de um rascunho, mantendo o texto. */
  private async fixMetadata(client: OpenAiClient, topic: AiTopic, draft: AiDraft, problems: string[]): Promise<AiDraft> {
    const system = 'Você ajusta metadados de posts de blog em português do Brasil. Responda só com JSON {"title","seoTitle","excerpt"}.';
    const user = [
      `Palavra-chave: "${topic.keyword}" (todas as palavras dela precisam aparecer no título e no resumo).`,
      'Regras: título de 35 a 65 caracteres; seoTitle até 55 caracteres; resumo (excerpt) de 120 a 160 caracteres, uma ou duas frases.',
      `Problemas a corrigir: ${problems.join(' ')}`,
      `Título atual: ${draft.title}`,
      `seoTitle atual: ${draft.seoTitle ?? ''}`,
      `Resumo atual: ${draft.excerpt}`,
      `Início do post:\n${draft.contentMd.slice(0, 1500)}`,
    ].join('\n');
    const raw = (await client.completeJson(system, user, 400, 0.3)) as Partial<AiDraft>;
    return {
      ...draft,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : draft.title,
      seoTitle: typeof raw.seoTitle === 'string' && raw.seoTitle.trim() ? raw.seoTitle.trim() : draft.seoTitle,
      excerpt: typeof raw.excerpt === 'string' && raw.excerpt.trim() ? raw.excerpt.trim() : draft.excerpt,
    };
  }

  /**
   * Escreve e grava um post (rascunho ou publicado, conforme a configuração).
   * @returns o post, ou `null` quando a geração está desligada ou sem chave.
   */
  async writePost(
    options: {
      publish?: boolean;
      topic?: AiTopic;
      membersOnly?: boolean;
      /** Passo atual (aparece em destaque na página da tarefa). */
      report?: (step: string) => Promise<void>;
      /** Detalhe para o log da tarefa. */
      log?: (message: string, level?: 'info' | 'warn' | 'error') => Promise<void>;
    } = {},
  ) {
    const report = options.report ?? (async () => undefined);
    const log = options.log ?? (async () => undefined);
    const settings = await this.blog.settings();
    const apiKey = await readOpenAiKey(this.services);
    if (!apiKey) throw new AppError(409, ErrorCode.CONFLICT, 'Configure a chave da OpenAI (painel › Inteligência artificial) para a IA escrever posts.');
    const model = this.services.env.OPENAI_MODEL;
    const client = new OpenAiClient(apiKey, model);
    if (!options.topic) await report('Escolhendo a pauta');
    const topic = options.topic ?? (await this.nextTopic(client));
    const target = (topic.targetWords ?? DEFAULT_TARGET_WORDS) + (options.membersOnly ? MEMBERS_EXTRA_WORDS : 0);
    await log(`Pauta: "${topic.key}" (${topic.category}), palavra-chave "${topic.keyword}", meta de ${target} palavras${options.membersOnly ? ', post exclusivo' : ''}.`);
    const published = (await this.blog.allPublished(60)).map((post) => ({ slug: post.slug, title: post.title }));

    const membersOnly = options.membersOnly ?? false;
    const sectionCount = membersOnly ? 5 : 4;
    const perSection = Math.round((target - 150) / sectionCount);
    const related = BlogAiWriter.relatedPost(topic, published);
    let problems: string[] = [];
    let body: BlogPostBody | null = null;
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS && !body; attempt += 1) {
      const version = attempt + 1;
      // 1) Plano.
      await report(`Planejando o post (versão ${version} de até ${MAX_WRITE_ATTEMPTS})`);
      const planPrompt = this.planPrompts(topic, published, sectionCount, membersOnly, problems);
      const rawPlan = (await client.completeJson(planPrompt.system, planPrompt.user, 1800, 0.6)) as Partial<AiPlan>;
      const plan: AiPlan = {
        title: String(rawPlan.title ?? ''),
        seoTitle: typeof rawPlan.seoTitle === 'string' ? rawPlan.seoTitle : undefined,
        excerpt: String(rawPlan.excerpt ?? ''),
        category: String(rawPlan.category ?? topic.category),
        tags: Array.isArray(rawPlan.tags) ? rawPlan.tags.map(String) : [],
        coverAlt: typeof rawPlan.coverAlt === 'string' ? rawPlan.coverAlt : undefined,
        intro: String(rawPlan.intro ?? '').trim(),
        sections: Array.isArray(rawPlan.sections)
          ? rawPlan.sections
              .filter((item) => item && typeof item.heading === 'string')
              .map((item) => ({ heading: String(item.heading).replace(/^#+\s*/, '').trim(), points: Array.isArray(item.points) ? item.points.map(String) : [] }))
              .slice(0, sectionCount + 1)
          : [],
        summary: Array.isArray(rawPlan.summary) ? rawPlan.summary.map(String).slice(0, 4) : [],
        faq: Array.isArray(rawPlan.faq) ? rawPlan.faq : [],
      };
      if (plan.sections.length < 3 || !plan.intro) {
        problems = ['O plano precisa da abertura ("intro") e de pelo menos 3 seções com heading e points.'];
        await log(`Versão ${version}: plano incompleto (${plan.sections.length} seções), refazendo.`, 'warn');
        continue;
      }
      await log(`Versão ${version}, plano: "${plan.title}" com ${plan.sections.length} seções (${plan.sections.map((item) => item.heading).join(' | ')}).`);
      const keyed = await this.ensureKeywordHeading(client, topic, plan.sections.map((item) => item.heading));
      if (keyed.how !== 'ok') {
        plan.sections = plan.sections.map((item, index) => ({ ...item, heading: keyed.headings[index] ?? item.heading }));
        await log(`Ajuste automático: palavra-chave posta num subtítulo (${keyed.how === 'model' ? 'subtítulos reescritos' : 'no começo do primeiro'}): ${plan.sections.map((item) => item.heading).join(' | ')}.`);
      }

      // 2) Uma seção por chamada, com a meta dela; curta demais ganha uma expansão.
      const texts: string[] = [];
      for (let index = 0; index < plan.sections.length; index += 1) {
        const section = plan.sections[index]!;
        await report(`Escrevendo a seção ${index + 1} de ${plan.sections.length}: "${section.heading}" (versão ${version})`);
        const numbers = (topic.targetWords ?? 0) >= 1600 && (/exemplo|c[aá]lculo|n[uú]meros/i.test(section.heading) || index === 1);
        const prompts = this.sectionPrompts(topic, plan, index, perSection, published, { numbers, link: index === 0 ? related : null });
        let text = BlogAiWriter.cleanSection(await client.completeText(prompts.system, prompts.user, 1000), section.heading);
        let words = renderMarkdown(text).words;
        if (words < perSection * 0.7) {
          const expanded = BlogAiWriter.cleanSection(
            await client.completeText(
              prompts.system,
              `${prompts.user}\n\nRASCUNHO DESTA SEÇÃO (${words} palavras, curto demais). Reescreva com ${perSection} a ${Math.round(perSection * 1.25)} palavras, mantendo o que está bom e acrescentando um exemplo e um passo prático:\n${text}`,
              1000,
            ),
            section.heading,
          );
          const expandedWords = renderMarkdown(expanded).words;
          await log(`Seção ${index + 1} veio com ${words} palavras; expandida para ${expandedWords}.`, expandedWords > words ? 'info' : 'warn');
          if (expandedWords > words) {
            text = expanded;
            words = expandedWords;
          }
        } else {
          await log(`Seção ${index + 1}: ${words} palavras.`);
        }
        texts.push(text);
      }

      // 3) Montagem e ajustes que não precisam do modelo.
      let contentMd = [plan.intro, ...plan.sections.map((section, index) => `## ${section.heading}\n\n${texts[index]}`), `## Resumo\n\n${(plan.summary.length > 0 ? plan.summary : [plan.excerpt]).map((item) => `- ${item}`).join('\n')}`].join('\n\n');
      const external = BlogAiWriter.stripExternalLinks(contentMd);
      if (external.removed > 0) {
        contentMd = external.md;
        await log(`Ajuste automático: ${external.removed} link(s) externo(s) removido(s); fica só o texto.`);
      }
      const hasInternalLink = /\]\(\/(criar-conta|plataformas|ajuda|blog)/.test(contentMd);
      const hasPostLink = /\]\(\/blog\/[a-z0-9-]+\)/.test(contentMd);
      const extras: string[] = [];
      if ((!hasInternalLink || (published.length >= 3 && !hasPostLink)) && related) extras.push(`Veja também: [${related.title}](/blog/${related.slug}).`);
      if (!/estoque simples/i.test(contentMd) || (!hasInternalLink && !related)) {
        extras.push('Para organizar isso no dia a dia, dá para [criar uma conta grátis](/criar-conta) no Estoque Simples e usar no celular e no computador.');
      }
      if (extras.length > 0) {
        contentMd = contentMd.replace(/\n\n## Resumo/, `\n\n${extras.join(' ')}\n\n## Resumo`);
        await log(`Ajuste automático: ${extras.length === 2 ? 'link interno e menção ao Estoque Simples' : extras[0]!.startsWith('Veja') ? 'link interno para um post publicado' : 'link para criar conta'} incluídos antes do Resumo.`);
      }
      const draft: AiDraft = { title: plan.title, seoTitle: plan.seoTitle, excerpt: plan.excerpt, category: plan.category, tags: plan.tags, coverAlt: plan.coverAlt, contentMd, faq: plan.faq };
      const totalWords = renderMarkdown(contentMd).words;
      await log(`Versão ${version} montada: ${totalWords} palavras (meta ${target}).`);

      // 4) Validação.
      const validate = (candidate: AiDraft) => {
        const found = BlogAiWriter.check(candidate, topic, published, { membersOnly });
        const result = blogPostBodySchema.safeParse({
          title: candidate.title,
          seoTitle: candidate.seoTitle?.slice(0, 70) ?? null,
          excerpt: candidate.excerpt,
          contentMd: candidate.contentMd,
          category: BLOG_CATEGORY_SLUGS.includes(candidate.category) ? candidate.category : topic.category,
          coverAlt: typeof candidate.coverAlt === 'string' && candidate.coverAlt.trim() ? candidate.coverAlt.trim().slice(0, 200) : null,
          membersOnly,
          tags: candidate.tags.slice(0, 6).map((tag) => tag.toLowerCase().slice(0, 40)),
          faq: candidate.faq.slice(0, 4).map((item) => ({ question: String(item.question ?? '').slice(0, 200), answer: String(item.answer ?? '').slice(0, 1000) })),
        });
        if (!result.success) found.push(...result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
        return { found, result };
      };
      let { found, result: parsed } = validate(draft);
      problems = found;
      // Texto bom reprovado só pela medida do título ou do resumo: refazer o
      // post inteiro custa minutos e pode trazer problemas novos (foi o que
      // descartou "promocao-encalhado" por um resumo 4 caracteres curto).
      // Uma chamada pequena reescreve só esses campos.
      if (problems.length > 0 && problems.every(BlogAiWriter.isMetadataProblem)) {
        await report(`Ajustando título e resumo (versão ${version})`);
        const fixed = await this.fixMetadata(client, topic, draft, problems);
        const retry = validate(fixed);
        await log(`Versão ${version}: título/resumo ajustados (${problems.join(' | ')}) → ${retry.found.length === 0 ? 'aprovado' : retry.found.join(' | ')}.`, retry.found.length === 0 ? 'info' : 'warn');
        if (retry.found.length === 0) ({ found, result: parsed } = retry);
        problems = retry.found.length === 0 ? [] : problems;
      }
      if (problems.length === 0 && parsed.success) {
        body = parsed.data;
        await log(`Versão ${version} aprovada na validação.`);
      } else {
        this.services.logger?.warn({ attempt, problems, topic: topic.key }, 'post da IA reprovado na validação');
        await log(`Versão ${version} reprovada: ${problems.join(' | ')}`, 'warn');
      }
    }
    if (!body) {
      throw new AppError(502, ErrorCode.SERVICE_UNAVAILABLE, `A OpenAI não produziu um post válido para "${topic.key}": ${problems.join(' ')}`);
    }

    const publish = options.publish ?? settings.aiAutoPublish;
    await report(publish ? 'Gravando e publicando o post' : 'Gravando o rascunho');
    const created = await this.blog.create(null, body, { ai: { model, topic: topic.key } });
    const result = publish ? await this.blog.publish(null, created.id) : created;
    await log(publish ? `Post publicado: /blog/${result.slug}` : `Rascunho gravado: "${result.title}".`);
    return result;
  }
}

/** Nomes das pautas, para o painel mostrar o que ainda está por vir. */
export async function topicStatus(services: AppServices): Promise<Array<AiTopic & { used: boolean }>> {
  const used = new Set((await services.db.select({ topic: blogPosts.aiTopic }).from(blogPosts).where(isNotNull(blogPosts.aiTopic))).map((row) => row.topic));
  return AI_TOPICS.map((topic) => ({ ...topic, used: used.has(topic.key) }));
}

export { eq };
