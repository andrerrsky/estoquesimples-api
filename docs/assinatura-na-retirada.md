# Nome e assinatura de quem retira

Controle **opcional por empresa** (Opções › Assinatura na retirada,
`settings.trackSignatures`) e **do plano Equipe** (`retirada.assinatura`).
Segunda parte da solicitação #1025: o almoxarifado quer saber quem levou o
material de consumo e ter a assinatura de quem pegou a ferramenta. Só na web
desde 28/12/2026; o app Android ainda não pede nem mostra.

Desligado, a tela de saída é exatamente a de antes.

## Como é guardado

| Onde | O que |
| --- | --- |
| `stock_movements.taken_by` | quem retirou o que **não volta** (texto) |
| `stock_movements.loan_to` | no empréstimo, o nome já existente; não se pergunta duas vezes |
| `movement_signatures` | os traços, um registro por saída |

- **Traços, não imagem.** `[[x, y, x, y, ...], ...]` num quadro de 600 x 240.
  São poucos KB, entram na **mesma transação** da saída (ou ficam as duas, ou
  nenhuma) e não há arquivo enviado por terceiros para validar ou servir.
- **Não muda depois.** `app_user` não tem `UPDATE` na tabela, e reenviar o
  mesmo id não acrescenta assinatura a uma saída antiga. Errou, estorna. O
  estorno copia o nome, não a assinatura.
- Nome e assinatura são opcionais em cada saída; assinatura sem nome é
  recusada (400).
- Não é biometria nem assinatura com certificado: não guardamos tempo nem
  pressão do traço. Os textos públicos dizem isso; não prometer valor legal.

## Plano

Criar com nome ou assinatura sem o plano responde 403 `SUBSCRIPTION_REQUIRED`.
**Ver continua permitido** depois do fim da assinatura do plano.

## Onde está

- API: `createMovement` e `getSignature` em `inventory.service.ts`;
  `GET /movements/:id/signature`. As listas levam só `signed`.
- Web: `components/stock/Signature.tsx`, `lib/signature.ts`,
  `MovementDialog.tsx`; aparece no Histórico, na ficha do produto e em
  Empréstimos. A busca do Histórico também acha pelo nome.
- Planilha do histórico: "Retirado por" e "Assinado", só para quem usa.
- Extração completa (JSON): leva `takenBy`, não leva o desenho.
- Testes: `apps/api/tests/inventory/assinatura-na-retirada.test.ts` e
  `apps/web/tests/signature.test.ts`.

## Limite conhecido

A saída é por produto: quem leva cinco itens assina cinco vezes.
