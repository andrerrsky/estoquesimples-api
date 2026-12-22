-- Empréstimo com devolução (solicitação #1025) e caminhão com limite de peso
-- (solicitação #1024). Dois controles opcionais, ligados por empresa em
-- Opções (`settings.trackLoans` e `settings.trackVehicles`) e do plano Equipe.
-- Com os dois desligados, nenhuma destas colunas é preenchida.
--
-- Empréstimo NÃO é entidade nova. É a própria saída, com o nome de quem levou;
-- a devolução é a própria entrada, apontando para aquela saída. Assim o saldo
-- continua sendo a soma das movimentações, e um aparelho com versão antiga do
-- app mostra "saída" e "entrada" — incompleto, mas verdadeiro. O que falta
-- devolver é conta, não campo: saída menos as devoluções ligadas a ela.
--
-- `loan_movement_id` não tem chave estrangeira de propósito: a fila do app
-- pode mandar a devolução antes da saída, e recusá-la perderia o registro.
ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS loan_to text,
  ADD COLUMN IF NOT EXISTS loan_due_on date,
  ADD COLUMN IF NOT EXISTS loan_movement_id uuid,
  -- Caminhão da saída: id e cópia do nome, como o cliente. O peso é o total da
  -- saída em kg, retrato da hora do lançamento.
  ADD COLUMN IF NOT EXISTS vehicle_id uuid,
  ADD COLUMN IF NOT EXISTS vehicle_name text,
  ADD COLUMN IF NOT EXISTS weight_kg numeric(14, 4);

CREATE INDEX IF NOT EXISTS stock_movements_emprestimo_idx
  ON stock_movements (workspace_id, occurred_at DESC)
  WHERE loan_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_devolucao_idx
  ON stock_movements (workspace_id, loan_movement_id)
  WHERE loan_movement_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_veiculo_idx
  ON stock_movements (workspace_id, vehicle_id, occurred_at DESC)
  WHERE vehicle_id IS NOT NULL;

-- Peso de uma unidade do produto, em kg. Nulo = não informado: a saída fica
-- sem peso e a tela diz isso, em vez de fingir que o item não pesa nada.
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_weight_kg numeric(14, 4);

-- Caminhão: entidade sincronizada, no mesmo molde de `customers`.
CREATE TABLE vehicles (
  id              uuid          PRIMARY KEY,
  workspace_id    uuid          NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name            text          NOT NULL CHECK (length(btrim(name)) > 0),
  plate           text,
  -- Quanto aguenta. Nulo = sem limite informado: soma a carga, não avisa.
  max_weight_kg   numeric(14, 4) CHECK (max_weight_kg IS NULL OR max_weight_kg > 0),
  note            text,
  -- Começo da carga em aberto. A carga atual é a soma das saídas do caminhão
  -- desde este instante ou desde o começo do dia, o que for mais recente:
  -- quem esquece de fechar a carga não acorda com o caminhão "lotado".
  load_started_at timestamptz,
  change_seq      bigint        NOT NULL,
  created_by      uuid          REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  deleted_by      uuid          REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT vehicles_workspace_id_unique UNIQUE (workspace_id, id)
);

CREATE INDEX vehicles_sync_idx ON vehicles (workspace_id, change_seq);

CREATE TRIGGER vehicles_set_updated_at
  BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE vehicles FORCE  ROW LEVEL SECURITY;

CREATE POLICY vehicles_tenant ON vehicles
  USING      (workspace_id = app_current_workspace())
  WITH CHECK (workspace_id = app_current_workspace());

CREATE POLICY vehicles_system ON vehicles
  USING      (app_is_system_context())
  WITH CHECK (app_is_system_context());

GRANT SELECT, INSERT, UPDATE, DELETE ON vehicles TO app_user;

-- Recursos do Equipe, editáveis em Painel › Planos.
INSERT INTO plan_features (plan_key, feature_key, enabled, limit_value) VALUES
  ('gratuito', 'emprestimos.controle', false, NULL),
  ('basico',   'emprestimos.controle', true,  NULL),
  ('gratuito', 'veiculos.controle',    false, NULL),
  ('basico',   'veiculos.controle',    true,  NULL)
ON CONFLICT (plan_key, feature_key) DO NOTHING;
