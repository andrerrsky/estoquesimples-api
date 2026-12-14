-- Clientes (solicitação #1023): saber para quem saiu cada mercadoria.
--
-- Recurso opcional. Quem nunca cadastra um cliente não vê campo nenhum a
-- mais na saída: o app e a web só mostram o seletor quando a empresa já tem
-- ao menos um cliente.
--
-- Cliente é entidade sincronizada (terceira, ao lado de produto e
-- movimentação), com id gerado no aparelho como as outras. Duas decisões:
--
--  * Nome repetido é permitido. Dois celulares sem internet podem cadastrar
--    o mesmo "João"; um índice único faria a sincronização recusar a venda
--    feita para ele. Repetição se resolve na tela, não no banco.
--  * A movimentação guarda o id **e uma cópia do nome** do cliente, sem
--    chave estrangeira — a mesma escolha do `product_name`. A fila do app
--    pode mandar a venda antes do cadastro, e o histórico precisa continuar
--    dizendo "Maria" mesmo depois que a Maria for excluída.
CREATE TABLE customers (
  id           uuid        PRIMARY KEY,
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (length(btrim(name)) > 0),
  phone        text,
  email        text,
  document     text,
  note         text,
  change_seq   bigint      NOT NULL,
  created_by   uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- Exclusão lógica: a lápide precisa chegar aos outros aparelhos.
  deleted_at   timestamptz,
  deleted_by   uuid        REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT customers_workspace_id_unique UNIQUE (workspace_id, id)
);

CREATE INDEX customers_sync_idx ON customers (workspace_id, change_seq);
CREATE INDEX customers_workspace_idx ON customers (workspace_id) WHERE deleted_at IS NULL;

CREATE TRIGGER customers_set_updated_at
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE  ROW LEVEL SECURITY;

CREATE POLICY customers_tenant ON customers
  USING      (workspace_id = app_current_workspace())
  WITH CHECK (workspace_id = app_current_workspace());

CREATE POLICY customers_system ON customers
  USING      (app_is_system_context())
  WITH CHECK (app_is_system_context());

GRANT SELECT, INSERT, UPDATE, DELETE ON customers TO app_user;

-- Na movimentação: o cliente da saída (e do estorno dela) e o valor unitário
-- do produto no momento do lançamento. Sem esse retrato, "quanto o cliente
-- comprou" seria recalculado pelo preço de hoje, e um reajuste reescreveria
-- o passado de todos os relatórios.
ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS unit_value numeric(14, 4);

CREATE INDEX IF NOT EXISTS stock_movements_cliente_idx
  ON stock_movements (workspace_id, customer_id, occurred_at)
  WHERE customer_id IS NOT NULL;

-- Limite por plano, editável no painel. O gratuito experimenta com 5; o
-- Equipe não tem teto. Histórico e relatório por cliente valem nos dois.
INSERT INTO plan_features (plan_key, feature_key, enabled, limit_value) VALUES
  ('gratuito', 'clientes.cadastrados', true, 5),
  ('basico',   'clientes.cadastrados', true, NULL)
ON CONFLICT (plan_key, feature_key) DO NOTHING;
