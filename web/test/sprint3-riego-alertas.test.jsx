// Sprint 3 · interfaz de HU-08 (programar riego), HU-09 (modo automático) y HU-12 (avisos de equipo)
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { montar, simularApi, conSesion, PRODUCTOR, TECNICO } from './utilidades.jsx';

const riegoBase = {
  parcela: { id: 1, nombre: 'El Mezquite' },
  modoAutomatico: false,
  umbralHumedad: 35,
  humedadObjetivo: 45,
  tieneValvula: true,
  programas: [],
  riegoActivo: null,
  riegos: [],
};

describe('Sprint 3 · Programar riego y modo automático', () => {
  it('CP-08-01 · crear un programa envía días, hora y duración y lo muestra en la agenda', async () => {
    let programas = [];
    const { llamadas } = simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': () => [200, { ...riegoBase, programas }],
      'POST /riego/parcelas/1/programas': (cuerpo) => {
        programas = [{ id: 7, ...cuerpo }];
        return [201, { programa: programas[0] }];
      },
    });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Lun' }));
    await u.click(screen.getByRole('button', { name: 'Mié' }));
    const hora = screen.getByLabelText('Hora de inicio');
    await u.clear(hora);
    await u.type(hora, '06:30');
    await u.click(screen.getByRole('button', { name: 'Guardar programa' }));

    expect(llamadas.find((l) => l.metodo === 'POST').cuerpo).toEqual({ dias: [1, 3], horaInicio: '06:30', minutos: 30 });
    const agenda = await screen.findByRole('list', { name: 'Programas' });
    expect(within(agenda).getByText('06:30 · 30 min')).toBeInTheDocument();
    expect(within(agenda).getByText('Lun, Mié')).toBeInTheDocument();
  });

  it('CP-08-02 · sin días no envía y pide elegir al menos uno', async () => {
    const { llamadas } = simularApi({ ...conSesion(PRODUCTOR), 'GET /riego/parcelas/1': [200, riegoBase] });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Guardar programa' }));
    expect(screen.getByText('Elige al menos un día')).toBeInTheDocument();
    expect(llamadas.some((l) => l.metodo === 'POST')).toBe(false);
  });

  it('CP-08-05 · si el horario se empalma muestra el aviso del servidor', async () => {
    simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': [200, riegoBase],
      'POST /riego/parcelas/1/programas': [409, { error: 'Este horario se empalma con el riego de las 06:00 (lun, mié)' }],
    });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Lun' }));
    await u.click(screen.getByRole('button', { name: 'Guardar programa' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Este horario se empalma con el riego de las 06:00 (lun, mié)');
  });

  it('CP-09-01 · activar el modo automático envía el umbral y el nivel objetivo', async () => {
    let modo = false;
    const { llamadas } = simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': () => [200, { ...riegoBase, modoAutomatico: modo }],
      'PUT /riego/parcelas/1/automatico': (cuerpo) => {
        modo = cuerpo.activo;
        return [200, { modoAutomatico: modo }];
      },
    });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Activar modo automático' }));
    expect(llamadas.find((l) => l.metodo === 'PUT').cuerpo).toEqual({ activo: true, umbralHumedad: 35, humedadObjetivo: 45 });
    expect(await screen.findByRole('button', { name: 'Desactivar modo automático' })).toBeInTheDocument();
    expect(screen.getByText('Activado')).toBeInTheDocument();
  });

  it('CP-09-02 · el estado de riego se dice con texto: «Regando (Automático)»', async () => {
    simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': [
        200,
        { ...riegoBase, modoAutomatico: true, riegoActivo: { id: 1, origen: 'AUTOMATICO', inicio: '2026-12-06T13:00:00Z', fin: null } },
      ],
    });
    montar('/parcelas/1/riego');
    expect(await screen.findByRole('status')).toHaveTextContent('Regando (Automático)');
  });
});

describe('Sprint 3 · Avisos de falla de equipo (HU-12)', () => {
  it('CP-12-01 · el técnico ve el aviso «Sin conexión» y puede marcarlo como atendido', async () => {
    const { llamadas } = simularApi({
      ...conSesion(TECNICO),
      'GET /parcelas': [200, { parcelas: [] }],
      'GET /dispositivos': [200, { dispositivos: [{ id: 1, codigo: 'HS-0142', tipo: 'SENSOR', estado: 'SIN_CONEXION', parcela: 'El Mezquite' }] }],
      'GET /alertas': [
        200,
        { alertas: [{ id: 9, tipo: 'SIN_CONEXION', mensaje: 'HS-0142 lleva más de 30 minutos sin reportar', parcela: 'El Mezquite', atendida: false }] },
      ],
      'POST /alertas/9/atender': [200, { ok: true }],
    });
    const u = userEvent.setup();
    montar('/equipos');
    const avisos = await screen.findByRole('region', { name: 'Avisos de equipo' });
    expect(within(avisos).getByText('HS-0142 lleva más de 30 minutos sin reportar · El Mezquite')).toBeInTheDocument();
    expect(screen.getAllByText('Sin conexión').length).toBeGreaterThan(0);
    await u.click(within(avisos).getByRole('button', { name: 'Atendido' }));
    expect(llamadas.some((l) => l.metodo === 'POST' && l.ruta === '/alertas/9/atender')).toBe(true);
  });

  it('CP-12-04 · el aviso de batería baja se muestra con su texto', async () => {
    simularApi({
      ...conSesion(TECNICO),
      'GET /parcelas': [200, { parcelas: [] }],
      'GET /dispositivos': [200, { dispositivos: [] }],
      'GET /alertas': [200, { alertas: [{ id: 3, tipo: 'BATERIA_BAJA', mensaje: 'HS-0142 tiene batería baja (12 %)', atendida: false }] }],
    });
    montar('/equipos');
    expect(await screen.findByText('Batería baja')).toBeInTheDocument();
    expect(screen.getByText('HS-0142 tiene batería baja (12 %)')).toBeInTheDocument();
  });
});
