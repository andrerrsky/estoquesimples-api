# Caminhões e peso da carga

Controle **opcional por empresa** (Opções › Caminhões,
`settings.trackVehicles`) e **do plano Equipe** (`veiculos.controle`). Nasceu
da solicitação #1024: escolher o caminhão na saída e saber quando a carga
passa do que ele aguenta. Web desde 22/12/2026; app Android a partir da
**versão 57**.

## Como funciona

- `vehicles` guarda nome, placa, peso máximo (opcional) e `load_started_at`. É
  entidade sincronizada (`veiculo`), com exclusão lógica.
- A saída leva `vehicle_id`, `vehicle_name` (cópia: excluir o caminhão não
  apaga o histórico) e `weight_kg`.
- **Peso**: produto em kg vale 1 e em g vale 0,001; os demais usam
  `products.unit_weight_kg`. Sem peso cadastrado, a saída aceita o peso digitado.
  Peso desconhecido fica **nulo, nunca zero**, e a tela conta quantos itens
  estão sem peso: um total que parece completo e não é seria pior que nenhum.
- **Carga atual** = saídas não estornadas desde a meia-noite de hoje (fuso da
  loja) ou desde a última "nova carga", o que for mais recente. É calculada,
  não guardada.
- Passar do limite **avisa e não bloqueia**. O item já está sendo carregado no
  pátio; impedir o registro só faria o estoque divergir.

## Permissões

Cadastrar, editar e começar nova carga pedem `movimentacoes.saida`; excluir
pede `produtos.excluir`. Sem assinatura, criar, editar e escolher caminhão
respondem 403 `SUBSCRIPTION_REQUIRED`; ver continua permitido.

## Onde está

- API: `modules/inventory/vehicles.service.ts`, `units.ts` (`unitWeightKg`).
- Web: `pages/VehiclesPage.tsx`, `components/stock/VehicleFields.tsx`,
  `lib/vehicles.ts` (mesma regra de peso da API).
- Testes: `apps/api/tests/inventory/emprestimos-e-caminhoes.test.ts` e
  `apps/web/tests/loans-vehicles.test.ts`.
