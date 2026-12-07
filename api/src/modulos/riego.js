// Módulo de riego · Sprint 3: HU-08 programar riego (T3.1, T3.2) y HU-09 riego automático por umbral (T3.5, T3.6)
// Las válvulas se controlan con un objeto inyectado { abrir(codigo), cerrar(codigo) }: en producción publica
// comandos MQTT (adaptador IoT) y en las pruebas es un doble que registra las llamadas.
import { Router } from 'express';
import { requiereRol } from './autenticacion.js';

export const ZONA_HORARIA = process.env.ZONA_HORARIA ?? 'America/Hermosillo';
const NOMBRES_DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const aMinutos = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// Día de la semana (0 = domingo) y minuto del día en la hora local de las parcelas.
export function horaLocal(fecha, zona = ZONA_HORARIA) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(fecha)
      .map((p) => [p.type, p.value]),
  );
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(partes.weekday);
  return { dia, minuto: Number(partes.hour) * 60 + Number(partes.minute) };
}

export function validarPrograma(body) {
  const campos = {};
  const dias = Array.isArray(body?.dias) ? [...new Set(body.dias.map(Number))].sort() : [];
  if (!dias.length || dias.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) campos.dias = 'Elige al menos un día';
  const horaInicio = String(body?.horaInicio ?? '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horaInicio)) campos.horaInicio = 'Captura la hora de inicio (HH:MM)';
  const minutos = Number(body?.minutos);
  if (!Number.isInteger(minutos) || minutos < 1 || minutos > 720) campos.minutos = 'La duración debe ser de 1 a 720 minutos';
  if (!campos.horaInicio && !campos.minutos && aMinutos(horaInicio) + minutos > 24 * 60) {
    campos.minutos = 'El riego debe terminar antes de la medianoche';
  }
  return Object.keys(campos).length ? { campos } : { datos: { dias, horaInicio, minutos } };
}

// Dos programas se empalman si comparten algún día y sus horarios se traslapan.
export function seEmpalman(a, b) {
  if (!a.dias.some((d) => b.dias.includes(d))) return false;
  const iniA = aMinutos(a.horaInicio);
  const iniB = aMinutos(b.horaInicio);
  return iniA < iniB + b.minutos && iniB < iniA + a.minutos;
}

const describirPrograma = (p) => `${p.horaInicio} (${p.dias.map((d) => NOMBRES_DIAS[d]).join(', ')})`;

const programaAJson = (p) => ({
  id: p.id,
  dias: p.dias.map(Number),
  horaInicio: p.hora_inicio,
  minutos: p.minutos,
});

const riegoAJson = (r) => ({
  id: r.id,
  origen: r.origen,
  inicio: r.inicio,
  finPrevisto: r.fin_previsto,
  fin: r.fin,
});

async function valvulaDe(pool, parcelaId) {
  const { rows } = await pool.query(
    `SELECT codigo FROM dispositivos WHERE parcela_id = $1 AND tipo = 'VALVULA' ORDER BY codigo LIMIT 1`,
    [parcelaId],
  );
  return rows[0]?.codigo ?? null;
}

async function riegoActivo(pool, parcelaId) {
  const { rows } = await pool.query('SELECT * FROM riegos WHERE parcela_id = $1 AND fin IS NULL', [parcelaId]);
  return rows[0] ?? null;
}

// Abre la válvula de la parcela y registra el riego. Devuelve null si no hay válvula o ya hay un riego activo.
export async function iniciarRiego(pool, valvulas, { parcelaId, origen, ahora, minutos = null, programaId = null }) {
  const valvula = await valvulaDe(pool, parcelaId);
  if (!valvula || (await riegoActivo(pool, parcelaId))) return null;
  const finPrevisto = minutos ? new Date(ahora.getTime() + minutos * 60_000) : null;
  const { rows } = await pool.query(
    `INSERT INTO riegos (parcela_id, origen, programa_id, inicio, fin_previsto)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *`,
    [parcelaId, origen, programaId, ahora, finPrevisto],
  );
  if (!rows[0]) return null;
  await valvulas.abrir(valvula);
  return rows[0];
}

export async function detenerRiego(pool, valvulas, riego, ahora) {
  const { rows } = await pool.query('UPDATE riegos SET fin = $2 WHERE id = $1 AND fin IS NULL RETURNING *', [riego.id, ahora]);
  if (!rows[0]) return null;
  const valvula = await valvulaDe(pool, riego.parcela_id);
  if (valvula) await valvulas.cerrar(valvula);
  return rows[0];
}

// HU-08 · Se ejecuta cada minuto: abre las válvulas de los programas que tocan y cierra los riegos que ya cumplieron.
export async function ejecutarProgramas(pool, valvulas, ahora, zona = ZONA_HORARIA) {
  const { dia, minuto } = horaLocal(ahora, zona);
  const iniciados = [];
  const { rows: programas } = await pool.query('SELECT * FROM programas_riego WHERE $1 = ANY(dias)', [dia]);
  for (const p of programas) {
    const inicio = aMinutos(p.hora_inicio);
    if (minuto < inicio || minuto >= inicio + p.minutos) continue;
    // No repetir el mismo programa si ya se inició en esta ventana
    const ventana = new Date(ahora.getTime() - (minuto - inicio + 1) * 60_000);
    const ya = await pool.query('SELECT 1 FROM riegos WHERE programa_id = $1 AND inicio > $2', [p.id, ventana]);
    if (ya.rowCount) continue;
    const restantes = inicio + p.minutos - minuto;
    const riego = await iniciarRiego(pool, valvulas, {
      parcelaId: p.parcela_id,
      origen: 'PROGRAMADO',
      ahora,
      minutos: restantes,
      programaId: p.id,
    });
    if (riego) iniciados.push(riego);
  }

  const terminados = [];
  const { rows: vencidos } = await pool.query(
    'SELECT * FROM riegos WHERE fin IS NULL AND fin_previsto IS NOT NULL AND fin_previsto <= $1',
    [ahora],
  );
  for (const r of vencidos) {
    const cerrado = await detenerRiego(pool, valvulas, r, ahora);
    if (cerrado) terminados.push(cerrado);
  }
  return { iniciados, terminados };
}

// HU-09 · Se llama con cada lectura de humedad de un sensor vinculado.
export async function evaluarHumedad(pool, valvulas, { parcelaId, humedad, ahora }) {
  if (!Number.isFinite(humedad)) return { accion: 'NINGUNA' };
  const parcela = (await pool.query('SELECT * FROM parcelas WHERE id = $1', [parcelaId])).rows[0];
  if (!parcela?.modo_automatico) return { accion: 'NINGUNA' };
  const activo = await riegoActivo(pool, parcelaId);
  if (!activo && humedad < parcela.umbral_humedad) {
    const riego = await iniciarRiego(pool, valvulas, { parcelaId, origen: 'AUTOMATICO', ahora });
    return riego ? { accion: 'INICIO', riego } : { accion: 'NINGUNA' };
  }
  if (activo?.origen === 'AUTOMATICO' && humedad >= parcela.humedad_objetivo) {
    const riego = await detenerRiego(pool, valvulas, activo, ahora);
    return { accion: 'FIN', riego };
  }
  return { accion: 'NINGUNA' };
}

export function rutasRiego({ pool, valvulas, now = () => new Date() }) {
  const router = Router();
  router.use(requiereRol('PRODUCTOR'));

  const parcelaPropia = async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM parcelas WHERE id = $1 AND productor_id = $2', [
      Number(req.params.id) || 0,
      req.usuario.id,
    ]);
    if (!rows[0]) res.status(404).json({ error: 'No encontramos esa parcela' });
    return rows[0];
  };

  router.get('/parcelas/:id', async (req, res, next) => {
    try {
      const parcela = await parcelaPropia(req, res);
      if (!parcela) return;
      const programas = (
        await pool.query('SELECT * FROM programas_riego WHERE parcela_id = $1 ORDER BY hora_inicio', [parcela.id])
      ).rows;
      const riegos = (
        await pool.query('SELECT * FROM riegos WHERE parcela_id = $1 ORDER BY inicio DESC LIMIT 10', [parcela.id])
      ).rows;
      res.json({
        parcela: { id: parcela.id, nombre: parcela.nombre },
        modoAutomatico: parcela.modo_automatico,
        umbralHumedad: parcela.umbral_humedad,
        humedadObjetivo: parcela.humedad_objetivo,
        tieneValvula: Boolean(await valvulaDe(pool, parcela.id)),
        valvula:
          (await pool.query(`SELECT codigo, estado FROM dispositivos WHERE parcela_id = $1 AND tipo = 'VALVULA' ORDER BY codigo LIMIT 1`, [parcela.id]))
            .rows[0] ?? null,
        programas: programas.map(programaAJson),
        riegoActivo: riegos.find((r) => !r.fin) ? riegoAJson(riegos.find((r) => !r.fin)) : null,
        riegos: riegos.map(riegoAJson),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/parcelas/:id/programas', async (req, res, next) => {
    try {
      const parcela = await parcelaPropia(req, res);
      if (!parcela) return;
      const { datos, campos } = validarPrograma(req.body);
      if (campos) return res.status(400).json({ error: 'Revisa los campos marcados', campos });
      const existentes = (await pool.query('SELECT * FROM programas_riego WHERE parcela_id = $1', [parcela.id])).rows.map(
        programaAJson,
      );
      const choque = existentes.find((p) => seEmpalman(p, datos));
      if (choque) {
        return res
          .status(409)
          .json({ error: `Este horario se empalma con el riego de las ${describirPrograma(choque)}` });
      }
      const { rows } = await pool.query(
        'INSERT INTO programas_riego (parcela_id, dias, hora_inicio, minutos) VALUES ($1, $2, $3, $4) RETURNING *',
        [parcela.id, datos.dias, datos.horaInicio, datos.minutos],
      );
      res.status(201).json({ programa: programaAJson(rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/parcelas/:id/programas/:programaId', async (req, res, next) => {
    try {
      const parcela = await parcelaPropia(req, res);
      if (!parcela) return;
      const { rowCount } = await pool.query('DELETE FROM programas_riego WHERE id = $1 AND parcela_id = $2', [
        Number(req.params.programaId) || 0,
        parcela.id,
      ]);
      if (!rowCount) return res.status(404).json({ error: 'No encontramos ese programa' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  // HU-09 · Activar o desactivar el modo automático y ajustar el umbral y el nivel objetivo
  router.put('/parcelas/:id/automatico', async (req, res, next) => {
    try {
      const parcela = await parcelaPropia(req, res);
      if (!parcela) return;
      const activo = req.body?.activo === true;
      const umbral = req.body?.umbralHumedad ?? parcela.umbral_humedad;
      const objetivo = req.body?.humedadObjetivo ?? parcela.humedad_objetivo;
      const campos = {};
      if (!Number.isInteger(umbral) || umbral < 5 || umbral > 95) campos.umbralHumedad = 'El umbral debe estar entre 5 y 95 %';
      if (!Number.isInteger(objetivo) || objetivo <= umbral || objetivo > 100) {
        campos.humedadObjetivo = 'El nivel objetivo debe ser mayor que el umbral';
      }
      if (Object.keys(campos).length) return res.status(400).json({ error: 'Revisa los campos marcados', campos });

      await pool.query(
        'UPDATE parcelas SET modo_automatico = $2, umbral_humedad = $3, humedad_objetivo = $4, actualizado_en = now() WHERE id = $1',
        [parcela.id, activo, umbral, objetivo],
      );
      // Al desactivarlo se detiene el riego automático en curso; los manuales y programados siguen.
      if (!activo) {
        const enCurso = await riegoActivo(pool, parcela.id);
        if (enCurso?.origen === 'AUTOMATICO') await detenerRiego(pool, valvulas, enCurso, now());
      }
      res.json({ modoAutomatico: activo, umbralHumedad: umbral, humedadObjetivo: objetivo });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
