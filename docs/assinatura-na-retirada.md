# Nome e assinatura de quem retira

Controle **opcional por empresa** (Opções › Assinatura na retirada,
`settings.trackSignatures`) e **do plano Equipe** (`retirada.assinatura`).
Segunda parte da solicitação #1025: o almoxarifado quer saber quem levou o
material de consumo e ter a assinatura de quem pegou a ferramenta. Na web
desde 28/12/2026; no app Android, a partir da versão 59.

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
- Sincronização: `takenBy` e `signature` vão no payload da movimentação
  (`sync.schemas.ts`), e é `registrarMovimento` que grava, também para a web.
  Desenho fora do formato é descartado sem recusar a saída, para não prender a
  fila do aparelho. A leitura leva só `signed`; o desenho é buscado ao abrir.
- App: `data/Signature.java` (regra pura), `SignatureView`,
  `AssinaturaNaSaida` e `AssinaturaDialog`. Banco local na versão 14
  (`taken_by`, `signed`, `signature`), com releitura única ao atualizar. O
  lote de envio é cortado também por tamanho (`OutboxRepository.MAX_BATCH_CHARS`).
- Planilha do histórico: "Retirado por" e "Assinado", só para quem usa.
- Extração completa (JSON) e cópia feita no app: levam `takenBy`, não levam o desenho.
- Testes: `apps/api/tests/inventory/assinatura-na-retirada.test.ts` 
  `apps/web/tests/signature.test.ts` e `SignatureTest.java`.

## Limite conhecido

A saída é por produto: quem leva cinco itens assina cinco vezes.

## Com "Uso interno" ligado

Quem retira é o funcionário escolhido na saída, e o campo livre some. Ver
[clientes.md](clientes.md#uso-interno-29122026-web-e-app-61).

O nome é opcional até alguém assinar. Com a assinatura começada, o rótulo do
campo (nome livre ou funcionário) deixa de dizer "(opcional)"; limpar volta.
