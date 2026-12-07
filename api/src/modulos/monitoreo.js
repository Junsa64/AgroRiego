// Módulo de monitoreo · Sprint 2: HU-05 panel de humedad (T2.3), HU-07 riego manual (T2.7) y
// HU-11 alerta de humedad crítica (T2.10). El nivel crítico de cada parcela es su umbral de humedad.
import { Router } from 'express';
import { requiereRol } from './autenticacion.js';
import { iniciarRiego, detenerRiego } from './riego.js';

export const MINUTOS_SIN_REPETIR = 60;

export function estadoHumedad(humedad, umbral) {
  if (humedad == null) return 'SIN_LECTURAS';
  return Number(humedad) < umbral ? 'BAJO_UMBRAL' : 'EN_RANGO';
}

// HU-11 · Se llama con cada lectura de un sensor vinculado. No repite la alerta de una parcela en 1 hora.
export async function registrarHumedad(pool, { parcelaId, humedad, ahora }, { notificar = () => {} } = {}) {
  if (!Number.isFinite(humedad)) return null;
  const parcela = (await pool.query('SELECT id, nombre, umbral_humedad, productor_id FROM parcelas WHERE id = $1', [parcelaId]))
    .rows[0];
  if (!parcela || humedad >= parcela.umbral_humedad) return null;
  const desde = new Date(ahora.getTime() - MINUTOS_SIN_REPETIR * 60_000);
  const reciente = await pool.query('SELECT 1 FROM alertas_humedad WHERE parcela_id = $1 AND creada_en > $2', [parcelaId, desde]);
  if (reciente.rowCount) return null;
  const { rows } = await pool.query(
    'INSERT INTO alertas_humedad (parcela_id, humedad, umbral, creada_en) VALUES ($1, $2, $3, $4) RETURNING *',
    [parcelaId, humedad, parcela.umbral_humedad, ahora],
  );
  const alerta = { ...rows[0], parcela_nombre: parcela.nombre, productor_id: parcela.productor_id };
  await notificar(alerta);
  return alerta;
}

const alertaAJson = (a) => ({
  id: a.id,
  parcelaId: a.parcela_id,
  parcela: a.parcela_nombre,
  humedad: Number(a.humedad),
  umbral: a.umbral,
  creadaEn: a.creada_en,
  leida: a.leida,
  mensaje: `${a.parcela_nombre}: humedad de ${Number(a.humedad)} %, debajo del umbral de ${a.umbral} %`,
});

export function rutasMonitoreo({ pool, valvulas, now = () => new Date() }) {
  const router = Router();
  router.use(requiereRol('PRODUCTOR'));

  // HU-05 · Humedad actual de cada parcela del productor
  router.get('/panel', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT p.id, p.nombre, p.umbral_humedad,
                l.humedad, l.fecha,
                v.codigo AS valvula, v.estado AS valvula_estado,
                r.origen AS riego_origen
         FROM parcelas p
         LEFT JOIN LATERAL (
           SELECT le.humedad, le.fecha FROM lecturas le
           JOIN dispositivos d ON d.id = le.dispositivo_id
           WHERE d.parcela_id = p.id AND d.tipo = 'SENSOR' AND le.humedad IS NOT NULL
           ORDER BY le.fecha DESC LIMIT 1) l ON true
         LEFT JOIN LATERAL (
           SELECT codigo, estado FROM dispositivos WHERE parcela_id = p.id AND tipo = 'VALVULA' ORDER BY codigo LIMIT 1) v ON true
         LEFT JOIN riegos r ON r.parcela_id = p.id AND r.fin IS NULL
         WHERE p.productor_id = $1 ORDER BY p.nombre`,
        [req.usuario.id],
      );
      res.json({
        parcelas: rows.map((p) => ({
          id: p.id,
          nombre: p.nombre,
          umbralHumedad: p.umbral_humedad,
          humedad: p.humedad == null ? null : Number(p.humedad),
          ultimaLectura: p.fecha,
          estado: estadoHumedad(p.humedad, p.umbral_humedad),
          valvula: p.valvula ? { codigo: p.valvula, estado: p.valvula_estado } : null,
          regando: p.riego_origen ?? null,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  // HU-07 · Riego manual: INICIAR abre la válvula, DETENER la cierra y devuelve la duración
  router.post('/parcelas/:id/riego', async (req, res, next) => {
    try {
      const parcela = (
        await pool.query('SELECT id FROM parcelas WHERE id = $1 AND productor_id = $2', [Number(req.params.id) || 0, req.usuario.id])
      ).rows[0];
      if (!parcela) return res.status(404).json({ error: 'No encontramos esa parcela' });
      const valvula = (
        await pool.query(`SELECT codigo, estado FROM dispositivos WHERE parcela_id = $1 AND tipo = 'VALVULA' ORDER BY codigo LIMIT 1`, [
          parcela.id,
        ])
      ).rows[0];
      if (!valvula) return res.status(409).json({ error: 'Esta parcela no tiene válvula vinculada' });
      const activo = (await pool.query('SELECT * FROM riegos WHERE parcela_id = $1 AND fin IS NULL', [parcela.id])).rows[0];
      const ahora = now();

      if (req.body?.accion === 'INICIAR') {
        if (valvula.estado !== 'EN_LINEA') return res.status(409).json({ error: 'Equipo sin conexión' });
        if (activo) return res.status(409).json({ error: 'Ya hay un riego en curso en esta parcela' });
        const riego = await iniciarRiego(pool, valvulas, { parcelaId: parcela.id, origen: 'MANUAL', ahora });
        return res.status(201).json({ estado: 'REGANDO', riego: { id: riego.id, origen: riego.origen, inicio: riego.inicio } });
      }
      if (req.body?.accion === 'DETENER') {
        if (!activo) return res.status(409).json({ error: 'No hay un riego en curso' });
        const cerrado = await detenerRiego(pool, valvulas, activo, ahora);
        const duracionMin = Math.round((new Date(cerrado.fin) - new Date(cerrado.inicio)) / 60_000);
        return res.json({ estado: 'DETENIDO', duracionMin });
      }
      res.status(400).json({ error: 'Acción no válida' });
    } catch (error) {
      next(error);
    }
  });

  // HU-11 · Bandeja de alertas de humedad del productor
  router.get('/alertas', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT a.*, p.nombre AS parcela_nombre FROM alertas_humedad a JOIN parcelas p ON p.id = a.parcela_id
         WHERE p.productor_id = $1 ORDER BY a.creada_en DESC LIMIT 30`,
        [req.usuario.id],
      );
      res.json({ alertas: rows.map(alertaAJson) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/alertas/:id/leida', async (req, res, next) => {
    try {
      const { rowCount } = await pool.query(
        `UPDATE alertas_humedad a SET leida = true FROM parcelas p
         WHERE a.id = $1 AND p.id = a.parcela_id AND p.productor_id = $2`,
        [Number(req.params.id) || 0, req.usuario.id],
      );
      if (!rowCount) return res.status(404).json({ error: 'No encontramos esa alerta' });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
