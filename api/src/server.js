import { crearApp } from './app.js';
import { crearPool } from './db.js';
import { migrar } from './migrate.js';
import { iniciarAdaptadorIoT, crearValvulasMqtt } from './iot/adaptador.js';
import { ejecutarProgramas, evaluarHumedad } from './modulos/riego.js';
import { revisarEquipos, registrarLectura } from './modulos/alertas.js';
import { registrarHumedad } from './modulos/monitoreo.js';

const pool = crearPool();
await migrar(pool);

// El adaptador IoT recibe lecturas y publica comandos de válvula; las válvulas se crean después de conectarlo.
let valvulas;
const avisar = async (alerta) => console.log(`[aviso al técnico] ${alerta.mensaje}`);
const cliente = iniciarAdaptadorIoT({
  pool,
  alProcesar: async (lectura) => {
    const ahora = new Date();
    await registrarLectura(pool, { dispositivoId: lectura.dispositivoId, bateria: lectura.bateria, ahora }, { avisar });
    if (lectura.tipo === 'SENSOR') {
      await registrarHumedad(pool, { parcelaId: lectura.parcelaId, humedad: lectura.humedad, ahora }, {
        notificar: async (a) => console.log(`[alerta al productor] ${a.parcela_nombre}: humedad ${a.humedad} %`),
      });
      await evaluarHumedad(pool, valvulas, { parcelaId: lectura.parcelaId, humedad: lectura.humedad, ahora });
    }
  },
});
valvulas = crearValvulasMqtt(cliente);

const app = crearApp({ pool, valvulas });
const puerto = Number(process.env.PORT ?? 3000);
app.listen(puerto, () => console.log(`API de AgroRiego escuchando en el puerto ${puerto}`));

// Cada minuto: programas de riego (HU-08) y equipos sin reportar (HU-12).
setInterval(async () => {
  const ahora = new Date();
  try {
    await ejecutarProgramas(pool, valvulas, ahora);
    await revisarEquipos(pool, ahora, { avisar });
  } catch (error) {
    console.error('Error en las tareas programadas', error);
  }
}, 60_000);
