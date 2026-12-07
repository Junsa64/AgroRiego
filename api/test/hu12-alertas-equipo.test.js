// HU-12 · Alerta de falla de equipo — casos CP-12-xx del Sprint 3
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepararEntorno } from './ayuda.js';
import { revisarEquipos, registrarLectura } from '../src/modulos/alertas.js';

let ctx;
let tecnico;
let sensor;
const avisos = [];
const avisar = async (a) => avisos.push(a.mensaje);

beforeEach(async () => {
  avisos.length = 0;
  ctx = await prepararEntorno();
  tecnico = await ctx.iniciarSesion('tecnico@agroriego.test');
  sensor = (await ctx.pool.query(`SELECT id FROM dispositivos WHERE codigo = 'HS-0142'`)).rows[0].id;
});
afterEach(async () => {
  await ctx.pool.end();
});

const ultimaLecturaHace = (minutos) =>
  ctx.pool.query(`UPDATE dispositivos SET estado = 'EN_LINEA', ultima_lectura = $2 WHERE id = $1`, [
    sensor,
    new Date(ctx.reloj.actual.getTime() - minutos * 60_000),
  ]);
const estado = async () => (await ctx.pool.query('SELECT estado FROM dispositivos WHERE id = $1', [sensor])).rows[0].estado;

describe('HU-12 · Alerta de falla de equipo', () => {
  it('CP-12-01 · un sensor con más de 30 min sin lecturas pasa a «Sin conexión» y se avisa al técnico', async () => {
    await ultimaLecturaHace(31);
    const nuevas = await revisarEquipos(ctx.pool, ctx.reloj.actual, { avisar });
    expect(nuevas).toHaveLength(1);
    expect(await estado()).toBe('SIN_CONEXION');
    expect(avisos).toEqual(['HS-0142 lleva más de 30 minutos sin reportar']);

    const res = await tecnico.get('/api/alertas');
    expect(res.status).toBe(200);
    expect(res.body.alertas[0]).toMatchObject({ tipo: 'SIN_CONEXION', codigo: 'HS-0142', parcela: 'El Mezquite', atendida: false });
  });

  it('CP-12-02 · con 29 minutos sin lecturas sigue en línea y no hay aviso', async () => {
    await ultimaLecturaHace(29);
    expect(await revisarEquipos(ctx.pool, ctx.reloj.actual, { avisar })).toHaveLength(0);
    expect(await estado()).toBe('EN_LINEA');
    expect(avisos).toEqual([]);
  });

  it('CP-12-03 · el aviso no se repite en cada revisión mientras siga sin atender', async () => {
    await ultimaLecturaHace(40);
    await revisarEquipos(ctx.pool, ctx.reloj.actual, { avisar });
    await ultimaLecturaHace(45);
    await revisarEquipos(ctx.pool, ctx.reloj.actual, { avisar });
    expect(avisos).toHaveLength(1);
  });

  it('CP-12-04 · una batería menor a 15 % envía aviso de batería baja; 15 % no', async () => {
    const baja = await registrarLectura(ctx.pool, { dispositivoId: sensor, bateria: 12, ahora: ctx.reloj.actual }, { avisar });
    expect(baja.tipo).toBe('BATERIA_BAJA');
    expect(avisos).toEqual(['HS-0142 tiene batería baja (12 %)']);

    const valvula = (await ctx.pool.query(`SELECT id FROM dispositivos WHERE codigo = 'VL-0031'`)).rows[0].id;
    expect(await registrarLectura(ctx.pool, { dispositivoId: valvula, bateria: 15, ahora: ctx.reloj.actual }, { avisar })).toBeNull();
    expect(avisos).toHaveLength(1);
  });

  it('CP-12-05 · cuando el sensor vuelve a reportar, el aviso de «Sin conexión» queda atendido', async () => {
    await ultimaLecturaHace(31);
    await revisarEquipos(ctx.pool, ctx.reloj.actual, { avisar });
    await registrarLectura(ctx.pool, { dispositivoId: sensor, bateria: 80, ahora: ctx.reloj.actual });
    const res = await tecnico.get('/api/alertas');
    expect(res.body.alertas[0].atendida).toBe(true);
  });

  it('CP-12-06 · el técnico marca un aviso como atendido; el productor no ve la bandeja', async () => {
    await registrarLectura(ctx.pool, { dispositivoId: sensor, bateria: 5, ahora: ctx.reloj.actual });
    const { body } = await tecnico.get('/api/alertas');
    expect((await tecnico.post(`/api/alertas/${body.alertas[0].id}/atender`)).status).toBe(200);
    expect((await tecnico.get('/api/alertas')).body.alertas[0].atendida).toBe(true);

    const productor = await ctx.iniciarSesion('productor@agroriego.test');
    expect((await productor.get('/api/alertas')).status).toBe(403);
  });
});
