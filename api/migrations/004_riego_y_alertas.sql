-- Sprint 3 · HU-08 (programas de riego), HU-09 (riego automático) y HU-12 (alertas de equipo)
ALTER TABLE parcelas ADD COLUMN modo_automatico BOOLEAN NOT NULL DEFAULT false;

-- T3.1 · Programas de riego por día, hora y duración
CREATE TABLE programas_riego (
  id          SERIAL PRIMARY KEY,
  parcela_id  INTEGER NOT NULL REFERENCES parcelas(id) ON DELETE CASCADE,
  dias        SMALLINT[] NOT NULL,              -- 0 = domingo … 6 = sábado
  hora_inicio TEXT NOT NULL CHECK (hora_inicio ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  minutos     INTEGER NOT NULL CHECK (minutos BETWEEN 1 AND 720),
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX programas_parcela_idx ON programas_riego (parcela_id);

-- Bitácora de riegos: quién lo inició y cuándo se cerró la válvula
CREATE TABLE riegos (
  id           BIGSERIAL PRIMARY KEY,
  parcela_id   INTEGER NOT NULL REFERENCES parcelas(id) ON DELETE CASCADE,
  origen       TEXT NOT NULL CHECK (origen IN ('MANUAL', 'PROGRAMADO', 'AUTOMATICO')),
  programa_id  INTEGER REFERENCES programas_riego(id) ON DELETE SET NULL,
  inicio       TIMESTAMPTZ NOT NULL,
  fin_previsto TIMESTAMPTZ,
  fin          TIMESTAMPTZ
);
CREATE INDEX riegos_parcela_idx ON riegos (parcela_id, inicio DESC);
-- Solo un riego activo por parcela
CREATE UNIQUE INDEX riegos_un_activo_idx ON riegos (parcela_id) WHERE fin IS NULL;

-- T3.9 · Alertas de equipo para el técnico
CREATE TABLE alertas (
  id             BIGSERIAL PRIMARY KEY,
  dispositivo_id INTEGER NOT NULL REFERENCES dispositivos(id) ON DELETE CASCADE,
  tipo           TEXT NOT NULL CHECK (tipo IN ('SIN_CONEXION', 'BATERIA_BAJA')),
  mensaje        TEXT NOT NULL,
  creada_en      TIMESTAMPTZ NOT NULL,
  atendida       BOOLEAN NOT NULL DEFAULT false
);
-- No repetir la misma alerta mientras siga sin atender
CREATE UNIQUE INDEX alertas_abiertas_idx ON alertas (dispositivo_id, tipo) WHERE NOT atendida;
