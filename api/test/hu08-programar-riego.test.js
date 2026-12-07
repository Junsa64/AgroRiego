// HU-08 · Programar riego por horario — casos CP-08-xx del Sprint 3
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepararEntorno } from './ayuda.js';
import { ejecutarProgramas, seEmpalman, horaLocal } from '../src/modulos/riego.js';

let ctx;
let productor;
let mezquite;

// 2026-11-02 15:00 UTC = lunes 08:00 en Navojoa (UTC-7)
const enHoraLocal = (fechaIso) => new Date(fechaIso);

beforeEach(async () => {
  ctx = await prepararEntorno();
  productor = await ctx.iniciarSesion('productor@agroriego.test');
  mezquite = ctx.semilla.parcelas['El Mezquite'];
});
afterEach(async () => {
  await ctx.pool.end();
});

const crear = (cuerpo, parcela = mezquite, agente = productor) =>
  agente.post(`/api/riego/parcelas/${parcela}/programas`).send(cuerpo);

describe('HU-08 · Programar riego por horario', () => {
  it('la hora local se calcula en la zona de Sonora', () => {
    expect(horaLocal(enHoraLocal('2026-11-02T15:00:00Z'))).toEqual({ dia: 1, minuto: 8 * 60 });
  });

  it('CP-08-01 · crear un programa lo guarda y aparece en la agenda de la parcela', async () => {
    const res = await crear({ dias: [1, 3, 5], horaInicio: '06:00', minutos: 30 });
    expect(res.status).toBe(201);
    expect(res.body.programa).toMatchObject({ dias: [1, 3, 5], horaInicio: '06:00', minutos: 30 });

    const agenda = await productor.get(`/api/riego/parcelas/${mezquite}`);
    expect(agenda.status).toBe(200);
    expect(agenda.body.programas).toHaveLength(1);
    expect(agenda.body.programas[0].horaInicio).toBe('06:00');
  });

  it('CP-08-02 · sin días, con hora inválida o duración 0 no se guarda y marca los campos', async () => {
    const res = await crear({ dias: [], horaInicio: '25:00', minutos: 0 });
    expect(res.status).toBe(400);
    expect(res.body.campos).toMatchObject({
      dias: 'Elige al menos un día',
      horaInicio: 'Captura la hora de inicio (HH:MM)',
      minutos: 'La duración debe ser de 1 a 720 minutos',
    });
  });

  it('CP-08-03 · a la hora programada se abre la válvula y se cierra al cumplir la duración', async () => {
    await crear({ dias: [1], horaInicio: '08:00', minutos: 10 });

    const inicio = await ejecutarProgramas(ctx.pool, ctx.valvulas, enHoraLocal('2026-11-02T15:00:00Z'));
    expect(inicio.iniciados).toHaveLength(1);
    expect(inicio.iniciados[0].origen).toBe('PROGRAMADO');
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);

    // Un minuto después no se vuelve a abrir
    await ejecutarProgramas(ctx.pool, ctx.valvulas, enHoraLocal('2026-11-02T15:01:00Z'));
    expect(ctx.comandos).toEqual(['ABRIR VL-0031']);

    const fin = await ejecutarProgramas(ctx.pool, ctx.valvulas, enHoraLocal('2026-11-02T15:10:00Z'));
    expect(fin.terminados).toHaveLength(1);
    expect(ctx.comandos).toEqual(['ABRIR VL-0031', 'CERRAR VL-0031']);

    const agenda = await productor.get(`/api/riego/parcelas/${mezquite}`);
    expect(agenda.body.riegoActivo).toBeNull();
    expect(agenda.body.riegos[0]).toMatchObject({ origen: 'PROGRAMADO' });
    expect(agenda.body.riegos[0].fin).not.toBeNull();
  });

  it('CP-08-04 · un día que no está en el programa no se riega', async () => {
    await crear({ dias: [2], horaInicio: '08:00', minutos: 10 });
    const r = await ejecutarProgramas(ctx.pool, ctx.valvulas, enHoraLocal('2026-11-02T15:00:00Z'));
    expect(r.iniciados).toHaveLength(0);
    expect(ctx.comandos).toEqual([]);
  });

  it('CP-08-05 · un segundo programa que se empalma en la misma parcela avisa del conflicto', async () => {
    await crear({ dias: [1, 3], horaInicio: '06:00', minutos: 30 });
    const choque = await crear({ dias: [3], horaInicio: '06:15', minutos: 20 });
    expect(choque.status).toBe(409);
    expect(choque.body.error).toBe('Este horario se empalma con el riego de las 06:00 (lun, mié)');

    const otroDia = await crear({ dias: [2], horaInicio: '06:15', minutos: 20 });
    expect(otroDia.status).toBe(201);
    const despues = await crear({ dias: [1], horaInicio: '06:30', minutos: 15 });
    expect(despues.status).toBe(201);
  });

  it('CP-08-06 · el empalme se calcula por días compartidos y horarios traslapados', () => {
    const a = { dias: [1], horaInicio: '06:00', minutos: 30 };
    expect(seEmpalman(a, { dias: [1], horaInicio: '06:29', minutos: 5 })).toBe(true);
    expect(seEmpalman(a, { dias: [1], horaInicio: '06:30', minutos: 5 })).toBe(false);
    expect(seEmpalman(a, { dias: [2], horaInicio: '06:10', minutos: 5 })).toBe(false);
  });

  it('CP-08-07 · otro productor no ve ni programa riegos en una parcela ajena', async () => {
    const otro = await ctx.iniciarSesion('productor2@agroriego.test');
    expect((await otro.get(`/api/riego/parcelas/${mezquite}`)).status).toBe(404);
    expect((await crear({ dias: [1], horaInicio: '06:00', minutos: 10 }, mezquite, otro)).status).toBe(404);
  });

  it('CP-08-08 · se puede borrar un programa', async () => {
    const { body } = await crear({ dias: [1], horaInicio: '06:00', minutos: 10 });
    const res = await productor.delete(`/api/riego/parcelas/${mezquite}/programas/${body.programa.id}`);
    expect(res.status).toBe(204);
    expect((await productor.get(`/api/riego/parcelas/${mezquite}`)).body.programas).toHaveLength(0);
  });
});
