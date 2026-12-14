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
/v1/workspaces/:ws/customers/:id`, `GET /v1/workspaces/:ws/reports/customers?period=today|7d|30d|90d|all`,
e `customerId` em `GET .../movements`. Testes: `apps/api/tests/inventory/clientes.test.ts`.
