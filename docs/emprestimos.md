# Empréstimo e devolução

Controle **opcional por empresa** (Opções › Empréstimo e devolução,
`settings.trackLoans`) e **do plano Equipe** (`emprestimos.controle`). Nasceu
da solicitação #1025: um almoxarifado que empresta ferramentas e precisa saber
com quem está cada uma. Web desde 22/12/2026; app Android a partir da
**versão 57**.

Desligado, a tela de saída é exatamente a de antes.

## Empréstimo não é entidade

Como o lote, é **atributo da movimentação**, para não existir uma segunda
verdade sobre o estoque:

| Coluna de `stock_movements` | O que guarda |
| --- | --- |
| `loan_to` | quem levou (texto; copiado na devolução) |
| `loan_due_on` | data combinada, opcional (`date`) |
| `loan_movement_id` | na devolução, a saída que está voltando |

- **Emprestar** é uma saída com `loan_to`. **Devolver** é uma entrada com
  `loan_movement_id`. Pendente = saída menos devoluções não estornadas.
- A devolução pode ser parcial e nunca passa do pendente (conferido no servidor).
- Estornar a devolução reabre o empréstimo. Empréstimo que já teve devolução
  não pode ser estornado (409): estorne a devolução antes.
- **Não conta como venda nem compra** nos relatórios, na ficha de clientes e na
  Análise (`TRADE_SQL` em `inventory.service.ts`). Relatório novo que some
  vendas precisa usar o mesmo filtro.
- Item perdido ou quebrado: devolução seguida de saída comum com o motivo. Sem
  um terceiro estado, o saldo continua explicado linha por linha.

## Plano

Criar empréstimo sem assinatura responde 403 `SUBSCRIPTION_REQUIRED`. **Ver e
devolver continuam permitidos** depois do fim da assinatura: o item está na
rua, e prender a baixa deixaria o estoque errado.

## Onde está

- API: `modules/inventory/loans.service.ts`, `returnLoan` em
  `inventory.service.ts`; rotas `/loans`, `/loans/borrowers`,
  `/loans/:movementId/return`.
- Web: `pages/LoansPage.tsx`, `components/stock/LoanFields.tsx`.
- Planilha do histórico: as colunas só aparecem para quem tem uso.
- Testes: `apps/api/tests/inventory/emprestimos-e-caminhoes.test.ts`.
