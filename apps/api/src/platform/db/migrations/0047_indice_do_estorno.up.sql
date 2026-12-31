-- O histórico, os clientes, os empréstimos e os caminhões perguntam, para cada
-- movimentação, se ela foi estornada. A FK de `reverses_movement_id` não cria
-- índice: a pergunta relia as movimentações da empresa inteira a cada linha.
CREATE INDEX IF NOT EXISTS stock_movements_reverses_idx
  ON stock_movements (workspace_id, reverses_movement_id)
  WHERE reverses_movement_id IS NOT NULL;
