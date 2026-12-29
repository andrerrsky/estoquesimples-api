# Contrato de analytics para os clientes (Android e web)

A API recebe eventos de uso em `POST /v1/analytics/events`. Este documento é
o que um cliente precisa para emitir eventos que o painel administrativo saiba
ler. O catálogo canônico está em `src/modules/analytics/analytics.events.ts`
e pode ser consultado em `GET /v1/analytics/catalog`.

## Princípios

1. **Privacidade**: propriedades nunca levam dado pessoal (e-mail, nome,
   telefone) nem conteúdo do estoque do cliente (nome de produto, valores em
   dinheiro, observações). Leve tipo, quantidade de itens, nome de tela,
   formato, resultado — o suficiente para entender o uso, nada para
   identificar o negócio de alguém.
2. **Fila local, nunca bloqueio**: o app grava o evento numa fila (SQLite) e
   envia em lote quando puder (ao abrir, ao sincronizar, a cada N minutos).
   Falha de rede não pode afetar a experiência. Reenvio é seguro: o `id` é a
   chave de idempotência.
3. **Um evento por fato**, no momento em que acontece, com o relógio do
   aparelho em `occurredAt` (ms). O servidor corrige relógios muito
   adiantados/atrasados e guarda também `receivedAt`.

## Requisição

```http
POST /v1/analytics/events
Authorization: Bearer <access token>      # opcional: sem ele, evento só da instalação
Content-Type: application/json
```

```json
{
  "device": { "installId": "uuid-da-instalação", "platform": "android", "appVersionCode": 24 },
  "events": [
    { "id": "uuid-v4", "name": "app.opened", "occurredAt": 1780000000000, "sessionKey": "abc123",
      "properties": { "coldStart": true } },
    { "id": "uuid-v4", "name": "movement.created", "occurredAt": 1780000005000, "sessionKey": "abc123",
      "workspaceId": "uuid-da-empresa", "properties": { "type": "saida" } }
  ]
}
```

Resposta `202 { accepted, duplicated, rejected }`. `400` para lote inválido;
`401` se o Bearer enviado for inválido (então envie sem Bearer). Limites:
`ANALYTICS_MAX_BATCH` eventos por lote (padrão 200), 60 lotes por minuto por
usuário/IP, 20 propriedades e 4 KB por evento, nome com no máximo 80
caracteres no formato `dominio.acao` (`^[a-z0-9_]+(\.[a-z0-9_]+)*$`).

- `workspaceId` só é gravado se o usuário autenticado participa da empresa.
- `sessionKey` agrupa os eventos de uma mesma abertura do app (gere um valor
  curto ao abrir; troque após 30 min de inatividade).
- `installId` é o mesmo `install_id` enviado no `device` do login.

## Catálogo (o que emitir e quando)

| Evento | Origem | Quando | Propriedades |
| --- | --- | --- | --- |
| `app.opened` | app | app ganhou foco (cold ou warm start) | `coldStart: boolean` |
| `screen.viewed` | app | Activity/tela exibida | `screen: "MainActivity"` |
| `app.install_attributed` | app | origem da instalação pela Play (Install Referrer), uma vez por aparelho | `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `has_click_id` (nunca o gclid) |
| `review.prompted` | app | app pediu avaliação na Play (uma vez, após 3 dias e 10 movimentações) | — |
| `landing.viewed` | web | abriu a página inicial (sem cookie; primeiro degrau do funil de anúncios) | `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `has_click_id`, `ref` — nunca o gclid |
| `entry.viewed` | web | primeira página pública aberta na aba (blog, ajuda, planilha, plataformas…; a home manda `landing.viewed`) | `page` (sem query), `ref`, UTMs, `has_click_id` |
| `play.clicked` | web | clicou num link da Google Play em qualquer página pública | `page`, `ref`, `utm_source` |
| `signup.started` | app | primeira digitação no formulário de cadastro (`/criar-conta` ou `/comece`; antes de 7/11/2026: abriu o formulário) | `page` |
| `account_form.viewed` | app (60+) | tela de conta aberta sem sessão | `mode` (`criar`, `entrar`: o lado em que abriu), `origin` (`lista`, `primeiro_produto`, `barra`, `paywall`, `blog`, `outro`) |
| `signup.submitted` / `signup.failed` | app (60+) | tocou em "Criar conta"; o cadastro não passou. No app, `signup.started` leva `page: app` e `origin` | `origin`; `reason` (`nome`, `email`, `senha`, código do erro da API, `inesperado`) |
| `product.created` / `product.updated` / `product.deleted` | app | CRUD de produto no aparelho | `withPhoto`, `withBarcode`, `quick` (created; `quick` = cadastro rápido, 60+) |
| `movement.created` | app | entrada, saída ou ajuste registrado | `type: entrada \| saida \| ajuste` |
| `movement.cancelled` | app | cancelamento (evento compensatório) | — |
| `bulk_edit.applied` | app | edição em massa aplicada | `count` |
| `barcode.scanned` | app | leitura de código | `found: boolean` |
| `search.performed` | app | busca na lista (debounce; não por tecla) | `results` |

> O `term` do `help.searched` existe porque a contagem sozinha não dizia nada:
> sabíamos que alguém procurou e não achou, sem saber o quê. São as dúvidas
> reais de quem usa o produto — pauta para a ajuda e para o blog. O termo é
> descartado (e o evento sai só com `results`) quando tem cara de dado
> pessoal — e-mail, telefone, documento, link — ou quando passa de 60
> caracteres, que não é busca, é texto colado. A regra está em
> `apps/web/src/lib/help-search-term.ts`, com teste, e é a mesma no app
> Android (`HelpActivity.termoDeBusca`).
>
> A busca na lista de produtos (`search.performed`) **continua sem texto**:
> aquilo é conteúdo do estoque do cliente, que a política de privacidade
> promete não coletar.
| `low_stock.filter_used` | app | chip "Estoque baixo" | — |
| `report.generated` | app | relatório gerado | `format: pdf \| texto` |
| `analysis.viewed` | app | Análise de Estoque aberta | — |
| `conference.started` | app | conferência de estoque iniciada | `origin`, `scope_type`, `items_in_scope` |
| `conference.finished` | app | conferência aplicada ao estoque | `scope_type`, `counted`, `divergent`, `delta_value`, `duration_ms` |
| `conference.blocked` | app | limite gratuito de conferências atingido (vira `paywall.viewed` com `trigger=conference`) | `origin`, `done_this_month` |
| `expiry.viewed` | app | tela Validades aberta (lote e validade ligados) | `origin` |
| `sync.failures_retried` / `sync.failures_discarded` | app | alterações com erro reenviadas ou descartadas na tela Conta e nuvem | `count` |
| `options.batches` | web | lote e validade ligado ou desligado em Opções | `enabled` |
| `options.loans`, `options.vehicles` | web e app | empréstimos ou caminhões ligados ou desligados em Opções | `enabled` |
| `loan.created` | web e app | saída marcada como "Vai ser devolvido" | `has_due` |
| `loan.returned` | web e app | devolução registrada | `partial` |
| `loans.viewed` | web e app | tela Empréstimos aberta | `open`, `overdue` |
| `options.signatures` | web | assinatura na retirada ligada ou desligada em Opções | `enabled` |
| `options.internal_use` | web e app | uso interno ("funcionário" e "retirada") ligado ou desligado em Opções | `enabled` |
| `withdrawal.identified` | web | saída registrada com o nome de quem retirou (nunca o nome) | `signed`, `loan` |
| `vehicle.created` | web e app | caminhão cadastrado | `has_limit` |
| `vehicle.selected_on_sale` | web e app | saída com caminhão | `overweight` |
| `vehicle.load_started` | web e app | "Começar nova carga" | |
| `vehicles.viewed` | web e app | tela Caminhões aberta | `vehicles` |
| `whatsnew.viewed` | app | tela Novidades aberta | `origin` (`menu` ou `aviso`), `version` |
| `update.notice_viewed` / `update.notice_clicked` / `update.notice_dismissed` | app | faixa de versão nova na tela inicial | `installed`, `latest`; `target` (`whatsnew` ou `loja`) |
| `import.completed` / `export.completed` | app | importação/exportação concluída | `format`, `count` |
| `product_form.opened` / `product_form.abandoned` | app | abertura do cadastro de produto e saída sem salvar | `mode` (`rapido`, `completo`), `quickGroup` (de que lado do experimento o aparelho está) e `origin` (60+); `fields_filled`, `duration_ms` |
| `import.opened` | app (60+) | "Já tenho uma planilha", na lista vazia | `origin` |
| `import.failed` | app | importação que não aplicou nada: arquivo recusado, ilegível ou sem linha aproveitável | `format`, `reason`, `failed` |
| `backup.created` / `backup.restored` | app | backup local | — |
| `paywall.viewed` | app | tela de assinatura exibida | `trigger` (de onde veio) |
| `checkout.charge_viewed` | web | Pix ou boleto mostrado na página Plano | `method` (PIX, BOLETO) |
| `checkout.code_copied` | web | copiou o código de pagamento ou abriu o PDF do boleto | `method`, `kind` (code, pdf) |
| `upgrade_slot.viewed` / `upgrade_slot.clicked` | web | convite do plano Equipe no fim da tela, visto (metade na área visível) e tocado; ver [espaco-do-plano-equipe.md](espaco-do-plano-equipe.md) | `screen` (`estoque`, `historico`, `relatorios`) |
| `purchase.started` / `purchase.failed` | app | fluxo do Play Billing | `reason` (código do Billing); `cycle` (`MONTHLY`, `YEARLY`) no `started` e no `completed` (60+) |
| `plan_limit.near_viewed` / `near_clicked` / `near_dismissed` | app (60+) | aviso de 80%, 90% ou 100% do teto de produtos do gratuito | `used`, `limit`, `step` |
| `low_stock.notified` / `notification.opened` | app | notificação exibida/tocada. Até a v59 `notified` saía também em aparelho sem permissão, onde nada aparecia; da 60 em diante só conta o que foi exibido | `count` |
| `notification.permission_viewed` / `notification.permission_answered` | app (60+) | convite para ligar o aviso de estoque baixo e a resposta | `trigger` (`minimo`, `estoque_baixo`); `granted`, `step` (`convite`, `sistema`, `configuracoes`) |
| `help.article_opened` | app e web | resposta aberta na central de ajuda | `article` (id do artigo em `packages/help`) |
| `platform.play_clicked` / `platform.device_selected` / `platform.install_clicked` / `platform.web_app_installed` | web | página Plataformas: clique na Google Play, aparelho escolhido no passo a passo, instalação com um clique e instalação confirmada | `device` |
| `modelo.downloaded` | servidor | baixou um modelo (CSV ou ficha em PDF) de uma página por tipo de negócio | `file`, `referer` (só o host) |
| `help.searched` | app e web | busca na central de ajuda (após pausa na digitação) | `results`; `term` — o que foi buscado, em minúsculas, **quando é mesmo uma dúvida** |
| `user.registered` / `user.logged_in` / `user.email_verified` / `user.deletion_requested` | API | ciclo de vida da conta | `origin` |
| `workspace.created` / `invite.sent` / `invite.accepted` | API | empresa e equipe | `roleKey`, `newAccount`; `automatic` (empresa criada no cadastro web) |
| `invite.link_shared` | web, app (58+) | dono copiou o link do convite ou abriu o WhatsApp | `method` (`copiar`, `whatsapp`), `origin` (`lista`, `envio`) |
| `onboarding.viewed` / `onboarding.name_set` / `onboarding.name_skipped` | web | tela de boas-vindas pós-cadastro: exibida, nome dado, pulada (reversão: viewed sem passo seguinte em 24 h > 10% com ≥ 30 cadastros) | `segment` |
| `onboarding.nudge_sent` | API | e-mail único de lembrete do primeiro produto (24 h sem produto) | — |
| `sync.initial_upload_completed` / `sync.pushed` / `sync.pulled` / `sync.conflict_resolved` | API | sincronização | `products`, `movements`, `operations`, `rejected`, `conflicts`, `changes`, `choice` |
| `subscription.linked` / `subscription.state_changed` | API | assinatura | `planKey`, `state`, `from`, `to` |

Os eventos marcados "API" já são emitidos pelo servidor: o app **não** deve
duplicá-los. Um evento novo pode ser emitido antes de entrar no catálogo; o
painel o mostra como "fora do catálogo" até alguém documentá-lo.

## Implementação no Android (feita)

Pacote `br.com.gameloop.estoquesimples.analytics` no app:

- `AnalyticsDb`: fila `analytics_outbox` num banco próprio (`analytics.db`),
  separado do banco do estoque para não ser sobrescrito por restauração ou
  importação nem sair numa exportação.
- `Analytics.track(context, nome, props)` grava na fila e agenda o envio;
  `Analytics.screen(activity)` em `BaseActivity.onResume`;
  `Analytics.appOpened(context)` em `MainActivity.onCreate` (cold start e
  retorno após 30 min parado). `sessionKey` rotaciona após 30 min sem evento.
- `AnalyticsWorker` (WorkManager, rede obrigatória) envia lotes de até 200
  com Bearer quando há sessão; 401 invalida o token e tenta de novo sem ele;
  erro transitório repete com backoff; outro 4xx descarta o lote. Eventos com
  mais de 30 dias ou 8 tentativas são descartados.
- `AnalyticsScheduler`: envio 1 minuto após o primeiro evento novo e a cada
  6 horas.
- O Firebase Analytics continua só com os eventos automáticos; o painel lê
  **estes** eventos.

Para a versão web, o mesmo desenho vale com IndexedDB no lugar do SQLite.

## Google Analytics 4 (site, web app e app)

Além do analytics próprio, os eventos também vão para o Google Analytics:

- **Site e web app** (`apps/web/src/lib/ga.ts`, propriedade `G-V6S41QGPMS`,
  trocável por `VITE_GA_MEASUREMENT_ID` no build). O `gtag.js` **só carrega
  com consentimento**: o aviso de cookies (`CookieConsent`) aparece na
  primeira visita, "Recusar" não baixa nada do Google, e a escolha muda em
  "Preferências de cookies" (rodapé da página inicial e Minha conta). A
  Política de Privacidade (seção 5) descreve isso. Sinais de publicidade
  desligados.
  - Todo `track()` vai também para o GA com o nome trocado de ponto para
    sublinhado (`product.created` → `product_created`). Alguns viram também o
    evento recomendado: `signup.completed` → `sign_up`, `auth.login` →
    `login`, `purchase.started` → `begin_checkout`, `help.searched` →
    `search`, `platform.web_app_installed` → `app_install`.
  - Página inicial e públicas: cliques em "Criar conta" (`cta_criar_conta`),
    "Entrar", Google Play, "Onde usar", plano e "Abrir meu estoque", com a
    seção onde ficou o botão (`location`); vídeo iniciado e assistido até o
    fim (`video_started`, `video_completed`).
  - Visualizações de página: a medição otimizada do GA4 (eventos de
    histórico do navegador) registra cada troca de rota. Deixe ligada em
    Administrador › Fluxos de dados › Web › Medição otimizada.
  - **Origem da visita**: o endereço enviado ao GA (`page_location`) não leva
    a query string, exceto os parâmetros de campanha de uma lista fechada
    (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`,
    `utm_id`, `gclid`, `gbraid`, `wbraid`; valores com `@` ou com mais de 150
    caracteres são descartados). Quem chega por um anúncio e só aceita os
    cookies em outra página da mesma aba tem esses parâmetros guardados no
    `sessionStorage` (`es_campanha`) e enviados uma vez, na primeira carga do
    GA; recusar apaga.
  - **Revogação**: "Recusar" depois de ter aceitado liga
    `window['ga-disable-<ID>']` e o `gaEvent` deixa de chamar o gtag: nada mais
    sai da página, nem as visualizações automáticas.
  - **Primeiro produto**: `POST /v1/workspaces/:id/products` responde
    `firstProduct: true` só no primeiro produto que a empresa já teve; a web
    envia então `product_first_created` (só ao GA), além do `product_created`
    de sempre. É evento de observação, não conversão.
  - **Equipe e testes**: `?es_interno=1` em qualquer página marca o navegador
    (localStorage) e todo evento sai com `traffic_type: internal`
    (`?es_interno=0` desmarca); `?es_debug=1` manda `debug_mode` na aba (o
    gtag atual não liga o DebugView só com isso: use o Tag Assistant).
  - `page_referrer` vai sem query string (origem + caminho).
  - Detalhes de aquisição, conversão no Google Ads, validação e consultas:
    [aquisicao-e-conversao.md](aquisicao-e-conversao.md).
  - A CSP libera `www.googletagmanager.com` (script) e os domínios
    `*.google-analytics.com`, `*.analytics.google.com` e
    `*.googletagmanager.com` (envio).
- **App Android**: o Firebase Analytics (projeto `estoque-simples-f3604`)
  registra sozinho primeira abertura, sessões, telas e atualizações; os
  eventos do analytics próprio são espelhados nele (`FirebaseMirror`), com os
  mesmos recomendados, mais `sign_up`/`login` na tela de conta. Para ver app
  e site juntos, vincule o projeto Firebase à mesma propriedade do GA4
  (Firebase › Configurações do projeto › Integrações › Google Analytics) ou
  adicione um fluxo Android à propriedade `G-V6S41QGPMS`.

Nada de identificação vai para o Google: sem e-mail, nome, id de pessoa ou
empresa, nome de produto ou valores.

### Painel administrativo

O painel (`apps/admin/src/lib/ga.ts`) usa a mesma propriedade, também só com
consentimento (aviso próprio; "Preferências de cookies" no rodapé da barra
lateral). Todo evento sai com `traffic_type: internal` e `app_area: painel`:
no GA, Administrador › Coleta e modificação de dados › Filtros de dados ›
"Internal Traffic" separa o uso da equipe — "Ativo" tira o painel dos
relatórios do site, "Em teste" deixa ver os dois.

- `login` (com o papel do administrador) e `logout`;
- `admin_action` a cada ação que altera algo (responder suporte, suspender
  conta, reembolsar, testar o armazenamento…), com `action` = método e
  caminho da API sem ids (`POST /users/:id/suspend`), nunca o conteúdo;
- telas: pela medição otimizada (troca de rota).

A busca por texto do painel (e-mail, nome de cliente) **não fica mais na
URL**: mora na sessão do navegador, por tela (`useListParams`, chave `q`).
As visualizações de página do GA4 levam a URL real (o Google ignora
substituições de `page_location` nessas visualizações automáticas), e e-mail
na URL violaria os termos do GA. Links antigos com `?q=` continuam
funcionando: o termo é aproveitado e sai da barra de endereço.

### Origem por assistente de IA e buscador (16/12/2026)

`ref` é a **família** de quem enviou a visita, deduzida do domínio do
referenciador (nunca o endereço): `chatgpt`, `perplexity`, `claude`, `gemini`,
`copilot`, `google`, `bing`, `duckduckgo`, `social`, `outro`; ausente = direto
ou navegação interna. Vale em `landing.viewed`, `entry.viewed`, `play.clicked`,
`blog.post_viewed` (campo `origem`) e em `users.signup_attribution.ref` (gravado
mesmo sem UTM; no painel aparece como origem `<família> / referência`). O
código está em `apps/web/src/lib/attribution.ts`. Limite: apps nativos de IA
e links com `noreferrer` chegam como direto; não há como medir.

No clique na Play, o `referrer` do link passa a levar a origem real
(`utm_source=<utm ou família>`, `utm_medium=ia|organic|referencia|<utm>`,
`utm_content=<página>`); visita sem origem segue `site/<página>`.
