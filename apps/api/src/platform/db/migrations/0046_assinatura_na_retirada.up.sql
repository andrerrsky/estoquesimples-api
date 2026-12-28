-- Quem retirou e a assinatura dele (solicitação #1025). Controle opcional por
-- empresa (`settings.trackSignatures`) e do plano Equipe.
--
-- O nome é atributo da saída, como o do empréstimo. No empréstimo quem retirou
-- já está em `loan_to`; `taken_by` vale para o que não volta (consumo), para o
-- mesmo nome não existir em dois campos.
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS taken_by text;

CREATE INDEX IF NOT EXISTS stock_movements_retirada_idx
  ON stock_movements (workspace_id, occurred_at DESC)
  WHERE taken_by IS NOT NULL;

-- Tabela à parte: as listas e a sincronização só precisam saber se há
-- assinatura, não carregar o desenho em cada linha.
--
-- Guarda os traços (pontos num quadro de 600 x 240), não uma imagem: são
-- poucos KB, entram na mesma transação da saída e a tela redesenha sem abrir
-- arquivo enviado por ninguém.
CREATE TABLE movement_signatures (
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  movement_id  uuid        NOT NULL,
  strokes      jsonb       NOT NULL CHECK (jsonb_typeof(strokes) = 'array'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, movement_id),
  CONSTRAINT movement_signatures_movement_fk
    FOREIGN KEY (workspace_id, movement_id)
    REFERENCES stock_movements (workspace_id, id) ON DELETE CASCADE
);

ALTER TABLE movement_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE movement_signatures FORCE  ROW LEVEL SECURITY;

CREATE POLICY movement_signatures_tenant ON movement_signatures
  USING      (workspace_id = app_current_workspace())
  WITH CHECK (workspace_id = app_current_workspace());

CREATE POLICY movement_signatures_system ON movement_signatures
  USING      (app_is_system_context())
  WITH CHECK (app_is_system_context());

-- Sem UPDATE: assinatura colhida não muda.
GRANT SELECT, INSERT, DELETE ON movement_signatures TO app_user;

INSERT INTO plan_features (plan_key, feature_key, enabled, limit_value) VALUES
  ('gratuito', 'retirada.assinatura', false, NULL),
  ('basico',   'retirada.assinatura', true,  NULL)
ON CONFLICT (plan_key, feature_key) DO NOTHING;
