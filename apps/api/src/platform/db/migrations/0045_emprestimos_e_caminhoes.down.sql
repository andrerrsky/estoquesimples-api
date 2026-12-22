DELETE FROM plan_features WHERE feature_key IN ('emprestimos.controle', 'veiculos.controle');
DROP TABLE IF EXISTS vehicles;
ALTER TABLE products DROP COLUMN IF EXISTS unit_weight_kg;
DROP INDEX IF EXISTS stock_movements_veiculo_idx;
DROP INDEX IF EXISTS stock_movements_devolucao_idx;
DROP INDEX IF EXISTS stock_movements_emprestimo_idx;
ALTER TABLE stock_movements
  DROP COLUMN IF EXISTS weight_kg,
  DROP COLUMN IF EXISTS vehicle_name,
  DROP COLUMN IF EXISTS vehicle_id,
  DROP COLUMN IF EXISTS loan_movement_id,
  DROP COLUMN IF EXISTS loan_due_on,
  DROP COLUMN IF EXISTS loan_to;
