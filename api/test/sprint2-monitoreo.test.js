// Sprint 2 · HU-05 panel de humedad, HU-07 riego manual y HU-11 alerta de humedad crítica — casos CP-05, CP-07, CP-11
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepararEntorno, avanzarMinutos } from './ayuda.js';
import { procesarLectura } from '../src/modulos/dispositivos.js';
import { registrarHumedad } from '../src/modulos/monitoreo.js';

let ctx;
let productor;
let mezquite;
const silencioso = { warn: () => {} };

beforeEach(async () => {
  ctx = await prepararEntorno();
  productor = await ctx.iniciarSesion('productor@agroriego.test');
  mezquite = ctx.semilla.parcelas['El Mezquite'];
});
afterEach(async () => {
  await ctx.pool.end();
});

const panelDe = async (nombre) => (await productor.get('/api/monitoreo/panel')).body.parcelas.find((p) => p.nombre === nombre);
const riego = (accion) => productor.post(`/api/monitoreo/parcelas/${mezquite}/riego`).send({ accion });

describe('HU-05 · Panel de humedad en tiempo real', () => {
  it('CP-05-01 · cada parcela muestra su humedad en porcentaje y la hora de la última lectura', async () => {
    await procesarLectura(ctx.pool, 'HS-0142', { humedad: 41.5, temperatura: 28, bateria: 90 }, { registro: silencioso });
    const res = await productor.get('/api/monitoreo/panel');
    expect(res.status).toBe(200);
    const p = res.body.parcelas.find((x) => x.nombre === 'El Mezquite');
    expect(p).toMatchObject({ humedad: 41.5, estado: 'EN_RANGO', umbralHumedad: 35 });
    expect(p.ultimaLectura).not.toBeNull();
    expect(res.body.parcelas.find((x) => x.nombre === 'La Noria')).toMatchObject({ humedad: null, estado: 'SIN_LECTURAS' });
  });

  it('CP-05-02 · una lectura nueva reemplaza a la anterior en el panel', async () => {
    await procesarLectura(ctx.pool, 'HS-0142', { humedad: 41 }, { registro: silencioso });
    await ctx.pool.query(`UPDATE lecturas SET fecha = now() - interval '5 minutes'`);
    await procesarLectura(ctx.pool, 'HS-0142', { humedad: 39 }, { registro: silencioso });
    expect((await panelDe('El Mezquite')).humedad).toBe(39);
  });

  it('CP-05-03 · bajo el umbral se marca «BAJO_UMBRAL»; en el umbral, «EN_RANGO»', async () => {
    await procesarLectura(ctx.pool, 'HS-0142', { humedad: 34.9 }, { registro: silencioso });
    expect((await panelDe('El Mezquite')).estado).toBe('BAJO_UMBRAL');
    await ctx.pool.query(`UPDATE lecturas SET fecha = now() - interval '5 minutes'`);
    await procesarLectura(ctx.pool, 'HS-0142', { humedad: 35 }, { registro: silencioso });
    expect((await panelDe('El Mezquite')).estado).toBe('EN_RANGO');
  });

  it('CP-05-04 · el productor solo ve sus parcelas y el técnico no entra al panel', async () => {
    const otro = await ctx.iniciarSesion('productor2@agroriego.test');
    expect((await otro.get('/api/monitoreo/panel')).body.parcelas).toEqual([]);
    const tecnico = await ctx.iniciarSesion('tecnico@agroriego.test');
    expect((await tecnico.get('/api/monitoreo/panel')).status).toBe(403);
  });
});

describe('HU-07 · Riego manual', () => {
  it('CP-07-01 · iniciar riego abre la válvula y el estado cambia a «Regando»', async () => {
    const res = await riego('INICIAR');
    expect(res.status).toBe(201);
    expect(res.body.estado).toBe('REGANDO');
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);
    expect((await panelDe('El Mezquite')).regando).toBe('MANUAL');
  });

  it('CP-07-02 · detener cierra la válvula y registra la duración', async () => {
    await riego('INICIAR');
    avanzarMinutos(ctx.reloj, 12);
    const res = await riego('DETENER');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ estado: 'DETENIDO', duracionMin: 12 });
    expect(ctx.comandos).toEqual(['ABRIR VL-0031', 'CERRAR VL-0031']);
    const agenda = await productor.get(`/api/riego/parcelas/${mezquite}`);
    expect(agenda.body.riegos[0]).toMatchObject({ origen: 'MANUAL' });
    expect(agenda.body.riegos[0].fin).not.toBeNull();
  });

  it('CP-07-03 · con la válvula sin conexión no riega y avisa «Equipo sin conexión»', async () => {
    await ctx.pool.query(`UPDATE dispositivos SET estado = 'SIN_CONEXION' WHERE codigo = 'VL-0031'`);
    const res = await riego('INICIAR');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Equipo sin conexión');
    expect(ctx.comandos).toEqual([]);
  });

  it('CP-07-04 · no se inicia un segundo riego ni se detiene uno inexistente', async () => {
    expect((await riego('DETENER')).status).toBe(409);
    await riego('INICIAR');
    const res = await riego('INICIAR');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Ya hay un riego en curso en esta parcela');
  });

  it('CP-07-05 · otro productor no puede regar una parcela ajena', async () => {
    const otro = await ctx.iniciarSesion('productor2@agroriego.test');
    const res = await otro.post(`/api/monitoreo/parcelas/${mezquite}/riego`).send({ accion: 'INICIAR' });
    expect(res.status).toBe(404);
    expect(ctx.comandos).toEqual([]);
  });
});

describe('HU-11 · Alerta de humedad crítica', () => {
  it('CP-11-01 · humedad bajo el nivel crítico notifica al productor y aparece en su bandeja', async () => {
    const avisos = [];
    const alerta = await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 30, ahora: ctx.reloj.actual }, {
      notificar: async (a) => avisos.push(a.parcela_nombre),
    });
    expect(alerta).not.toBeNull();
    expect(avisos).toEqual(['El Mezquite']);
    const res = await productor.get('/api/monitoreo/alertas');
    expect(res.body.alertas[0]).toMatchObject({
      parcelaId: mezquite,
      leida: false,
      mensaje: 'El Mezquite: humedad de 30 %, debajo del umbral de 35 %',
    });
  });

  it('CP-11-02 · la alerta no se repite durante 1 hora para la misma parcela', async () => {
    await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 30, ahora: ctx.reloj.actual });
    avanzarMinutos(ctx.reloj, 59);
    expect(await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 28, ahora: ctx.reloj.actual })).toBeNull();
    avanzarMinutos(ctx.reloj, 2);
    expect(await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 27, ahora: ctx.reloj.actual })).not.toBeNull();
  });

  it('CP-11-03 · con humedad en rango no hay alerta', async () => {
    expect(await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 40, ahora: ctx.reloj.actual })).toBeNull();
    expect((await productor.get('/api/monitoreo/alertas')).body.alertas).toEqual([]);
  });

  it('CP-11-04 · abrir la alerta la marca como leída; otro productor no puede', async () => {
    const alerta = await registrarHumedad(ctx.pool, { parcelaId: mezquite, humedad: 30, ahora: ctx.reloj.actual });
    const otro = await ctx.iniciarSesion('productor2@agroriego.test');
    expect((await otro.post(`/api/monitoreo/alertas/${alerta.id}/leida`)).status).toBe(404);
    expect((await productor.post(`/api/monitoreo/alertas/${alerta.id}/leida`)).status).toBe(200);
    expect((await productor.get('/api/monitoreo/alertas')).body.alertas[0].leida).toBe(true);
  });
});
