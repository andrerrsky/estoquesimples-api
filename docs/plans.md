# Planos, limites e por que a nuvem é grátis

Modelo em vigor desde a migration `0013_free_sync` (1º de outubro de 2026).

| | Gratuito (conta) | Equipe (assinatura, chave `basico`) |
| --- | --- | --- |
| Nuvem (`sync.nuvem`) | sim, só o proprietário | sim, toda a equipe |
| Produtos na nuvem (`produtos.sincronizados`) | até **30** vivos (empresas de antes de 02/12/2026: **50**) | sem teto |
| Pessoas na empresa (`equipe.membros`) | só o proprietário | sem teto (ajustável) |
| Aparelhos | sem teto (do próprio dono) | sem teto |
| Análise Avançada (`analise.avancada`) | não (a Versão PRO antiga libera no aparelho) | sim |
| Conferência de estoque | **3 por mês**, completas | ilimitadas, com histórico ([conferencia-de-estoque.md](conferencia-de-estoque.md)) |
| Clientes cadastrados (`clientes.cadastrados`) | **até 5** | **sem limite** ([clientes.md](clientes.md)); ficha, histórico e relatório nos dois |
| Empréstimo e devolução (`emprestimos.controle`) | não | sim ([emprestimos.md](emprestimos.md)); ver e devolver continuam sem assinatura |
| Nome e assinatura de quem retira (`retirada.assinatura`) | não | sim, na web e no app 59+ ([assinatura-na-retirada.md](assinatura-na-retirada.md)); ver continua sem assinatura do plano |
| Caminhões com limite de peso (`veiculos.controle`) | não | sim ([caminhoes.md](caminhoes.md)) |
| Espaço de fotos (`imagens.armazenamento_mb`) | 100 MB | 5.000 MB |
| Identidade visual (`marca.personalizada`) | não | sim ([branding.md](branding.md)) |
| Histórico, relatórios, importação, exportação, backup | tudo igual, no aparelho | |

Os números são linhas de `plan_features` e podem ser alterados no painel
(Planos) sem deploy. O app lê `limits`/`usage` do `GET /entitlement` e mostra
"12 de 50 produtos".

## O que custa de verdade

Dados de texto e números pesam quase nada. O que custa são as **fotos**, e por
isso elas têm cota (`imagens.armazenamento_mb`: 100 MB no gratuito, 5.000 MB
na Equipe, editável em Planos). Cada foto é reduzida a no máximo 1280 px e em
geral fica em 100–250 KB, então 100 MB são algumas centenas de fotos por
empresa. Detalhes em [images.md](images.md). O custo marginal de um usuário
gratuito é Postgres, tráfego JSON e esse espaço de imagens:

- um produto ≈ 1 KB com índices; 50 produtos × 10.000 empresas gratuitas ≈ 0,5 GB;
- movimentações ≈ 0,3 KB; 20/dia × 365 ≈ 2 MB/ano por empresa ativa;
- um ciclo de sincronização típico transfere poucos KB.

No Railway isso é ordem de centavos por empresa por ano. O teto de produtos
serve menos para conter custo e mais para que negócios maiores (que são os
que têm equipe) tenham motivo de assinar; por isso não 10. Se o volume
de movimentações virar problema, o próximo botão é um teto de histórico no
gratuito (retenção), não baixar o teto de produtos.

## Teto de 30 para empresas novas (02/12/2026)

Com 50, o lojista solo quase nunca chegava ao teto, que é o momento de maior
intenção de compra: 24 pessoas bateram nele em 30 dias e 2 assinaram, e 113
das 133 empresas gratuitas tinham menos de 30 produtos. O teto do plano caiu
para **30** (migration 0043), mas **só para empresas criadas dali em diante**:
as que já existiam guardam os 50 em `workspaces.free_products_floor`, para
nenhuma ter a sincronização pausada por uma regra que mudou debaixo dela (19
gratuitas tinham de 30 a 50 produtos). `getEntitlement` usa o maior entre o
limite do plano e esse mínimo; os e-mails `limit_40`/`limit_50` saem a 80% e
a 100% do teto da própria empresa.

## Como o limite se comporta

- **Carga inicial**: o app declara quantos produtos vai mandar; acima do teto
  a API recusa na abertura (403 `PLAN_LIMIT_REACHED`) e confere de novo por
  lote. O app mostra o aviso e nada é enviado pela metade.
- **Envio incremental**: o lote inteiro é aceito ou recusado. Conta como novo
  só o produto que a nuvem não conhece; exclusões no mesmo lote abatem. Nunca
  recusa operação por operação, para não deixar produto meio sincronizado com
  movimentações órfãs. O app guarda tudo na fila, mostra "Sincronização
  pausada" na tela inicial e volta a tentar quando o plano ou o estoque mudar.
- **Equipe**: convidar, aceitar convite e reativar membro exigem
  `equipe.membros`. Se a assinatura acabar, os membros ficam na empresa mas
  só o proprietário sincroniza (403 para os demais, com mensagem explicando).
- Nada é apagado da nuvem nem do aparelho por limite ou por fim de assinatura.

## Onde se assina

| Canal | Provedor | Preço |
| --- | --- | --- |
| App Android | Google Play (produto `assinatura`, base plan `plano-basico`, mensal; `plano-basico-anual`, anual, **ainda não criado no Play Console**) | definido no Play Console |
| Web (`/app/plano`) | Asaas — Pix, boleto ou cartão ([billing-asaas.md](billing-asaas.md)) | `plans.web_price_monthly_cents` / `web_price_yearly_cents`, editáveis no painel (Planos); vazio = não vendido na web |

### O valor de uma compra pela Play

A compra pela Play não grava ciclo nem valor na assinatura: o Google não os
manda em campo próprio. O que sobra é o comprovante guardado em
`subscriptions.raw`, lido por `modules/billing/play-price.ts`:

- **preço cheio**: `lineItems[].autoRenewingPlan.recurringPrice`
  (`units` + `nanos`);
- **oferta de entrada em curso**: só a marca da fase
  (`lineItems[].offerPhase.introductoryPrice`), sem o valor — ele vem do
  plano (`google_offer_price_cents` / `google_offer_cycles`, em Painel ›
  Planos);
- **periodicidade**: deduzida de quanto falta até `expiryTime`. `startTime` é
  o início da assinatura inteira, não do período em curso, por isso não serve
  depois da primeira renovação.

Quem depende disso: relatório financeiro, conversão offline do Google Ads e o
aviso por e-mail aos administradores de assinatura nova ou reativada
(`modules/billing/subscription-alerts.ts`), que mostra plano, ciclo, valor da
oferta, preço cheio e número do pedido no Google.

A assinatura é da empresa e vale nos dois clientes, qualquer que seja o
canal. Na web valem os mesmos limites: o teto de produtos é conferido a cada
cadastro ou importação (403 `PLAN_LIMIT_REACHED`) e, sem o recurso de equipe,
só o proprietário usa o estoque na nuvem (os demais veem a explicação em vez
do estoque).

**Duas empresas, uma conta Google.** A Google Play aceita uma só assinatura
do produto por conta Google. Quem assinou a primeira empresa pela Play assina
a segunda pela web (Asaas); o app, desde a v46, explica isso e abre a web já
na empresa certa. Cada empresa continua com a sua assinatura.
