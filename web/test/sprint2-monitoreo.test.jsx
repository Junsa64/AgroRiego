// Sprint 2 · interfaz de HU-05 (panel de humedad), HU-07 (riego manual) y HU-11 (alertas de humedad crítica)
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { montar, simularApi, conSesion, PRODUCTOR } from './utilidades.jsx';

const parcelas = [
  { id: 1, nombre: 'El Mezquite', superficieHa: 12, cultivo: 'Trigo', umbralHumedad: 35 },
  { id: 2, nombre: 'La Noria', superficieHa: 8, cultivo: 'Maíz', umbralHumedad: 35 },
];
const riegoBase = {
  parcela: { id: 1, nombre: 'El Mezquite' },
  modoAutomatico: false,
  umbralHumedad: 35,
  humedadObjetivo: 45,
  tieneValvula: true,
  valvula: { codigo: 'VL-0031', estado: 'EN_LINEA' },
  programas: [],
  riegoActivo: null,
  riegos: [],
};

describe('HU-05 · Panel de humedad', () => {
  it('CP-05-01 y CP-05-03 · cada parcela muestra su humedad, la hora y el estado en texto', async () => {
    simularApi({
      ...conSesion(PRODUCTOR),
      'GET /parcelas': [200, { parcelas }],
      'GET /monitoreo/panel': [200, { parcelas: [
        { id: 1, nombre: 'El Mezquite', humedad: 30.5, estado: 'BAJO_UMBRAL', ultimaLectura: '2026-12-06T20:40:00Z', umbralHumedad: 35 },
        { id: 2, nombre: 'La Noria', humedad: 41, estado: 'EN_RANGO', ultimaLectura: '2026-12-06T20:40:00Z', umbralHumedad: 35 },
      ] }],
      'GET /monitoreo/alertas': [200, { alertas: [] }],
    });
    montar('/panel');
    const mezquite = await screen.findByLabelText('Humedad de El Mezquite');
    expect(within(mezquite).getByText('30.5 %')).toBeInTheDocument();
    expect(within(mezquite).getByText('Bajo umbral')).toBeInTheDocument();
    expect(within(mezquite).getByText(/Última lectura/)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Humedad de La Noria')).getByText('En rango')).toBeInTheDocument();
  });
});

describe('HU-11 · Alerta de humedad crítica', () => {
  it('CP-11-01 y CP-11-04 · la alerta aparece en la bandeja y lleva al detalle con la opción de regar', async () => {
    const { llamadas } = simularApi({
      ...conSesion(PRODUCTOR),
      'GET /parcelas': [200, { parcelas }],
      'GET /monitoreo/panel': [200, { parcelas: [] }],
      'GET /monitoreo/alertas': [200, { alertas: [
        { id: 5, parcelaId: 1, parcela: 'El Mezquite', leida: false, mensaje: 'El Mezquite: humedad de 30 %, debajo del umbral de 35 %' },
      ] }],
      'POST /monitoreo/alertas/5/leida': [200, { ok: true }],
      'GET /riego/parcelas/1': [200, riegoBase],
    });
    const u = userEvent.setup();
    montar('/panel');
    const bandeja = await screen.findByRole('region', { name: 'Alertas de humedad' });
    await u.click(within(bandeja).getByText('El Mezquite: humedad de 30 %, debajo del umbral de 35 %'));
    expect(llamadas.some((l) => l.metodo === 'POST' && l.ruta === '/monitoreo/alertas/5/leida')).toBe(true);
    expect(await screen.findByRole('button', { name: 'Iniciar riego' })).toBeInTheDocument();
  });
});

describe('HU-07 · Riego manual', () => {
  it('CP-07-01 · «Iniciar riego» pide confirmar y después envía INICIAR', async () => {
    let activo = null;
    const { llamadas } = simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': () => [200, { ...riegoBase, riegoActivo: activo }],
      'POST /monitoreo/parcelas/1/riego': (cuerpo) => {
        activo = { id: 1, origen: 'MANUAL', inicio: '2026-12-06T20:00:00Z', fin: null };
        return [201, { estado: 'REGANDO', cuerpo }];
      },
    });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Iniciar riego' }));
    expect(llamadas.some((l) => l.metodo === 'POST')).toBe(false);
    await u.click(screen.getByRole('button', { name: 'Sí, iniciar riego' }));
    expect(llamadas.find((l) => l.metodo === 'POST').cuerpo).toEqual({ accion: 'INICIAR' });
    expect(await screen.findByText('Regando (Manual)')).toBeInTheDocument();
  });

  it('CP-07-02 · «Detener» cierra el riego y muestra la duración', async () => {
    simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': [200, { ...riegoBase, riegoActivo: { id: 1, origen: 'MANUAL', inicio: '2026-12-06T20:00:00Z', fin: null } }],
      'POST /monitoreo/parcelas/1/riego': [200, { estado: 'DETENIDO', duracionMin: 12 }],
    });
    const u = userEvent.setup();
    montar('/parcelas/1/riego');
    await u.click(await screen.findByRole('button', { name: 'Detener' }));
    expect(await screen.findByText('Riego detenido. Duración: 12 min')).toBeInTheDocument();
  });

  it('CP-07-03 · con la válvula sin conexión el botón está deshabilitado y dice «Equipo sin conexión»', async () => {
    simularApi({
      ...conSesion(PRODUCTOR),
      'GET /riego/parcelas/1': [200, { ...riegoBase, valvula: { codigo: 'VL-0031', estado: 'SIN_CONEXION' } }],
    });
    montar('/parcelas/1/riego');
    expect(await screen.findByRole('button', { name: 'Iniciar riego' })).toBeDisabled();
    expect(screen.getByText('Equipo sin conexión')).toBeInTheDocument();
  });
});
