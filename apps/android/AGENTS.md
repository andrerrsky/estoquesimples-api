# AGENTS.md — app Android do Estoque Simples

Contexto para quem for mexer neste código. O app mora em `apps/android` do
monorepo; o contexto completo do sistema (API, regras de negócio, aplicação
web, painel administrativo, analytics) está no [AGENTS.md da raiz](../../AGENTS.md).
Este arquivo cobre o que é específico do aplicativo.

O app é um projeto Gradle independente: não participa dos workspaces npm e
não entra no deploy do Railway. Para trabalhar nele, abra `apps/android` no
Android Studio ou rode `./gradlew :app:assembleDebug` nesta pasta
(`local.properties` com `sdk.dir` não é versionado).

## O que é

App Android de controle de estoque, **offline-first**: tudo é gravado no
SQLite do aparelho (`data/LocalDb.java`, banco `estoque`) e a nuvem é uma
camada opcional para quem cria conta. O app precisa continuar funcionando por
completo com a API fora do ar. A mesma conta abre a aplicação web
(estoquesimples.com.br), que trabalha direto sobre os dados da nuvem: o que
é feito lá chega ao aparelho na sincronização seguinte, pelas mesmas regras
de conflito.

- Pacote `br.com.gameloop.estoquesimples`, `versionCode 42`, minSdk 24,
  targetSdk 36, Java 17 (sem Kotlin, sem Compose), UI em XML com ViewBinding,
  Material Components 1.13 (tema `CustomActionBarTheme`, só claro).
- API: `https://api.estoquesimples.com.br` (`API_BASE_URL` em
  `app/build.gradle`), cliente próprio sobre `HttpURLConnection`
  (`sync/ApiClient.java`), `PUT` no lugar de `PATCH`, cabeçalhos
  `X-Sync-Protocol: 1`, `X-App-Version`, `Idempotency-Key`.
- Sessão em `EncryptedSharedPreferences` (`sync/SessionManager.java`).
- Billing: Play Billing 8, assinatura `assinatura` / base plan `plano-basico`
  (`billing/PlayBilling.java`), exibida como **plano Equipe**; produto legado
  `pro` (Versão PRO antiga: só recursos premium no aparelho).
- Planos (desde 1º/10/2026): a nuvem é **grátis com conta** — só o
  proprietário sincroniza, até o teto de produtos (`limits.products`, hoje 50)
  que a API informa em `GET /entitlement`. O plano Equipe libera equipe,
  produtos sem teto e Análise Avançada. `EntitlementManager` separa
  `canSync()` (nuvem), `isPaid()` (assinatura), `teamEnabled()`,
  `productLimit()/productsUsed()`. `PLAN_LIMIT_REACHED` e
  `SUBSCRIPTION_REQUIRED` (403) pausam a fila sem perder nada; o worker grava
  `SyncMeta.BLOQUEIO_PLANO` e a tela inicial mostra o aviso com atalho ao
  plano. Convidar na Equipe passa pelo `teamEnabled()` antes do servidor.

## Identidade visual (fonte: `res/values/colors.xml`, `dimens.xml`, `styles.xml`)

Marca `#1C679D` (escura `#15537E`), fundo `#F4F7FA`, cartões brancos com
borda `#E3E8EE` e raio 14dp, texto `#1A2330` / secundário `#5C6B7A`, sucesso
`#1B7A3D`, aviso `#E65100`, erro `#C62828`. Sem elevação. Bottom nav azul com
cinco abas (Início, Novo, Histórico, Relatórios, Imp/Exp). O painel
administrativo e a aplicação web usam estes mesmos tokens, copiados em
`packages/design/tokens.css` — mudou aqui, mude lá.

## Modelo local

- `Estoque` (produtos): `uuid`, `name`, `amount`/`value`/`min_stock`
  **armazenados como texto** (podem ter vírgula; use `data/Quantities.java`),
  `deleted_at`, `rev`.
- `EstoqueHistorico` (movimentações): `uuid`, `product_uuid`, `change_type`
  (`entrada`, `saida`, `ajuste`, `cadastro`, `importacao`, `edicao`,
  `cancelamento`; legados `venda`/`compra`), `quantity` **sem sinal** (a
  direção vem do tipo; `SIGNED_QUANTITY_SQL` em `data/MovementRepository.java`),
  `reverses_uuid` para cancelamentos, e `batch_code` / `manufactured_on` /
  `expires_on` (lote da entrada; datas como texto `YYYY-MM-DD`, porque
  validade é dia de calendário). Não há tabela de lotes: o saldo de cada um
  sai de uma conta FEFO (`data/BatchRepository.java`, testada).
- `sync_outbox` / `sync_meta`: fila de operações e cursor. No fio
  (`data/SyncPayloads.java`) a quantidade vai **com sinal**.

## Regras que não se quebram

1. Nunca apagar dado local por causa de resposta da API; desligar a sync só
   pausa o envio. A única exceção é a troca de empresa, por escolha de quem
   usa (ver "Troca de empresa" abaixo).
2. Movimentação é imutável; erro se corrige com `cancelamento` compensatório.
3. Direito de sincronizar (e o teto de produtos) vem de `GET /entitlement` e
   vale offline até `offlineValidUntil`; o app não decide sozinho.
4. Códigos de erro da API são contrato (`error.code`); nunca decidir pelo
   texto da mensagem. `426` = atualizar o app; `SYNC_RESYNC_REQUIRED` =
   recarregar do servidor.

## Troca de empresa (v45)

O aparelho guarda um banco só, de uma empresa. `sync/WorkspaceSwitch` guarda a
empresa dona desses dados em preferências próprias (`empresa_do_aparelho`),
que sair da conta não apaga, ao contrário do `sync_meta`. Antes, sair e entrar
em outra empresa mandava o estoque da primeira para a segunda, pela carga
inicial ou pelo `LocalMerge`.

- Ao escolher uma empresa (`AccountActivity.selectWorkspace`), se os dados
  daqui são de outra, o banco é copiado (`LocalBackup`, motivo
  `troca-de-empresa`) e esvaziado. A empresa nova chega da nuvem, e a anterior
  fica intacta lá. Sem cópia, nada é apagado.
- Aparelho sem dono conhecido (nunca sincronizou) continua levando o que tem
  para a primeira empresa, como antes.
- "Trocar de empresa" fica em Conta e nuvem e no menu da tela inicial, que
  mostra a empresa atual como subtítulo. A troca é bloqueada enquanto houver
  operação na fila (pendente ou recusada) ou carga inicial incompleta, e
  oferece "Sincronizar agora".

## Documentos legais e assinatura do app

- **Termos e Política**: a fonte é `packages/legal` (raiz do monorepo),
  compartilhada com a aplicação web. Os arquivos em
  `app/src/main/assets/legal/` são **cópia**: não edite aqui. Altere em
  `packages/legal` e rode `npm run legal:sync` na raiz (o CI reprova cópia
  defasada com `npm run legal:check`).
- **Chave de assinatura**: `signing/key.jks` é a única chave versionada
  (repositório privado). Senhas ficam fora do repositório; ver
  [signing/README.md](signing/README.md). Não há `signingConfig` no Gradle: o
  `.aab` é assinado pelo assistente do Android Studio.
- **Assinatura do plano**: no app a compra é sempre pela Google Play. A
  empresa também pode ter assinado pela web (Asaas); para o app não muda
  nada — `GET /entitlement` devolve o mesmo retrato, qualquer que seja o
  provedor. Não ofereça gerenciar pela Play uma assinatura que não veio dela.
  A Play aceita **uma** assinatura do produto por conta Google: quem já
  assina uma empresa pela Play e tenta a segunda recebe erro 5 do Billing.
  Desde a v46 o app confere antes (`PlayBilling.findSubscriptionOfOtherWorkspace`,
  pelo `obfuscatedAccountId` = SHA-256 da empresa) e leva a assinar pela web,
  já na empresa certa (`WebHandoff`).

## Integrações com a API

- **Analytics (implementado)**: pacote `analytics/` — `Analytics.track(context,
  nome, props)` grava na fila local (`analytics.db`, separado do banco do
  estoque para não ser sobrescrito por restauração/importação),
  `AnalyticsWorker` envia lotes de até 200 para `POST /v1/analytics/events`
  (com Bearer quando há sessão), `AnalyticsScheduler` agenda o envio (1 min
  após o evento, e a cada 6 h). `BaseActivity.onResume` emite `screen.viewed`;
  `MainActivity.onCreate` emite `app.opened`. Os demais pontos (produto,
  movimentação, estorno, edição em massa, busca, filtro, relatório, análise,
  importação/exportação, backup, paywall com `trigger`, compra, notificação)
  estão anotados com `Analytics.track(...)` junto da ação. Catálogo e regras
  de privacidade: [docs/analytics.md](../../docs/analytics.md). O Firebase
  Analytics continua só com os eventos automáticos; o painel lê estes.
- **Push (implementado)**: pacote `push/` — `PushRegistrar.register(context)`
  pede o token ao Firebase e envia a `PUT /v1/push/tokens` (chamado em
  `MainActivity.onCreate`, em `onNewToken` e após login/cadastro em
  `AccountService`); `PushEvents.report(context, campaignId, evento)` manda
  `delivered`/`opened` a `POST /v1/push/events`. As campanhas do painel chegam
  como mensagens só de dados (`type=campaign`, `campaignId`, `title`, `body`,
  `screen?`, `url?`); `EstoqueFirebaseMessagingService` monta a notificação e
  reporta a entrega; `MainActivity.handlePushIntent` reporta a abertura e
  abre a tela/link pedidos (`pushScreenTarget`). Contrato em
  [docs/push.md](../../docs/push.md).
- **Suporte pelo app (implementado)**: `SupportActivity` (lista; chega-se
  pela Central de ajuda e pelo botão "Falar com o suporte" na tela Sobre),
  `SupportNewActivity` (categoria em chips, assunto, mensagem; nome/e-mail
  opcionais só sem conta) e `SupportTicketActivity` (conversa, responder,
  marcar como resolvida). `sync/SupportClient` fala com `/v1/support` com
  ou sem Bearer, sempre com o `installId`, e envia `deviceInfo()` +
  `diagnostics()` (lê SyncMeta/Outbox/Diagnostics — fora da main thread).
  A resposta do painel chega como push `type=support` com `ticketId`:
  `EstoqueFirebaseMessagingService` põe `EXTRA_TICKET_ID` no Intent e
  `MainActivity.handlePushIntent` abre a conversa. Contrato em
  [docs/support.md](../../docs/support.md). O e-mail de contato não é mais
  oferecido na tela Sobre.
- **Central de ajuda (implementado)**: `HelpActivity` — perguntas
  frequentes com busca, lidas de `app/src/main/assets/help/faq.json`, por
  isso abre sem internet. O arquivo é **cópia** de `packages/help/faq.json`
  (raiz do monorepo, o mesmo da web e do painel): não edite aqui; altere lá
  e rode `npm run help:sync` na raiz. O pacote `help/` espelha em Java as
  regras de `packages/help/index.ts` — `HelpSearch` (busca sem acento, todas
  as palavras, pergunta > palavra-chave > resposta), `HelpMarkup`/`HelpSpans`
  ("• " é item de lista, `**texto**` é negrito) e `HelpContent` (artigo com
  `platforms` sem `android` fica de fora); mudou lá, mude aqui
  (`HelpSearchTest`). Entradas: menu ⋮ "Ajuda e suporte" (`AppMenu` e
  `MainActivity`), cartão "Perguntas frequentes" no topo de `SupportActivity`
  e botão "Central de ajuda" na tela Sobre; `HelpActivity.open(context,
  articleId)` abre já no artigo. O suporte fica a um toque no rodapé da
  lista ("Falar com o suporte" → `SupportNewActivity`, "Minhas solicitações"
  → `SupportActivity`); o push `type=support` continua abrindo a conversa
  direto. Eventos: `help.article_opened` (`article` = id do artigo) e
  `help.searched` (`results`; uma vez por busca, 1 s depois da última tecla,
  nunca com o texto digitado).

## Clientes (versão 54, dezembro de 2026)

- **Clientes** (`CustomersActivity`, menu ⋮), ficha (`CustomerDetailActivity`)
  e **Relatório de clientes** (`CustomerReportActivity`, cartão nos
  Relatórios). O campo **Cliente** da saída (`ClienteNaSaida`) só aparece
  com ao menos um cliente cadastrado. Cadastros feitos sem sincronização
  ficam `pending=1` e entram na fila no começo de `SyncEngine.run`. Teto do
  gratuito em `EntitlementManager.customerLimit()` (5 sem retrato). Detalhes
  em [docs/clientes.md](../../docs/clientes.md).
- Texto de tela sobre cliente ou compra passa por `Palavras` (com "Uso interno"
  ligado vira funcionário e retirada); nunca escreva "cliente" fixo.
- **Período (v55)**: ficha e relatório têm a faixa `PeriodChips` (7/30/90
  dias, este ano, ano passado, tudo e "Datas…", que abre o
  `MaterialDatePicker` de intervalo). As contas do intervalo ficam em
  `data/Periodo` (pura, testada em `PeriodoTest`): [desde, ate] inclusivo, no
  fuso do aparelho. A ficha abre em "Tudo" e recorta as compras na memória;
  "cliente desde" e "última compra" são sempre da vida toda. O relatório abre
  em "30 dias"; "Sem comprar neste período" = comprou antes do início e nada
  dentro (`CustomerReport.inactive`). O tema do app é `…Bridge` e não traz o
  tema do calendário em tela cheia: o seletor recebe
  `ThemeOverlay_MaterialComponents_MaterialCalendar_Fullscreen` explícito —
  sem isso, abre e derruba o app.
- Espaçamento das telas de clientes num lugar só (`CustomerUi`): 16 dp dentro
  dos cartões, 12 entre blocos, 8 entre itens e entre título de seção e
  conteúdo, 24 antes de cada seção, 16 acima de botões.

## Telas de novembro de 2026

- **Validades** (`ExpiryActivity`, menu ⋮): lotes em estoque, o que vence
  primeiro na frente. O item do menu só aparece com o recurso ligado
  (`sync/CompanyOptions`, que lê e grava `settings.trackBatches` da empresa e
  cai para a escolha local sem conta). Entradas pedem lote, fabricação e
  validade; o estorno copia o lote da original
  ([docs/lote-e-validade.md](../../docs/lote-e-validade.md)).
- **Novidades do app** (`WhatsNewActivity`, menu ⋮): o que mudou em cada
  versão, de `assets/changelog/releases.json` (fonte em
  `packages/changelog`, sincronizada por `npm run changelog:sync`). A versão
  instalada ganha o selo "você está aqui".
- **Aviso de versão nova**: faixa na tela inicial quando
  `latestVersionCode` do `/v1/config` passa do `versionCode` instalado
  (`RemoteConfig.hasNewerVersion`). Dispensável, e a dispensa guarda o número
  da versão ([docs/novidades-do-app.md](../../docs/novidades-do-app.md)).
- No menu, **"Dicas e novidades" virou "Blog"**: é o que a tela sempre foi.
- **Aviso de estoque local** (`MainActivity.updateCloudBanner`): cartão na
  lista para quem usa sem conta e tem 5 produtos ou mais (ou acabou de
  cadastrar o primeiro, no experimento `AccountPrompt`). Desde a v47 o
  silêncio depois de fechar cresce a cada fechamento — 3, 7, 15 e depois 30
  dias (`CloudBannerSchedule`, testada) — e nunca some de vez. Em novembro,
  31% dos aparelhos que o viram tocaram nele; o push com a mesma mensagem
  quase não era aberto.

## Fotos dos produtos

Pacote `photos/`; contrato da nuvem em `apps/api/src/modules/images`. A foto
de um produto é identificada por `photoHash` (SHA-256 da imagem **guardada no
servidor**, sempre WebP).

- **Estado local** (`Estoque`, schema v7): `photo` (caminho local, como
  sempre), `photo_hash` (nulo com `photo` preenchida = **ainda precisa subir**;
  preenchido = o arquivo corresponde a essa imagem da nuvem) e
  `photo_base_hash` (hash que a nuvem tinha quando a foto local foi trocada;
  vira o `previous.photoHash` do envio). Decisões puras em `PhotoRules`
  (testadas); fotos antigas ficam com hash nulo e sobem no próximo ciclo.
- **Captura** (`ImageOptimizer`, fora da thread principal): `inSampleSize` +
  escala exata, EXIF aplicado e descartado, lado maior 1280 px, nunca amplia,
  WebP (`WEBP_LOSSY` na API 30+) qualidade 80→70→60 e depois dimensões ×0.85
  até 250 KB. `AddActivity`/`EditActivity` guardam o arquivo otimizado
  (`es_<ts>_<rand>.webp`); se falhar, cai na cópia simples. Fotos antigas (JPEG
  grande, `content://`) são otimizadas em memória só no envio.
- **Ciclo** (`SyncWorker`): depois da carga inicial e **antes** do envio da
  fila, `PhotoSync.uploadPending()` faz `PUT /images` (até 20 por rodada) e,
  com o hash, `ProductRepository.markPhotoUploaded` grava `photo_hash`, sobe o
  `rev` e enfileira um upsert normal com `photoHash` + `previous`. Depois da
  leitura, `PhotoSync.downloadMissing()` baixa (até 20) tudo com `photo_hash`
  e arquivo ausente. Foto nunca derruba o sync do estoque: erro de foto só
  encerra a etapa de fotos.
- **Payload** (`PhotoPayloads`): `photoHash` **ausente** = não mexi na foto
  (toda edição comum); `null` = remover; hash = definir. Só vai quando o
  `previous` traz `photoHash`; a compactação da fila preserva isso
  (`carryOver`). Remover foto na `EditActivity` (botão "Remover foto") envia
  `null` direto, sem upload.
- **Pull** (`RemoteChanges.applyPhoto`): mesmo hash = nada; foto local ainda
  não enviada = mantém (resolve pelo envio; conflito de `photoHash` é
  server-wins); hash novo = grava `photo_hash` e `photo = <pasta>/<hash>.webp`
  (baixa depois, fora da transação, confere o SHA-256, grava em `.tmp` e
  renomeia); servidor sem foto + foto local sincronizada = remove a
  referência. Arquivo substituído só é apagado se nenhum produto o usa e se
  está na pasta do app. `photo_hash` com arquivo ausente é o marcador de
  "baixar de novo".
- **Erros**: 413/415/422 = permanente para aquele arquivo (marcador
  `foto_ignorar:<uuid>` até o arquivo mudar); 403 de cota
  (`PLAN_LIMIT_REACHED`), permissão, rede, 429/5xx = a foto fica no aparelho e
  tenta de novo na próxima rodada. Cota/permissão geram o aviso discreto
  `SyncMeta.FOTOS_AVISO` no status da tela de conta (não pausa o estoque). 404
  no download adia a imagem por 1 h.
- **Backup/importação**: o `.db` leva `photo_hash` junto; JSON portátil e CSV
  não levam foto. Foto restaurada sem hash conhecido = "precisa subir".
- Limites: 2 MiB por upload (a API recusa mais), 1280 px, 250 KB alvo.

## Identidade visual da empresa

Camada de tema, nunca layout (docs/branding.md). A API manda `entitlement.branding`; `EntitlementManager` o guarda em `branding/BrandStore` (mesma validade offline do plano) e baixa o logotipo (`BrandLogo`). `BaseActivity.onCreate` chama `BrandApplier.apply` **antes** de inflar: no Android 11+ troca os `@color/…` por sobreposição de recursos (`ColorResourcesOverride`); abaixo disso só barras, destaques e logotipo. Regras para quem mexer em telas:
- cor de marca em layout/drawable: use `@color/color_brand` (fundos/ícones) ou `@color/color_accent` (texto em destaque) — nunca um hex literal;
- cor lida em código fora de Activity (notificação, serviço) ou via `getApplicationContext()`: `BrandStore.color(context, R.color.x)`, porque o contexto da aplicação não recebe a sobreposição;
- não crie variações de tela por empresa; a edição da marca é na web.
- a sobreposição de recursos vem com `ThemeOverlay.Material3.PersonalizedColors`, que deixa texto, dicas e controles brancos; `BrandApplier` reaplica o tema da tela logo depois (v49, chamado #1019). Ao testar uma tela com marca, digite num campo: texto invisível é sinal de que esse passo se perdeu.

**Sessão e saída (v50):** `SessionManager.storeTokens` grava com `commit()` (o servidor já consumiu o token anterior; perder a gravação derruba a sessão). `AccountActivity.confirmLogout` não deixa sair com fila pendente sem antes oferecer "Sincronizar agora": sair limpa a fila, e essas alterações nunca mais sobem (chamado #1018). Ver docs/sessao-do-app.md.

**Fila em qualquer tela (v62):** toda `BaseActivity` chama `SyncBootstrap.prepararFila`, que registra em `SyncGate` quem decide se a fila está ligada; a primeira gravação pergunta, sem rede. Antes a decisão só saía da `MainActivity` e depois de falar com o servidor: se o Android encerrasse o app e restaurasse só a tela de cima, o que fosse gravado ali não entrava na fila, e sobrava apenas a conferência de saldo para repor.

**Fila sem sessão (v51):** quando a sessão termina sozinha (`signOutLocally`), a fila continua anotando enquanto houver empresa vinculada no `sync_meta` (`SyncBootstrap.queueActive`, usado pelo bootstrap e pelo worker). Sem sessão não há rodada (`SyncScheduler.podeConversar`). A barra e a lista mostram "Sua sessão terminou" (`SyncBootstrap.awaitingSignIn`). Nunca volte a fechar o portão só por `!isSignedIn`: o que se lança nesse intervalo nunca chegaria à nuvem.

**Sair mantém a fila (v52):** `discardLocalSession` não apaga fila nem `sync_meta` (decisão do dono, 11/12/2026) e marca `markManualSignOut`. Quem esvazia o banco é só a troca de empresa (`selectWorkspace` → `WorkspaceSwitch`), que pergunta antes se houver pendente da anterior. Aviso na tela por `SyncBootstrap.signInNotice`. Ao testar no emulador, não leia o banco com `sqlite3` com o app aberto: o CLI pode apagar o `-wal` em uso e o app passa a gravar num arquivo desligado do disco. Use `am force-stop` antes.

**Esqueci minha senha (v53):** botão na tela de entrada (`AccountActivity.promptForgotPassword`). Pede `/v1/auth/forgot-password` e abre um diálogo para colar o código e criar a senha nova (`/v1/auth/reset-password`); depois entra sozinho e limpa a senha lembrada. Até a v52 o app não tinha como recuperar a senha (chamado #1021). Cada pedido novo invalida o código anterior.

## Empréstimos e caminhões (versão 57, dezembro de 2026)

- Dois controles opcionais do plano Equipe, em **Configurações**
  (`CompanyOptions`, `settings.trackLoans` e `settings.trackVehicles`).
  Desligados, a saída e o menu ⋮ ficam como antes. Regras de negócio em
  [docs/emprestimos.md](../../docs/emprestimos.md) e
  [docs/caminhoes.md](../../docs/caminhoes.md).
- Banco local na **versão 13** (só acréscimos). Quem atualiza já tinha passado
  o cursor por dados que a versão antiga ignorava; por isso a migração marca
  `releitura_cursor` e o `SyncEngine` relê uma vez, sem mexer no cursor
  principal. Entidade ou campo novo na sincronização precisa do mesmo cuidado.
- Telas `LoansActivity`, `VehiclesActivity` e `VehicleDetailActivity`; na saída,
  `EmprestimoNaSaida` e `CaminhaoNaSaida`. Regra pura em `Loan` e
  `VehicleLoad`, com teste.
- Campo numérico que reabre preenchido usa `VehicleLoad.editable`, nunca
  `formatQuantity`: o ponto de milhar é relido como decimal ("8.950" → 8,95).

## Assinatura na retirada (versão 59, dezembro de 2026)

- Opcional, do plano Equipe (`CompanyOptions.canSign`, `settings.trackSignatures`,
  recurso `retirada.assinatura`). Regras em
  [docs/assinatura-na-retirada.md](../../docs/assinatura-na-retirada.md).
- `MovementColumns.EXTRAS` não traz o desenho, de propósito: um histórico grande
  levaria megabytes para a memória. Só quem monta o envio usa
  `EXTRAS_WITH_SIGNATURE`.
- O estorno copia o nome, nunca a assinatura (`withoutSignature`).

## Telas, formulários e falhas (v62)

Use estas peças em vez de resolver em cada tela:

- **`Carga`**: leitura do banco fora da thread da tela, com "Carregando…", erro e "Tentar de novo". Um pedido novo invalida o anterior; crie uma por assunto (duas leituras na mesma `Carga` se cancelam).
- **`Operacao`** (campo `static`): trabalho que muda dados ou gera arquivo e precisa terminar mesmo que a tela gire. Ligue com `acompanhar` no fim do `onCreate`, depois de restaurar o estado: um resultado que esperava é entregue ali mesmo.
- **`EmPartes`**: lista longa com campos em cada linha, montada conforme a pessoa rola. Salvar e filtrar leem a lista em memória, nunca as views.
- **`FormularioEmDialogo.proteger`**: todo diálogo com campos. Toque fora não fecha e Voltar pergunta antes de descartar. `DialogoEnvio` já inclui.
- **`ChaveDeEnvio`** e `RepeticaoDeRede`: POST que cria algo leva um id fixo; sem ele, só repete sozinho o que ainda não saiu do aparelho.
- **`configChanges`** no manifesto: só telas com formulário em diálogo e sem layout próprio de paisagem.
- **`SplashActivity`** abre com a última configuração guardada, sem esperar o servidor; só um aparelho já bloqueado aguarda até 3,5 s. Uma versão recém-bloqueada pode valer só na abertura seguinte.
