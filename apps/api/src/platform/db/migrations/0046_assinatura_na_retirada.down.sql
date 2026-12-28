DELETE FROM plan_features WHERE feature_key = 'retirada.assinatura';
DROP TABLE IF EXISTS movement_signatures;
DROP INDEX IF EXISTS stock_movements_retirada_idx;
ALTER TABLE stock_movements DROP COLUMN IF EXISTS taken_by;
