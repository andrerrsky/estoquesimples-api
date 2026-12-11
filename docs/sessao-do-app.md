# Sessão do app: por que ela caía sozinha

Diagnóstico de 25/11/2026, a partir da solicitação #1012 ("conta está
deslogando e não está sincronizando corretamente") — e do que a auditoria
mostrou depois: **47 quedas, em 38 contas diferentes**, numa base de cerca de
100. Quase todas no app Android.

## O mecanismo

O app guarda um *refresh token*. Quando o access token vence, ele troca o
refresh por um par novo; o antigo é marcado como usado. Se um token já usado
reaparece, a leitura clássica é roubo: quem tem o legítimo é quem usou
primeiro, então a sessão inteira é revogada.

O que faltava nessa leitura é que **a resposta pode nunca ter chegado**. No
celular isso é rotina: a rede oscila, o gateway devolve 504 (houve um
`POST /v1/auth/logout` com 504 às 17:57 do dia 25, no minuto do episódio
relatado). O aparelho então repete a requisição com o mesmo token — que o
servidor já consumiu — e levava 401 `AUTH_TOKEN_REUSE_DETECTED`. O app trata
401 como sessão encerrada, apaga as credenciais e mostra a tela de login.

A web não sofria: `/v1/auth/web/refresh` já passava `reuseGraceSeconds: 20`,
pensado para duas abas renovando juntas. A rota do app, `/v1/auth/refresh`,
não passava nada — e o padrão é zero.

## A correção (servidor, 25/11/2026)

Dentro da janela de graça (60 s no app, 20 s na web), um token já usado
**não** derruba a sessão: `AuthService.rotacionar` emite um par novo e a
resposta sai como 200, como se nada tivesse acontecido. Vale só enquanto o
substituto ainda não foi usado — se foi, o cliente recebeu a resposta e
seguiu, e aí o token velho reaparecendo não é reenvio: é a regra dura de
novo, com revogação.

Fora da janela, nada mudou: token usado de novo encerra a sessão.

Cada recuperação fica na auditoria como `user.token_refresh_recovered`, para
dar para medir quantas sessões foram salvas — e para notar se o número
disparar, que seria sinal de outra coisa.

Por ser servidor, a correção valeu para **toda a base instalada** no mesmo
deploy, sem esperar atualização de app.

## O que o cliente também via

Na mesma solicitação, "não está sincronizando corretamente" era outra coisa:
a sincronização estava em dia (cursor igual ao `change_seq` do servidor,
lag 0). O que incomodava:

- uma operação parada na fila com erro, que mantinha a frase "algumas
  alterações não foram aceitas" na tela Conta e nuvem **sem nenhuma saída** —
  agora há "Tentar enviar de novo" (que sincroniza na hora) e "Descartar
  essas alterações" (que pergunta antes e explica que o dado fica no
  aparelho);
- dois conflitos de preço no mesmo dia, resolvidos a favor do servidor,
  porque a empresa tem dois aparelhos editando os mesmos produtos. Isso é a
  regra funcionando, não defeito.

## Adendo de 11/12/2026: a janela de 60 s era curta

A auditoria seguiu registrando quedas: **86 `user.token_reuse_detected` em 61
contas entre 20/11 e 11/12** (cerca de 4 por dia), contra 27 recuperações.
O reenvio do celular raramente vem em segundos. Quando a resposta da renovação
se perde, a próxima tentativa sai na rodada seguinte do WorkManager (depois do
backoff) ou na próxima abertura do app, horas depois. Cada queda parava a
sincronização daquele aparelho em silêncio (chamados #1018 e #1019).

- **Servidor:** na rota do app, a janela passou a **7 dias**
  (`APP_REUSE_GRACE_SECONDS`), e continua valendo **só com a cadeia intacta**
  (o substituto nunca foi usado, prova de que a resposta não chegou). Duas
  respostas perdidas seguidas também se recuperam. A web segue com 20 s.
  O substituto anterior **continua valendo** depois de uma recuperação: na
  web, o token velho pode vir de outra aba enquanto a primeira usa o
  substituto. Uma primeira versão (#170) apagava esse substituto e derrubava a
  aba legítima. O teste `tests/web` pegou isso, e o #171 desfez.
- **App (v50):** depois de renovar, os tokens são gravados com `commit()`. Com
  `apply()`, o processo morto logo após a renovação voltava com o token velho.

**Outra perda, achada no mesmo chamado:** sair da conta limpa a fila de envio.
Quem saía e entrava para "destravar" perdia o que estava preso (#1018). Desde
a v50, sair com fila pendente pede para sincronizar antes; sair fica como
escolha explícita.

## Adendo de 11/12/2026 (tarde): revisão depois da v50

Uma revisão independente do #170/#171 achou quatro coisas no servidor e uma
no app. Todas corrigidas no mesmo PR, com teste.

- **A cadeia ficava "intacta" para sempre (segurança).** Na recuperação, o
  token reapresentado continuava apontando para o substituto perdido, que
  nunca seria usado. Com 7 dias de janela, quem guardasse o token velho
  geraria ramos novos sem disparar nada. Agora:
  - o token reapresentado passa a apontar para o par novo (`reencadear`);
  - **no aparelho**, o substituto perdido é **superado**: fica marcado como
    usado e apontando para o novo (`superar`). Sobra sempre um ramo vivo só, e
    qualquer token velho que volte depois de o ramo vivo andar é roubo;
  - **na web**, o substituto continua valendo (outra aba), com janela de 20 s.
- **A janela é do tipo de sessão, não da rota.** Só sessões de aparelho que
  não é web têm 7 dias (`devices.platform`). O app manda o aparelho em todo
  login desde a primeira versão; sessão sem aparelho fica com 20 s
  (`WEB_REUSE_GRACE_SECONDS`), mesmo chamando `/v1/auth/refresh`.
- **Token velho de sessão encerrada ou vencida** responde
  `AUTH_SESSION_REVOKED` / `AUTH_TOKEN_EXPIRED`, sem auditar como reuso.
  Antes isso inflava a métrica de quedas.
- **Validade deslizante.** A sessão vencia 60 dias depois do login, mesmo em
  uso diário, e o app deslogava sozinho no 60º dia. Cada renovação agora empurra
  `sessions.expiresAt` para `REFRESH_TOKEN_TTL_DAYS` a partir de agora.
- **App (v51): a fila não fecha quando a sessão cai sozinha.** O
  `signOutLocally` mantém fila e `sync_meta`, mas o portão (`SyncGate`) fechava
  com `!isSignedIn`. Tudo o que se lançava até entrar de novo ia para o SQLite
  sem operação na fila. Como o vínculo continuava no `sync_meta`, entrar na
  mesma empresa não fazia mescla, e aquilo nunca subia. Agora a fila segue
  ligada enquanto houver empresa vinculada (`SyncBootstrap.queueActive`). As
  rodadas esperam o login (`SyncScheduler.podeConversar`), e a tela mostra
  "Sua sessão terminou" em vez do convite a criar conta.

**Decidido em 11/12/2026 (v52): sair da conta mantém a fila.** O dono
escolheu manter. `AccountActivity.discardLocalSession` não apaga mais fila nem
`sync_meta`, e marca a saída como manual (`SessionManager.markManualSignOut`).
A fila continua anotando o que se lança, e entrar de novo na mesma empresa
envia tudo. Custo aceito: se outra pessoa da mesma empresa entrar no aparelho,
o pendente sobe com a autoria dela.
- **Outra empresa:** `selectWorkspace` não esvazia o banco se houver pendente
  da anterior. Avisa ("Há alterações de outra empresa") e oferece "Trocar
  mesmo assim", que faz cópia de segurança e esvazia.
- **Aviso na tela** (`SyncBootstrap.signInNotice`):
  - sessão encerrada sozinha → sempre "Sua sessão terminou";
  - saída manual → "Há lançamentos esperando a nuvem", só se houver pendente.
- **Testado de ponta a ponta** no emulador contra a API local:
  1. produto criado offline;
  2. saída da conta "mesmo assim";
  3. saída de estoque lançada já deslogado;
  4. login de novo: produto e movimentações no servidor, com o saldo certo;
  5. entrar com outra conta e outra empresa bloqueou a troca sem apagar nada.
