-- Sprint 2 · HU-11: alertas de humedad crítica para el productor
CREATE TABLE alertas_humedad (
  id          BIGSERIAL PRIMARY KEY,
  parcela_id  INTEGER NOT NULL REFERENCES parcelas(id) ON DELETE CASCADE,
  humedad     NUMERIC(5, 2) NOT NULL,
  umbral      INTEGER NOT NULL,
  creada_en   TIMESTAMPTZ NOT NULL,
  leida       BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX alertas_humedad_parcela_idx ON alertas_humedad (parcela_id, creada_en DESC);
