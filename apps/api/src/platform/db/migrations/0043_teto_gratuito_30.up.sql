-- Teto do plano gratuito: 50 → 30 produtos na nuvem, só para empresas novas.
--
-- Decisão de 02/12/2026 (docs/plans.md): o paywall do limite é o momento de
-- maior intenção de compra, e com 50 o lojista solo quase nunca chegava lá.
-- Baixar para todo mundo pausaria a sincronização de ~19 empresas gratuitas
-- que já têm de 30 a 50 produtos — reclamação e nota baixa na Play por uma
-- regra que mudou debaixo delas. Por isso quem já existe guarda o teto de
-- antes, numa coluna da empresa: `free_products_floor` é o mínimo de produtos
-- que o plano gratuito garante a esta empresa, além do que o plano diz.
-- NULL (empresas novas) = vale só o número do plano.

ALTER TABLE workspaces ADD COLUMN free_products_floor integer
  CHECK (free_products_floor IS NULL OR free_products_floor >= 0);

UPDATE workspaces SET free_products_floor = 50;

UPDATE plan_features SET limit_value = 30
 WHERE plan_key = 'gratuito' AND feature_key = 'produtos.sincronizados' AND limit_value = 50;

UPDATE plans SET description = replace(description, 'até 50 produtos', 'até 30 produtos')
 WHERE key = 'gratuito';
