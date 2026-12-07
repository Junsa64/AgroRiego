// Capturas de la interfaz del Sprint 3 para la entrega. Sirve la PWA compilada (dist/) con una API
// SIMULADA de datos fijos y toma capturas en tamaño de celular. No usa el ambiente desplegado.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const dist = path.resolve('dist');
const salida = path.resolve('capturas');
const PRODUCTOR = { id: 1, nombre: 'Productor de prueba', correo: 'productor@agroriego.test', rol: 'PRODUCTOR' };
const TECNICO = { id: 3, nombre: 'Técnico de prueba', correo: 'tecnico@agroriego.test', rol: 'TECNICO' };

let modo = true;
let programas = [
  { id: 1, dias: [1, 3, 5], horaInicio: '06:00', minutos: 30 },
  { id: 2, dias: [2, 4], horaInicio: '19:30', minutos: 20 },
];
const riegos = [
  { id: 3, origen: 'AUTOMATICO', inicio: '2026-12-06T20:40:00Z', finPrevisto: null, fin: null },
  { id: 2, origen: 'PROGRAMADO', inicio: '2026-12-04T13:00:00Z', finPrevisto: '2026-12-04T13:30:00Z', fin: '2026-12-04T13:30:00Z' },
];

const api = (req, cuerpo) => {
  const rol = (req.headers.cookie ?? '').includes('rol=tecnico') ? TECNICO : PRODUCTOR;
  const ruta = req.url.replace(/^\/api/, '');
  if (ruta === '/auth/yo') return [200, { usuario: rol }];
  if (ruta === '/parcelas')
    return [200, { parcelas: [
      { id: 1, nombre: 'El Mezquite', superficieHa: 12, cultivo: 'Trigo', umbralHumedad: 35, productor: 'Productor de prueba' },
      { id: 2, nombre: 'Los Álamos', superficieHa: 5.5, cultivo: 'Garbanzo', umbralHumedad: 35, productor: 'Productor de prueba' },
    ] }];
  if (ruta === '/monitoreo/panel')
    return [200, { parcelas: [
      { id: 1, nombre: 'El Mezquite', humedad: 31.4, estado: 'BAJO_UMBRAL', ultimaLectura: '2026-12-06T20:40:00Z', umbralHumedad: 35, regando: 'AUTOMATICO' },
      { id: 2, nombre: 'Los Álamos', humedad: 42.8, estado: 'EN_RANGO', ultimaLectura: '2026-12-06T20:40:00Z', umbralHumedad: 35 },
    ] }];
  if (ruta === '/monitoreo/alertas')
    return [200, { alertas: [{ id: 1, parcelaId: 1, parcela: 'El Mezquite', leida: false, mensaje: 'El Mezquite: humedad de 31.4 %, debajo del umbral de 35 %' }] }];
  if (ruta === '/riego/parcelas/1' && req.method === 'GET')
    return [200, { parcela: { id: 1, nombre: 'El Mezquite' }, modoAutomatico: modo, umbralHumedad: 35, humedadObjetivo: 45,
      tieneValvula: true, valvula: { codigo: 'VL-0031', estado: 'EN_LINEA' }, programas, riegoActivo: modo ? riegos[0] : null, riegos: modo ? riegos : riegos.slice(1) }];
  if (ruta === '/riego/parcelas/1/automatico' && req.method === 'PUT') {
    modo = cuerpo.activo;
    return [200, { modoAutomatico: modo, umbralHumedad: 35, humedadObjetivo: 45 }];
  }
  if (ruta === '/riego/parcelas/1/programas' && req.method === 'POST') {
    const choque = programas.find((p) => p.dias.some((d) => cuerpo.dias.includes(d)));
    if (choque) return [409, { error: 'Este horario se empalma con el riego de las 06:00 (lun, mié, vie)' }];
    programas = [...programas, { id: 9, ...cuerpo }];
    return [201, { programa: programas.at(-1) }];
  }
  if (ruta === '/dispositivos')
    return [200, { dispositivos: [
      { id: 1, codigo: 'HS-0142', tipo: 'SENSOR', estado: 'SIN_CONEXION', parcela: 'El Mezquite', bateria: 64 },
      { id: 2, codigo: 'HS-0161', tipo: 'SENSOR', estado: 'EN_LINEA', parcela: 'Los Álamos', bateria: 12 },
      { id: 3, codigo: 'VL-0031', tipo: 'VALVULA', estado: 'EN_LINEA', parcela: 'El Mezquite' },
    ] }];
  if (ruta === '/alertas')
    return [200, { alertas: [
      { id: 1, tipo: 'SIN_CONEXION', mensaje: 'HS-0142 lleva más de 30 minutos sin reportar', parcela: 'El Mezquite', atendida: false },
      { id: 2, tipo: 'BATERIA_BAJA', mensaje: 'HS-0161 tiene batería baja (12 %)', parcela: 'Los Álamos', atendida: false },
    ] }];
  return [404, { error: 'Ruta no simulada' }];
};

const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const servidor = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) {
    let datos = '';
    for await (const trozo of req) datos += trozo;
    const [estado, json] = api(req, datos ? JSON.parse(datos) : undefined);
    res.writeHead(estado, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(json));
  }
  const archivo = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  try {
    const cuerpo = await readFile(archivo.endsWith(path.sep) || !path.extname(archivo) ? path.join(dist, 'index.html') : archivo);
    res.writeHead(200, { 'Content-Type': tipos[path.extname(archivo)] ?? 'text/html' });
    res.end(cuerpo);
  } catch {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(await readFile(path.join(dist, 'index.html')));
  }
});
await new Promise((r) => servidor.listen(4173, r));

const navegador = await chromium.launch();
const pagina = await navegador.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'es-MX', timezoneId: 'America/Hermosillo' });
const base = 'http://localhost:4173';
const capturar = async (nombre, completa = true) => {
  await pagina.waitForTimeout(600);
  await pagina.screenshot({ path: path.join(salida, `${nombre}.png`), fullPage: completa });
  console.log(`captura ${nombre}`);
};

await pagina.goto(`${base}/panel`);
await pagina.getByRole('heading', { name: 'Mis parcelas' }).waitFor();
await pagina.getByLabel('Humedad de El Mezquite').waitFor();
await capturar('01-panel-humedad-y-alertas');

await pagina.goto(`${base}/parcelas/1/riego`);
await pagina.getByRole('status').waitFor();
await capturar('02-riego-automatico-regando');

await pagina.getByRole('button', { name: 'Mié' }).click();
await pagina.getByRole('button', { name: 'Guardar programa' }).click();
await pagina.getByRole('alert').waitFor();
await pagina.getByRole('alert').scrollIntoViewIfNeeded();
await capturar('03-programa-empalmado', false);

await pagina.getByRole('button', { name: 'Desactivar modo automático' }).click();
await pagina.getByRole('button', { name: 'Iniciar riego', exact: true }).click();
await pagina.getByRole('button', { name: 'Sí, iniciar riego' }).waitFor();
await pagina.evaluate(() => window.scrollTo(0, 0));
await capturar('04a-riego-manual-confirmar', false);
await pagina.getByRole('button', { name: 'Activar modo automático', exact: true }).waitFor();
await pagina.evaluate(() => window.scrollTo(0, 0));
await capturar('04-modo-automatico-desactivado');

await pagina.context().addCookies([{ name: 'rol', value: 'tecnico', url: base }]);
await pagina.goto(`${base}/equipos`);
await pagina.getByRole('region', { name: 'Avisos de equipo' }).waitFor();
await capturar('05-avisos-del-tecnico');

await navegador.close();
servidor.close();
