// HU-09 · Riego automático por umbral de humedad — casos CP-09-xx del Sprint 3
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepararEntorno } from './ayuda.js';
import { evaluarHumedad, ejecutarProgramas } from '../src/modulos/riego.js';

let ctx;
let productor;
let mezquite;

beforeEach(async () => {
  ctx = await prepararEntorno();
  productor = await ctx.iniciarSesion('productor@agroriego.test');
  mezquite = ctx.semilla.parcelas['El Mezquite'];
});
afterEach(async () => {
  await ctx.pool.end();
});

const activar = (cuerpo) => productor.put(`/api/riego/parcelas/${mezquite}/automatico`).send(cuerpo);
const lectura = (humedad) =>
  evaluarHumedad(ctx.pool, ctx.valvulas, { parcelaId: mezquite, humedad, ahora: ctx.reloj.actual });

describe('HU-09 · Riego automático por umbral de humedad', () => {
  it('CP-09-01 · con umbral de 35 %, una lectura de 30 % inicia el riego automático', async () => {
    const res = await activar({ activo: true, umbralHumedad: 35, humedadObjetivo: 45 });
    expect(res.status).toBe(200);
    const r = await lectura(30);
    expect(r.accion).toBe('INICIO');
    expect(r.riego.origen).toBe('AUTOMATICO');
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);
  });

  it('CP-09-02 · el riego se detiene cuando la humedad llega al nivel objetivo', async () => {
    await activar({ activo: true, umbralHumedad: 35, humedadObjetivo: 45 });
    await lectura(30);
    expect((await lectura(40)).accion).toBe('NINGUNA');
    expect((await lectura(45)).accion).toBe('FIN');
    expect(ctx.comandos).toEqual(['ABRIR VL-0031', 'CERRAR VL-0031']);
  });

  it('CP-09-03 · con el modo automático desactivado no riega por humedad, pero el programado sí funciona', async () => {
    await activar({ activo: false });
    expect((await lectura(20)).accion).toBe('NINGUNA');
    expect(ctx.comandos).toEqual([]);

    await productor
      .post(`/api/riego/parcelas/${mezquite}/programas`)
      .send({ dias: [1], horaInicio: '08:00', minutos: 5 });
    await ejecutarProgramas(ctx.pool, ctx.valvulas, new Date('2026-11-02T15:00:00Z'));
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);
  });

  it('CP-09-04 · al desactivar el modo se detiene el riego automático en curso', async () => {
    await activar({ activo: true });
    await lectura(20);
    const res = await activar({ activo: false });
    expect(res.status).toBe(200);
    expect(ctx.comandos).toEqual(['ABRIR VL-0031', 'CERRAR VL-0031']);
    const agenda = await productor.get(`/api/riego/parcelas/${mezquite}`);
    expect(agenda.body.modoAutomatico).toBe(false);
    expect(agenda.body.riegoActivo).toBeNull();
  });

  it('CP-09-05 · un nivel objetivo menor o igual al umbral no se guarda', async () => {
    const res = await activar({ activo: true, umbralHumedad: 40, humedadObjetivo: 40 });
    expect(res.status).toBe(400);
    expect(res.body.campos.humedadObjetivo).toBe('El nivel objetivo debe ser mayor que el umbral');
  });

  it('CP-09-06 · si ya hay un riego programado en curso, la humedad baja no abre un segundo riego', async () => {
    await activar({ activo: true });
    await productor
      .post(`/api/riego/parcelas/${mezquite}/programas`)
      .send({ dias: [1], horaInicio: '08:00', minutos: 30 });
    await ejecutarProgramas(ctx.pool, ctx.valvulas, new Date('2026-11-02T15:00:00Z'));
    expect((await lectura(20)).accion).toBe('NINGUNA');
    // Y una humedad alta no corta el riego programado
    expect((await lectura(60)).accion).toBe('NINGUNA');
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);
  });

  it('CP-09-07 · una parcela sin válvula no inicia riego', async () => {
    const laNoria = ctx.semilla.parcelas['La Noria'];
    await productor.put(`/api/riego/parcelas/${laNoria}/automatico`).send({ activo: true });
    const r = await evaluarHumedad(ctx.pool, ctx.valvulas, { parcelaId: laNoria, humedad: 10, ahora: ctx.reloj.actual });
    expect(r.accion).toBe('NINGUNA');
    expect(ctx.comandos).toEqual([]);
  });
});
