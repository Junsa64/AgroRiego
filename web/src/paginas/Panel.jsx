// P2 · Panel de parcelas del productor: parcelas (HU-03), humedad en tiempo real (HU-05) y alertas (HU-11)
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useSesion } from '../sesion.jsx';
import { IconoMas } from '../componentes/Iconos.jsx';

export default function Panel() {
  const { usuario, cerrarSesion } = useSesion();
  const [parcelas, setParcelas] = useState(null);
  const [error, setError] = useState('');
  const [humedades, setHumedades] = useState({});
  const [alertas, setAlertas] = useState([]);
  const vistas = useRef(null);

  // HU-05 y HU-11: humedad y alertas se consultan cada 10 s, sin recargar la página
  const actualizar = useCallback(() => {
    api('/monitoreo/panel')
      .then((d) => setHumedades(Object.fromEntries(d.parcelas.map((p) => [p.id, p]))))
      .catch(() => {});
    api('/monitoreo/alertas')
      .then((d) => {
        const nuevas = d.alertas.filter((a) => !a.leida && vistas.current && !vistas.current.has(a.id));
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          nuevas.forEach((a) => new Notification('Humedad crítica', { body: a.mensaje }));
        }
        vistas.current = new Set(d.alertas.map((a) => a.id));
        setAlertas(d.alertas);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    api('/parcelas')
      .then((d) => setParcelas(d.parcelas))
      .catch((err) => setError(err.message));
    actualizar();
    const intervalo = setInterval(actualizar, 10000);
    return () => clearInterval(intervalo);
  }, [actualizar]);

  const abrirAlerta = (a) => {
    api(`/monitoreo/alertas/${a.id}/leida`, { metodo: 'POST' }).catch(() => {});
  };
  const pendientes = alertas.filter((a) => !a.leida);
  const puedeNotificar = typeof Notification !== 'undefined' && Notification.permission === 'default';

  const superficieTotal = (parcelas ?? []).reduce((s, p) => s + p.superficieHa, 0);

  return (
    <div className="pantalla">
      <header className="encabezado">
        <div>
          <p className="nota">Hola, {usuario?.nombre}</p>
          <h1>Mis parcelas</h1>
        </div>
        <Link to="/parcelas/nueva" className="boton-icono primario" aria-label="Registrar parcela">
          <IconoMas />
        </Link>
      </header>

      {error && <p className="alerta" role="alert">{error}</p>}

      {pendientes.length > 0 && (
        <section aria-label="Alertas de humedad" className="bandeja">
          <h2 className="subtitulo">Alertas</h2>
          <ul className="lista">
            {pendientes.map((a) => (
              <li key={a.id}>
                <Link to={`/parcelas/${a.parcelaId}/riego`} className="tarjeta-equipo aviso-critico" onClick={() => abrirAlerta(a)}>
                  <span>
                    <span className="nombre">Humedad crítica</span>
                    <span className="detalle">{a.mensaje}</span>
                  </span>
                  <span className="pastilla critico">Regar</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {puedeNotificar && (
        <button type="button" className="enlace" onClick={() => Notification.requestPermission()}>
          Activar notificaciones de humedad crítica
        </button>
      )}
      {parcelas === null && !error && <p className="cargando">Cargando parcelas…</p>}

      {parcelas && (
        <>
          <div className="resumen">
            <div className="tarjeta-dato">
              <strong>{parcelas.length}</strong>
              <span>Parcelas</span>
            </div>
            <div className="tarjeta-dato">
              <strong>{superficieTotal.toLocaleString('es-MX', { maximumFractionDigits: 1 })} ha</strong>
              <span>Superficie total</span>
            </div>
          </div>

          {parcelas.length === 0 ? (
            <div className="vacio">
              <p>Todavía no registras parcelas.</p>
              <Link to="/parcelas/nueva" className="boton primario">Registrar mi primera parcela</Link>
            </div>
          ) : (
            <ul className="lista" aria-label="Parcelas">
              {parcelas.map((p) => (
                <li key={p.id}>
                  <Link to={`/parcelas/${p.id}`} className="tarjeta-parcela">
                    <span className="nombre">{p.nombre}</span>
                    <span className="detalle">
                      {p.cultivo} · {p.superficieHa.toLocaleString('es-MX', { maximumFractionDigits: 2 })} ha
                    </span>
                    <span className="detalle">Umbral de humedad: {p.umbralHumedad} %</span>
                    <Humedad dato={humedades[p.id]} />
                  </Link>
                  <Link to={`/parcelas/${p.id}/riego`} className="enlace-riego">
                    Riego de {p.nombre}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <button type="button" className="enlace centrada" onClick={cerrarSesion}>Cerrar sesión</button>
    </div>
  );
}

const ESTADO_HUMEDAD = {
  BAJO_UMBRAL: { texto: 'Bajo umbral', clase: 'critico' },
  EN_RANGO: { texto: 'En rango', clase: 'bien' },
  SIN_LECTURAS: { texto: 'Sin lecturas', clase: 'neutro' },
};

// HU-05 · Humedad actual: cifra grande, estado en texto y color, y la hora de la última lectura
function Humedad({ dato }) {
  if (!dato) return null;
  const estado = ESTADO_HUMEDAD[dato.estado] ?? ESTADO_HUMEDAD.SIN_LECTURAS;
  return (
    <span className={`humedad ${estado.clase}`} aria-label={`Humedad de ${dato.nombre}`}>
      <strong className="cifra">{dato.humedad == null ? '—' : `${dato.humedad} %`}</strong>
      <span className={`pastilla ${estado.clase}`}>{estado.texto}</span>
      {dato.regando && <span className="pastilla agua">Regando</span>}
      {dato.ultimaLectura && (
        <span className="detalle">
          Última lectura {new Date(dato.ultimaLectura).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
    </span>
  );
}
