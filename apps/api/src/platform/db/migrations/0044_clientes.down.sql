DELETE FROM plan_features WHERE feature_key = 'clientes.cadastrados';
DROP INDEX IF EXISTS stock_movements_cliente_idx;
ALTER TABLE stock_movements
  DROP COLUMN IF EXISTS unit_value,
  DROP COLUMN IF EXISTS customer_name,
  DROP COLUMN IF EXISTS customer_id;
DROP TABLE IF EXISTS customers;
