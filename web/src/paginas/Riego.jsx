// Riego de una parcela · Sprint 3: HU-08 programar riego (T3.3) y HU-09 modo automático (T3.7)
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Campo } from './Login.jsx';
import { IconoAtras } from '../componentes/Iconos.jsx';

export const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const ORIGEN = { MANUAL: 'Manual', PROGRAMADO: 'Programado', AUTOMATICO: 'Automático' };
const hora = (iso) => new Date(iso).toLocaleString('es-MX', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

export default function Riego() {
  const { id } = useParams();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [dias, setDias] = useState([]);
  const [horaInicio, setHoraInicio] = useState('06:00');
  const [minutos, setMinutos] = useState('30');
  const [errores, setErrores] = useState({});
  const [aviso, setAviso] = useState('');
  const [umbral, setUmbral] = useState('35');
  const [objetivo, setObjetivo] = useState('45');
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState('');

  const cargar = useCallback(() => {
    api(`/riego/parcelas/${id}`)
      .then((d) => {
        setDatos(d);
        setUmbral(String(d.umbralHumedad));
        setObjetivo(String(d.humedadObjetivo));
      })
      .catch((err) => setError(err.message));
  }, [id]);
  useEffect(cargar, [cargar]);

  const alternarDia = (d) => setDias((actual) => (actual.includes(d) ? actual.filter((x) => x !== d) : [...actual, d].sort()));

  const guardarPrograma = async (e) => {
    e.preventDefault();
    setAviso('');
    const faltan = {};
    if (!dias.length) faltan.dias = 'Elige al menos un día';
    if (!horaInicio) faltan.horaInicio = 'Captura la hora de inicio (HH:MM)';
    if (!(Number(minutos) >= 1)) faltan.minutos = 'La duración debe ser de 1 a 720 minutos';
    setErrores(faltan);
    if (Object.keys(faltan).length) return;
    try {
      await api(`/riego/parcelas/${id}/programas`, {
        metodo: 'POST',
        cuerpo: { dias, horaInicio, minutos: Number(minutos) },
      });
      setDias([]);
      cargar();
    } catch (err) {
      setErrores(err.campos ?? {});
      setAviso(err.message);
    }
  };

  const borrar = async (programaId) => {
    await api(`/riego/parcelas/${id}/programas/${programaId}`, { metodo: 'DELETE' }).catch((err) => setAviso(err.message));
    cargar();
  };

  const guardarAutomatico = async (activo) => {
    setAviso('');
    try {
      await api(`/riego/parcelas/${id}/automatico`, {
        metodo: 'PUT',
        cuerpo: { activo, umbralHumedad: Number(umbral), humedadObjetivo: Number(objetivo) },
      });
      cargar();
    } catch (err) {
      setErrores(err.campos ?? {});
      setAviso(err.message);
    }
  };

  // HU-07 · Riego manual con confirmación
  const riegoManual = async (accion) => {
    setAviso('');
    setResultado('');
    try {
      const r = await api(`/monitoreo/parcelas/${id}/riego`, { metodo: 'POST', cuerpo: { accion } });
      setConfirmando(false);
      if (r.duracionMin != null) setResultado(`Riego detenido. Duración: ${r.duracionMin} min`);
      cargar();
    } catch (err) {
      setConfirmando(false);
      setAviso(err.message);
    }
  };

  if (error) return <p className="alerta" role="alert">{error}</p>;
  if (!datos) return <p className="cargando">Cargando riego…</p>;

  return (
    <div className="pantalla">
      <header className="encabezado">
        <Link to="/panel" className="boton-icono" aria-label="Volver al panel">
          <IconoAtras />
        </Link>
        <h1 className="titulo-centro">Riego · {datos.parcela.nombre}</h1>
      </header>

      <p className={`pastilla ${datos.riegoActivo ? 'agua' : 'neutro'}`} role="status">
        {datos.riegoActivo ? `Regando (${ORIGEN[datos.riegoActivo.origen]})` : 'Sin riego en curso'}
      </p>
      {!datos.tieneValvula && <p className="alerta">Esta parcela no tiene válvula vinculada: pide al técnico que la instale.</p>}
      {aviso && <p className="alerta" role="alert">{aviso}</p>}

      <section className="tarjeta formulario" aria-label="Riego manual">
        <h2>Riego manual</h2>
        {datos.valvula && datos.valvula.estado !== 'EN_LINEA' ? (
          <>
            <button type="button" className="boton primario" disabled>Iniciar riego</button>
            <p className="nota">Equipo sin conexión</p>
          </>
        ) : datos.riegoActivo ? (
          <button type="button" className="boton secundario" onClick={() => riegoManual('DETENER')}>Detener</button>
        ) : confirmando ? (
          <div className="dos-columnas">
            <button type="button" className="boton secundario" onClick={() => setConfirmando(false)}>Cancelar</button>
            <button type="button" className="boton agua" onClick={() => riegoManual('INICIAR')}>Sí, iniciar riego</button>
          </div>
        ) : (
          <button type="button" className="boton primario" disabled={!datos.tieneValvula} onClick={() => setConfirmando(true)}>
            Iniciar riego
          </button>
        )}
        {resultado && <p className="exito">{resultado}</p>}
      </section>

      <section className="tarjeta formulario" aria-label="Riego automático">
        <h2>Riego automático por humedad</h2>
        <div className="dos-columnas">
          <Campo id="umbral" etiqueta="Regar debajo de (%)" error={errores.umbralHumedad}>
            <input id="umbral" type="number" inputMode="numeric" value={umbral} onChange={(e) => setUmbral(e.target.value)} />
          </Campo>
          <Campo id="objetivo" etiqueta="Detener al llegar a (%)" error={errores.humedadObjetivo}>
            <input id="objetivo" type="number" inputMode="numeric" value={objetivo} onChange={(e) => setObjetivo(e.target.value)} />
          </Campo>
        </div>
        <p className="nota">Modo automático: <strong>{datos.modoAutomatico ? 'Activado' : 'Desactivado'}</strong></p>
        <button type="button" className={`boton ${datos.modoAutomatico ? 'secundario' : 'primario'}`} onClick={() => guardarAutomatico(!datos.modoAutomatico)}>
          {datos.modoAutomatico ? 'Desactivar modo automático' : 'Activar modo automático'}
        </button>
      </section>

      <h2 className="subtitulo">Programas de riego</h2>
      {datos.programas.length === 0 ? (
        <p className="nota">Todavía no hay riegos programados.</p>
      ) : (
        <ul className="lista" aria-label="Programas">
          {datos.programas.map((p) => (
            <li key={p.id} className="tarjeta-equipo">
              <div>
                <span className="nombre">{p.horaInicio} · {p.minutos} min</span>
                <span className="detalle">{p.dias.map((d) => DIAS[d]).join(', ')}</span>
              </div>
              <button type="button" className="enlace" onClick={() => borrar(p.id)} aria-label={`Borrar programa de las ${p.horaInicio}`}>
                Borrar
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="tarjeta formulario" onSubmit={guardarPrograma} noValidate aria-label="Nuevo programa">
        <h2>Nuevo programa</h2>
        <fieldset className="dias">
          <legend className="etiqueta">Días</legend>
          {DIAS.map((nombre, d) => (
            <button key={nombre} type="button" className={`chip${dias.includes(d) ? ' activo' : ''}`} aria-pressed={dias.includes(d)} onClick={() => alternarDia(d)}>
              {nombre}
            </button>
          ))}
          {errores.dias && <span className="error-campo">{errores.dias}</span>}
        </fieldset>
        <div className="dos-columnas">
          <Campo id="hora" etiqueta="Hora de inicio" error={errores.horaInicio}>
            <input id="hora" type="time" value={horaInicio} onChange={(e) => setHoraInicio(e.target.value)} />
          </Campo>
          <Campo id="minutos" etiqueta="Duración (min)" error={errores.minutos}>
            <input id="minutos" type="number" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} />
          </Campo>
        </div>
        <button type="submit" className="boton primario">Guardar programa</button>
      </form>

      {datos.riegos.length > 0 && (
        <>
          <h2 className="subtitulo">Últimos riegos</h2>
          <ul className="lista" aria-label="Últimos riegos">
            {datos.riegos.map((r) => (
              <li key={r.id} className="tarjeta-equipo">
                <span className="detalle">{ORIGEN[r.origen]} · {hora(r.inicio)}</span>
                <span className={`pastilla ${r.fin ? 'neutro' : 'agua'}`}>{r.fin ? 'Terminado' : 'Regando'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
