# Clientes

Lançado em 14/12/2026 (web e app Android 54), a partir da solicitação de
suporte #1023 ("cadastrar clientes para ver as saídas por cliente").

## O que é

- **Cadastro**: nome (obrigatório), telefone, e-mail, CPF/CNPJ e observação.
  Nomes repetidos são permitidos (duas "Maria" existem).
- **Cliente na saída**: campo opcional no diálogo de saída. **Só aparece
  quando a empresa tem ao menos um cliente** — quem não usa o recurso não vê
  nada diferente. Dá para cadastrar ali mesmo.
- **Ficha**: compras, unidades, valor, valor médio, última compra, o que mais
  leva e o histórico; atalhos para ligar e WhatsApp.
- **Relatório** (web: Relatórios › Clientes; app: Relatórios › Relatório de
  clientes): vendas, unidades, valor, % das vendas com cliente, quem compra
  mais (10), quem compra menos (5, só com mais de 10 compradores), quem não
  comprou no período, gráfico diário (web).
- **Histórico**: o nome do cliente aparece na linha; na web há filtro
  `?cliente=`; no app a busca também acha pelo cliente.

## Plano

`plan_features.clientes.cadastrados`: gratuito **5**, Equipe **sem limite**
(editável em Painel › Planos). O teto vale no **cadastro** (POST REST e telas
dos dois clientes). **Não** é aplicado no push de sincronização: um aparelho
offline nunca pode ter a venda recusada por causa de cliente. Histórico e
relatório funcionam nos dois planos.

## Como é guardado

- Tabela `customers` (migração 0044), com RLS e `change_seq`, sincronizada
  como a entidade `cliente` (`cliente:upsert` exige `movimentacoes.saida`;
  `cliente:delete` exige `produtos.excluir`). Exclusão é suave.
- `stock_movements` ganhou `customer_id`, `customer_name` (cópia do nome) e
  `unit_value` (preço do produto no momento). **Sem FK** para `customers`: a
  fila do aparelho pode entregar a venda antes do cliente. A cópia do nome
  mantém o histórico depois de o cliente ser excluído; editar o nome atualiza
  a cópia.
- Estorno copia cliente e preço da movimentação original.
- **Compra** = saída/venda não estornada. Valor = quantidade × coalesce(preço
  guardado na saída, preço atual do produto).
- Apps antigos ignoram a entidade `cliente` no pull (sem troca de protocolo).

## App Android

`LocalDb` v12 (tabela `customers` com `pending`, colunas novas em
`EstoqueHistorico`), `CustomerRepository` (cadastro, fila, aplicação remota,
relatório), `CustomerReport` (contas testadas), telas `CustomersActivity`,
`CustomerDetailActivity`, `CustomerReportActivity`, campo `ClienteNaSaida`.
Cliente cadastrado sem sincronização fica com `pending=1` e sobe no começo da
próxima rodada (`SyncEngine.run`).

## API

`GET/POST /v1/workspaces/:ws/customers`, `GET/PATCH/DELETE
/v1/workspaces/:ws/customers/:id`, `GET /v1/workspaces/:ws/reports/customers`,
e `customerId` em `GET .../movements`. Testes: `apps/api/tests/inventory/clientes.test.ts`.

## Período (v55)

A ficha do cliente, o relatório de clientes e o resumo dos Relatórios aceitam
o mesmo período (`apps/api/src/modules/inventory/period.ts`):

- `period=today|7d|30d|90d|year|lastYear|all` — os quatro primeiros são
  janelas móveis (agora − N dias), como antes; `year` é desde 1º de janeiro,
  `lastYear` o ano anterior inteiro.
- `from=AAAA-MM-DD&to=AAAA-MM-DD` — dias inteiros no fuso da loja
  (America/Sao_Paulo), ambos inclusivos. Quando vem data, ela manda sobre
  `period`; datas trocadas valem como o mesmo intervalo.
- A resposta traz `range: { period, from, to }` em dias, para a tela desenhar
  o gráfico (dia até 31 dias, semana até 120, mês acima; no máximo o último
  ano do período).
- Na ficha, compras, unidades, valor e produtos são do período; primeira e
  última compra são de sempre, e `lifetimePurchases` diz se o vazio é do
  período ou do cliente.
- "Sumiram" = comprou antes do início do período e nada dentro dele.

Na web o período vive na URL (`periodo=7d|30d|90d|ano|ano-passado|all|today`,
ou `de`/`ate`), e o "Ver no Histórico" da ficha leva as mesmas datas. No app
(v55) o mesmo conjunto de atalhos fica numa fila de chips, com "Datas" para
escolher início e fim.

## Uso interno (29/12/2026; web e app 61)

Pedido da solicitação #1025: um almoxarifado de construtora entrega material
à própria equipe e queria cadastrar **funcionários**, sem "cliente" nem
"compra" nas telas.

- **É vocabulário, não cadastro novo.** `workspaces.settings.internalUse`
  (Opções na web, Configurações no app) troca "cliente" por "funcionário" e
  "compra"/"venda" por "retirada" no menu, na saída, na ficha, no histórico,
  no relatório e na coluna da planilha do histórico. Tabela, rotas
  (`/app/clientes`, `/customers`), totais e o teto de 5 são os mesmos. Por
  isso liga e desliga sem converter nem perder nada.
- **Nos dois planos**, desligado por padrão. No app também funciona sem conta
  (`CompanyOptions.worksWithoutAccount`, como o lote).
- **Um nome só na saída.** Com "Assinatura na retirada" ligada e funcionários
  cadastrados, o campo livre "Quem está retirando" some: o funcionário
  escolhido vai como `customerId` **e** como `takenBy`. O histórico não repete
  o nome quando os dois são iguais. No empréstimo o campo continua livre, com
  os funcionários entre as sugestões.
- **Onde estão as palavras**: `apps/web/src/lib/people-words.ts` e
  `Palavras.java`. Texto novo sobre clientes passa por lá, senão aparece
  "cliente" para quem usa a opção. Páginas de venda e plano não mudam.
- Evento: `options.internal_use`.
