UPDATE plans SET description = replace(description, 'até 30 produtos', 'até 50 produtos') WHERE key = 'gratuito';
UPDATE plan_features SET limit_value = 50
 WHERE plan_key = 'gratuito' AND feature_key = 'produtos.sincronizados' AND limit_value = 30;
ALTER TABLE workspaces DROP COLUMN IF EXISTS free_products_floor;
