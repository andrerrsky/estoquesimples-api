# Blog (`/blog`)

Dicas, avisos e novidades para quem usa o Estoque Simples, com três
leitores: o site (`estoquesimples.com.br/blog`, feito para o Google), o
web app (mesmas páginas, dentro do menu "Dicas e novidades") e o app
Android (`BlogActivity`/`BlogPostActivity`, a partir da versão 26). Quem
escreve é o painel (`/admin/blog`) ou a IA, duas vezes por semana.

## Onde está

| Parte | Caminho |
| --- | --- |
| Tabela e migração | `blog_posts` · `apps/api/src/platform/db/migrations/0021_blog.*.sql` · `schema/blog.ts` |
| Regras, leitura e publicação | `apps/api/src/modules/blog/blog.service.ts` |
| Markdown → HTML (sanitizado) | `apps/api/src/modules/blog/markdown.ts` |
| Categorias fixas | `apps/api/src/modules/blog/blog.categories.ts` |
| Páginas renderizadas no servidor (SEO), sitemap e RSS | `apps/api/src/modules/blog/blog-ssr.ts` · `blog-pages.ts` (ligado em `platform/http/web-app.ts`) |
| API pública | `GET /v1/blog/posts`, `/v1/blog/facets`, `/v1/blog/posts/:slug`, `/v1/blog/covers/:file` (`blog.routes.ts`) |
| Painel | `apps/api/src/modules/admin/admin-blog.routes.ts` · `apps/admin/src/pages/BlogPage.tsx` (lista, IA e configurações) · `BlogEditorPage.tsx` (editor) |
| IA | `apps/api/src/modules/blog/blog-ai.ts` (pautas, fatos do produto, regras de estilo, validação) · `blog.jobs.ts` (agenda) |
| Push e caixa de notificações | `BlogService.notifyEveryone` (job `blog.notify_post`) |
| Web | `apps/web/src/pages/BlogPage.tsx` · `components/PublicShell.tsx` · `styles/pages-blog.css` |
| Android | `apps/android/.../blog/` (`BlogClient`, `BlogHtml`, `BlogActivity`, `BlogPostActivity`) |

## O post

Markdown no painel (título é o H1; `##`/`###` viram seções com `id`,
listas, citação, negrito, link, imagem). A API gera o HTML uma vez ao
salvar (`content_html`), já limpo: só as tags do renderizador, links só
`http(s)` ou caminhos do site, externos com `rel="noopener nofollow"`.
Campos para o Google: `seo_title` (até 70, opcional), `excerpt` (40–200,
vira meta description), `faq` (vira `FAQPage`), `cover` (WebP até 1600 px
no mesmo bucket das fotos, chave `blog/covers/<hash>.webp`), `tags`.
Sem capa enviada, a API gera uma (`blog-cover.ts`): SVG com título,
categoria e marca, rasterizado pelo sharp em `/v1/blog/covers/auto/<slug>.webp`
(1200×630; `-4x3` e `-1x1` para as outras proporções do Google), em cache
na memória. Onde o servidor não tem fonte, a rota redireciona para
`/og.jpg`.
`author_name` começa em "Equipe Estoque Simples". `reading_minutes` sai
da contagem de palavras.

**Exclusivo para quem tem conta** (`members_only`, checkbox no editor):
no site público e para quem não está logado só aparece o começo
(`previewHtml`: abertura e primeira seção, até 40% dos blocos) com um
cadeado e o convite para criar conta; `GET /v1/blog/posts/:slug` devolve
o post inteiro quando vem um Bearer válido (sessão opcional) e marca
`locked: true` quando cortou. Toda conta (gratuita ou não) lê tudo. O
HTML do servidor é sempre o de quem não tem conta (o cookie de sessão
não chega às páginas); o web app pede o post de novo quando há sessão.
No JSON-LD o post sai com `isAccessibleForFree: false` e `hasPart`
apontando para o trecho restrito, o markup que o Google pede para
conteúdo com acesso restrito; o RSS leva só o começo.

Estados: `draft` → `published` (com `published_at`) → de volta a `draft`
("despublicar"). O `slug` é fixo depois de publicado: links já
compartilhados continuam valendo. Apagar é definitivo (a página passa a
404; o sitemap deixa de listar).

## SEO (versão web)

O `web-app.ts` intercepta `/blog`, `/blog/:slug`, `/sitemap.xml` e
`/blog/feed.xml` antes dos arquivos estáticos e devolve HTML pronto a
partir do `index.html` da web (mesmo CSS, mesmo bundle): o Google e quem
compartilha no WhatsApp veem a página inteira sem JavaScript, e o React
só "hidrata" por cima (`main.tsx` limpa `[data-ssr]` e monta com os dados
de `<script id="blog-data">`).

Cada página traz `<title>` (a marca só entra quando cabe em ~60
caracteres), meta description, canonical, `max-image-preview:large`, Open Graph e
Twitter card, `article:published_time`, e JSON-LD: `Blog` + `BreadcrumbList`
na lista; `BlogPosting` (autor `Organization`, imagem, datas, `wordCount`)
+ `BreadcrumbList` + `FAQPage` no post. Filtros por categoria têm
canonical próprio (`/blog?categoria=...`); busca e filtro por mês saem
com `noindex` para não duplicar. Paginação usa `rel=prev/next`.
Barra final ou maiúsculas em `/blog/...` dão 301 para a forma canônica;
categoria vazia e página além da última saem `noindex`.
`/sitemap.xml` lista as páginas fixas, as categorias com post e os posts
publicados (`lastmod`);
`/blog/feed.xml` é RSS 2.0. `Cache-Control: public, max-age=120,
stale-while-revalidate=600`.

## Buscadores e assistentes de IA

ChatGPT, Claude, Perplexity, Gemini e Copilot leem texto e, em geral, não
executam JavaScript. O site entrega a eles o mesmo conteúdo em formatos
diretos (`modules/blog/ai-discovery.ts`), sempre do banco e de
`packages/help`, com `Cache-Control: public, max-age=600`:

| Endereço | O que tem |
| --- | --- |
| `/llms.txt` | Índice no formato de llmstxt.org: resumo, fatos do produto (`product-facts.ts`, os mesmos que a IA do blog usa), páginas principais, categorias da ajuda e todos os posts, cada um com link para o `.md` |
| `/llms-full.txt` | Tudo num arquivo: fatos, a central de ajuda inteira (só artigos visíveis na web) e o texto de cada post |
| `/blog/<slug>.md` | O post em Markdown com metadados (endereço, datas, categoria, autoria), links absolutos e FAQ. Sai com `Link: <url do post>; rel="canonical"` e `X-Robots-Tag: noindex, follow`, para não virar duplicata no Google. O HTML do post aponta para ele com `<link rel="alternate" type="text/markdown">` |

Post exclusivo para quem tem conta entra só com o começo (abertura e
primeira seção), como no HTML público.

**robots.txt** libera de propósito os robôs de busca e de IA (GPTBot,
OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot, PerplexityBot,
Google-Extended, Applebot-Extended, Bingbot e outros), com as mesmas
exclusões da área logada. Para bloquear algum, tire-o do grupo de IA e crie
um grupo com `Disallow: /`.

**Páginas públicas da aplicação** (`public-pages.ts`): `/ajuda`,
`/plataformas`, `/termos`, `/privacidade`, `/criar-conta` e `/entrar` saem
do servidor com título, descrição e canonical próprios (antes iam com os
da página inicial e pareciam cópias dela). `/ajuda` leva as perguntas e
respostas como `FAQPage`. As demais rotas da aplicação saem sem canonical e
com `noindex, follow`.

**Dados estruturados da home** (`index.html` e `landing.html`):
`Organization` (com os perfis oficiais em `sameAs`), `WebSite` e
`SoftwareApplication`, num `@graph`. O `BlogPosting` usa a mesma
organização.

**IndexNow** (`indexnow.ts`): ao publicar, editar um post no ar ou
despublicar, a API avisa `api.indexnow.org` (Bing, Yandex, Seznam, Naver).
O índice do Bing alimenta a busca do ChatGPT e do Copilot. A chave é
pública por definição e fica em `/<chave>.txt`. Só em produção; falha vai
só para o log.

## IA: três vezes por semana

Job `blog.ai_write`, terça e sexta às 12:00 UTC (9h em Brasília) para os
posts públicos e quinta para o **post exclusivo** (`aiMembersOnlyWeekly`;
desligado, ficam só terça e sexta), único por data. O exclusivo recebe
um briefing a mais (`MEMBERS_ONLY_BRIEF`): a abertura e a primeira seção
precisam valer por si (é o que o site público mostra), e a partir da
segunda seção entra o material prático que justifica a conta (checklist,
modelo pronto, passo a passo ou exemplo completo), com ~350 palavras a
mais; a validação exige 4+ seções e uma dessas seções práticas, e recusa
texto que peça cadastro. Usa a mesma chave da OpenAI configurada em Inteligência artificial (painel)
(`openai-client.ts`, `completeJson` com `response_format: json_object`).
Sem chave, o job registra e sai.

**Escrita por seção.** Em vez de pedir o post inteiro numa resposta (o
`gpt-4o-mini` parava em ~450 palavras mesmo revisando o próprio rascunho,
como mostrou o log de 04/11/2026), a escrita tem etapas:

1. **Plano** (JSON): título, `seoTitle`, resumo, abertura de 60–90
   palavras com a palavra-chave, 4 seções (5 no exclusivo) com os pontos
   de cada uma, itens do Resumo e 3 perguntas do FAQ.
2. **Uma chamada por seção**, com a meta dela (~200 palavras), o esboço do
   post para não repetir assunto e, na primeira, o link para o post
   publicado mais próximo da pauta. Seção abaixo de 70% da meta ganha uma
   expansão.
3. **Montagem**: abertura, seções, "## Resumo". Sem link interno ou sem
   menção ao Estoque Simples, uma frase com o link (post relacionado ou
   `/criar-conta`) entra antes do Resumo, sem chamar o modelo.
4. **Validação** (`BlogAiWriter.check`). Reprovado, o plano é refeito com
   os problemas apontados. Até 2 versões por execução.

**Capa por IA.** Cada post escrito pela IA ganha uma foto de capa, e o
editor tem o botão "Gerar capa com IA" na seção Capa (qualquer post).
Duas chamadas (`blog-cover-ai.ts`): o modelo de texto lê o post e descreve
uma cena fotográfica realista de um pequeno negócio brasileiro, em inglês,
mais o texto alternativo em português; o modelo de imagem
(`OPENAI_IMAGE_MODEL`, padrão `gpt-image-1`, 1536×1024) gera a foto sem
texto, logotipo nem tela legível. O `gpt-image-1` só funciona para
organizações verificadas na OpenAI; recusado, cai sozinho para o
`dall-e-3` (1792×1024) e o log diz isso. O recorte em 1200×630 usa o mesmo
`normalizeImage` do envio manual (foco automático no assunto), a imagem vai
para o bucket e o `coverAlt` é preenchido. Custo aproximado por capa:
US$ 0,02 (low), 0,06 (medium, padrão) ou 0,25 (high) no `gpt-image-1`
(`OPENAI_IMAGE_QUALITY`); US$ 0,08 no `dall-e-3`. Falhar a capa de um post
escrito pela IA não perde o post: ele fica com a capa automática. O pedido
pelo editor vira a tarefa `blog.ai_cover` (um por post por vez; o segundo
clique acompanha o primeiro), com o progresso na própria seção Capa e o
link para o log.

**Acompanhar.** Toda escrita passa pela fila, inclusive o botão
"Escrever com IA" e o clique numa pauta do banco (`POST /admin/api/blog/ai/write`
devolve `{ jobId }` e o painel abre a página da tarefa). A página
`/admin/operacao/tarefas/:jobId` mostra o estado fixo no topo, o passo
atual e o log de cada tentativa (pauta, cada versão com número de
palavras e tempo, motivo da reprovação, erro da OpenAI, rascunho gravado),
atualizado a cada 2 s; ao concluir, oferece o atalho para o post. O log
vem da tabela `job_logs` (migration 0027), gravado pelo runner da fila
(início, fim, erro, nova tentativa) e pela própria tarefa
(`context.log`, `context.progress`); fica 30 dias. A escrita manual sai
como rascunho, tem uma tentativa e não mexe na agenda.

Para a IA não fugir do tema, o prompt é fechado (`blog-ai.ts`):

- **Banco de pautas** (`AI_TOPICS`, 36 itens com categoria, briefing e
  palavra-chave) rodando em round-robin entre categorias; cada pauta é
  usada uma vez (`ai_topic`). Acabando o banco, o modelo propõe uma pauta
  nova dentro das mesmas categorias.
- **Fatos do produto** (`PRODUCT_FACTS`): o que o app faz e o que não
  faz, planos, plataformas. A IA só pode citar funcionalidades dali.
- **Central de ajuda** (`packages/help/faq.json`): as perguntas da
  categoria entram como contexto ("RAG" simples, sem vetor: a base é
  pequena e cabe no prompt).
- **Regras de estilo e SEO** (`STYLE_RULES`): português do Brasil,
  "você", 600–1400 palavras, H2 com a palavra-chave, "## Resumo" no fim,
  um link interno (`/criar-conta`, `/ajuda`, outro post), sem link
  externo, sem promessas ("garantido", "100%"), sem inventar números.
- **Validação** (`BlogAiWriter.check`): tamanho (meta por pauta,
  `targetWords`: 950, ou 1600 nas pautas concorridas), seções,
  palavra-chave no título, no resumo, no primeiro parágrafo e em um `##`,
  menção ao Estoque Simples, links só para páginas do site e posts
  publicados (pelo menos um post quando já há 3), nenhum link externo nem
  promessa, FAQ com 3 itens, e recusa de pauta cuja palavra-chave já tem
  post (canibalização, também na escolha da pauta). Falhou, tenta uma
  segunda vez com os motivos; falhou de novo, não publica nada e registra.

Configurações (painel › Blog › IA e configurações, guardadas em
`admin_settings`/`blog_settings`): `aiEnabled`, `aiAutoPublish` (desligado
= vira rascunho para revisão) e `notifyOnPublish`. O post da IA sai com
`ai_generated = true`, `ai_model` e `ai_topic`; o painel mostra a tag
"gerado por IA" e o rascunho avisa qual pauta foi usada. "Escrever com
IA" no painel gera um rascunho na hora (pauta seguinte ou uma escolhida
no banco).

## Push a cada post

Publicar enfileira `blog.notify_post` (único por post). O job cria uma
notificação `blog.post` na caixa de cada conta ativa (dedupe
`blog:<id>`), marca `notified_at` e dispara push para os aparelhos vistos
nos últimos 90 dias, em lotes de `PUSH_SEND_CONCURRENCY`, com
`screen: 'blog'` e a URL do post. Web (`sw.js`, página de notificações) e
Android (`MainActivity.pushScreenTarget`) abrem o post. Despublicar e
publicar de novo não avisa duas vezes.

## Conferir localmente

```bash
curl -s localhost:3000/blog | head -c 600
curl -s localhost:3000/sitemap.xml
curl -s localhost:3000/v1/blog/posts?category=novidades
```

(`localhost` é host da web; `127.0.0.1` cai na API/painel.)

## Leituras por artigo (Admin › Blog › Leituras)

Vêm do evento `blog.post_viewed` (web e app), sem tabela nova: `GET /admin/api/blog/stats?days=`
agrupa por `slug`. **Leituras** = eventos; **leitores** = aparelhos/navegadores
distintos (`install_id`); **Do Google** = leituras com `origem = google`;
**compartilhamentos** = `blog.post_shared`. A `origem` só existe na web (domínio do
referenciador, nunca o endereço) e só vale para o primeiro post de cada carregamento;
os abertos depois, dentro do app, contam como `interno`. O app Android não informa
origem. Leituras anteriores a 09/12/2026 não têm `origem`.

> 16/12/2026: `/llms.txt` agora lista também a planilha e o vídeo; o campo `origem` de `blog.post_viewed` distingue chatgpt, perplexity, claude, gemini, copilot, google, bing, duckduckgo e social (ver docs/analytics.md).
