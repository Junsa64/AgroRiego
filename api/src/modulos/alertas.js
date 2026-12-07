// Módulo de alertas de equipo · Sprint 3: HU-12 (T3.9, T3.10)
// Un sensor o válvula que pasa 30 minutos sin reportar queda «Sin conexión», y una batería menor a 15 %
// genera un aviso. Los avisos quedan en la bandeja del técnico (pantalla Equipos) y se entregan al
// notificador inyectado `avisar` (hoy escribe en el registro; las notificaciones push son de HU-11).
import { Router } from 'express';
import { requiereRol } from './autenticacion.js';

export const MINUTOS_SIN_CONEXION = 30;
export const BATERIA_BAJA = 15;

const alertaAJson = (a) => ({
  id: a.id,
  tipo: a.tipo,
  mensaje: a.mensaje,
  creadaEn: a.creada_en,
  atendida: a.atendida,
  codigo: a.codigo,
  parcela: a.parcela_nombre ?? null,
});

async function crearAlerta(pool, { dispositivoId, tipo, mensaje, ahora }) {
  const { rows } = await pool.query(
    `INSERT INTO alertas (dispositivo_id, tipo, mensaje, creada_en) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING *`,
    [dispositivoId, tipo, mensaje, ahora],
  );
  return rows[0] ?? null;
}

// Se ejecuta cada minuto.
export async function revisarEquipos(pool, ahora, { avisar = () => {} } = {}) {
  const limite = new Date(ahora.getTime() - MINUTOS_SIN_CONEXION * 60_000);
  const { rows } = await pool.query(
    `UPDATE dispositivos SET estado = 'SIN_CONEXION'
     WHERE estado = 'EN_LINEA' AND ultima_lectura < $1 RETURNING *`,
    [limite],
  );
  const nuevas = [];
  for (const d of rows) {
    const alerta = await crearAlerta(pool, {
      dispositivoId: d.id,
      tipo: 'SIN_CONEXION',
      mensaje: `${d.codigo} lleva más de ${MINUTOS_SIN_CONEXION} minutos sin reportar`,
      ahora,
    });
    if (alerta) {
      nuevas.push(alerta);
      await avisar(alerta);
    }
  }
  return nuevas;
}

// Se llama con cada lectura aceptada: avisa de batería baja y cierra el aviso de «Sin conexión» si vuelve a reportar.
export async function registrarLectura(pool, { dispositivoId, bateria, ahora }, { avisar = () => {} } = {}) {
  await pool.query(
    `UPDATE alertas SET atendida = true WHERE dispositivo_id = $1 AND tipo = 'SIN_CONEXION' AND NOT atendida`,
    [dispositivoId],
  );
  if (!Number.isFinite(bateria) || bateria >= BATERIA_BAJA) return null;
  const { rows } = await pool.query('SELECT codigo FROM dispositivos WHERE id = $1', [dispositivoId]);
  const alerta = await crearAlerta(pool, {
    dispositivoId,
    tipo: 'BATERIA_BAJA',
    mensaje: `${rows[0]?.codigo ?? 'El equipo'} tiene batería baja (${bateria} %)`,
    ahora,
  });
  if (alerta) await avisar(alerta);
  return alerta;
}

export function rutasAlertas({ pool }) {
  const router = Router();
  router.use(requiereRol('TECNICO', 'ADMIN'));

  router.get('/', async (_req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT a.*, d.codigo, p.nombre AS parcela_nombre FROM alertas a
         JOIN dispositivos d ON d.id = a.dispositivo_id
         LEFT JOIN parcelas p ON p.id = d.parcela_id
         ORDER BY a.atendida, a.creada_en DESC LIMIT 50`,
      );
      res.json({ alertas: rows.map(alertaAJson) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/atender', async (req, res, next) => {
    try {
      const { rowCount } = await pool.query('UPDATE alertas SET atendida = true WHERE id = $1', [Number(req.params.id) || 0]);
      if (!rowCount) return res.status(404).json({ error: 'No encontramos ese aviso' });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
