import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs, limit, orderBy, query, Timestamp, where } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import { PERMISO_ADMIN } from '../../lib/permisos'
import { filtrarAlumnos, listarAlumnosActivos, normalizar, plantelesDe } from '../../lib/alumnos'
import { eliminarRegistro } from '../../lib/eliminaciones'
import { registrarLog } from '../../lib/log'
import { moverRegistros } from '../../lib/moverRegistros'
import BotonEliminar from '../../components/BotonEliminar'
import { dinero } from '../../lib/formato'

const LIMITE = 3000
const pad = (n) => String(n).padStart(2, '0')
const fechaISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const aLocal = (v, fin = false) => {
  const d = new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)))
  if (fin) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0)
  return d
}
// Un <input type="date"> a medio escribir manda '' o años raros: solo se consulta con fecha completa.
const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && Number(v.slice(0, 4)) >= 2000 && Number(v.slice(0, 4)) <= 2100
const fmt = (d) => (d ? d.toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const fmtDia = (iso) => {
  const d = aLocal(iso)
  return d.toLocaleDateString('es-MX', { weekday: 'short', day: '2-digit', month: 'short' })
}

async function consultarRango(coleccion, inicio, fin) {
  const campo = coleccion === 'consumos' ? 'fecha' : 'horaEntrada'
  const snap = await getDocs(query(
    collection(db, coleccion),
    where(campo, '>=', Timestamp.fromDate(inicio)),
    where(campo, '<=', Timestamp.fromDate(fin)),
    orderBy(campo, 'desc'),
    limit(LIMITE),
  ))
  return snap.docs.map((d) => {
    const x = d.data()
    return { id: d.id, ...x, _fecha: x[campo]?.toDate?.() || null, _salida: x.horaSalida?.toDate?.() || null }
  })
}

/**
 * Módulo de consulta y corrección (solo administrador).
 * 1) Qué hacer (consultar o eliminar) y en qué módulo (comedor o estancia).
 * 2) Qué días (rango y, después de consultar, días concretos).
 * 3) A quién (alumnos específicos, o todos con filtro de plantel / nivel).
 * Cada eliminación deja su copia completa en la auditoría.
 */
export default function CorreccionRegistrosTab() {
  const { user } = useAuth()
  const esAdmin = Boolean(user?.permisos?.includes(PERMISO_ADMIN))
  const hoy = fechaISO(new Date())

  // Paso 1: qué haré
  const [accion, setAccion] = useState('consultar') // 'consultar' | 'mover' | 'eliminar'
  const [modulo, setModulo] = useState('comedor') // 'comedor' | 'estancia'
  const [servicio, setServicio] = useState('')
  // Paso 2: qué días
  const [desde, setDesde] = useState(hoy)
  const [hasta, setHasta] = useState(hoy)
  const [diasOcultos, setDiasOcultos] = useState(() => new Set())
  // Paso 3: a quién
  const [alumnos, setAlumnos] = useState([])
  const [elegidos, setElegidos] = useState([]) // alumnos concretos
  const [busqueda, setBusqueda] = useState('')
  const [plantel, setPlantel] = useState('')
  const [nivel, setNivel] = useState('')
  // Resultados
  const [registros, setRegistros] = useState([])
  const [consultadoDe, setConsultadoDe] = useState(null) // { modulo, desde, hasta }
  const [seleccion, setSeleccion] = useState(() => new Set())
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [confirmandoLote, setConfirmandoLote] = useState(false)
  const [borrandoLote, setBorrandoLote] = useState(false)

  const [nuevaFecha, setNuevaFecha] = useState('')
  const [confirmandoMover, setConfirmandoMover] = useState(false)
  const [moviendo, setMoviendo] = useState(false)

  const coleccion = modulo === 'comedor' ? 'consumos' : 'estancias'
  const eliminando = accion === 'eliminar'
  const modoMover = accion === 'mover'
  const seleccionando = eliminando || modoMover

  useEffect(() => {
    let vivo = true
    listarAlumnosActivos().then((l) => { if (vivo) setAlumnos(l) }).catch((e) => console.error(e))
    return () => { vivo = false }
  }, [])

  const mapaAlumnos = useMemo(() => new Map(alumnos.map((a) => [a.id, a])), [alumnos])
  const planteles = useMemo(() => plantelesDe(alumnos), [alumnos])
  const niveles = useMemo(
    () => Array.from(new Set(alumnos.filter((a) => !plantel || a.plantel === plantel).map((a) => String(a.nivel || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es')),
    [alumnos, plantel],
  )
  const sugerencias = useMemo(
    () => filtrarAlumnos(alumnos, busqueda).filter((a) => !elegidos.some((e) => e.id === a.id)),
    [alumnos, busqueda, elegidos],
  )

  const desactualizada = Boolean(consultadoDe) && (consultadoDe.modulo !== modulo || consultadoDe.desde !== desde || consultadoDe.hasta !== hasta)

  function cambiarModulo(m) {
    if (m === modulo) return
    setModulo(m); setServicio('')
    setRegistros([]); setConsultadoDe(null); setSeleccion(new Set()); setDiasOcultos(new Set())
    setError(''); setAviso(''); setConfirmandoLote(false); setConfirmandoMover(false)
  }
  function cambiarAccion(a) {
    setAccion(a); setSeleccion(new Set()); setConfirmandoLote(false); setConfirmandoMover(false)
  }

  async function consultar() {
    if (!fechaValida(desde) || !fechaValida(hasta)) { setError('Selecciona una fecha inicial y una final válidas.'); return }
    if (desde > hasta) { setError('La fecha inicial no puede ser posterior a la final.'); return }
    setCargando(true); setError(''); setAviso(''); setConfirmandoLote(false)
    try {
      const lista = await consultarRango(coleccion, aLocal(desde), aLocal(hasta, true))
      setRegistros(lista)
      setConsultadoDe({ modulo, desde, hasta })
      setSeleccion(new Set())
      setDiasOcultos(new Set())
      if (lista.length >= LIMITE) setAviso(`Se muestran solo los primeros ${LIMITE} registros del periodo; acota las fechas para ver el resto.`)
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No fue posible consultar los registros.')
    } finally {
      setCargando(false)
    }
  }

  const rangoRapido = (d1, d2) => { setDesde(fechaISO(d1)); setHasta(fechaISO(d2)) }
  const hoyD = new Date()
  const ayer = new Date(hoyD); ayer.setDate(hoyD.getDate() - 1)
  const lunes = new Date(hoyD); lunes.setDate(hoyD.getDate() - ((hoyD.getDay() || 7) - 1))
  const mesIni = new Date(hoyD.getFullYear(), hoyD.getMonth(), 1)

  // Registros enriquecidos con los datos del alumno (aún sin filtrar por día).
  const enriquecidos = useMemo(() => registros.map((r) => {
    const a = mapaAlumnos.get(r.alumnoId)
    return {
      ...r,
      _dia: r._fecha ? fechaISO(r._fecha) : '',
      _plantel: a?.plantel || r.alumnoPlantel || '',
      _nivel: a?.nivel || '',
      _grado: [a?.grado, a?.grupo].filter(Boolean).join(' ') || r.alumnoGrupo || '',
      _matricula: a?.matricula || '',
      _alumno: a || null,
    }
  }), [registros, mapaAlumnos])

  // Filtros de "a quién" y servicio.
  const porAlumno = useMemo(() => {
    const ids = new Set(elegidos.map((a) => a.id))
    return enriquecidos.filter((r) => {
      if (ids.size && !ids.has(r.alumnoId)) return false
      if (plantel && r._plantel !== plantel) return false
      if (nivel && r._nivel !== nivel) return false
      if (servicio && r.tipo !== servicio) return false
      return true
    })
  }, [enriquecidos, elegidos, plantel, nivel, servicio])

  // Días con registros (para elegir exactamente cuáles).
  const dias = useMemo(() => {
    const m = new Map()
    porAlumno.forEach((r) => { if (r._dia) m.set(r._dia, (m.get(r._dia) || 0) + 1) })
    return Array.from(m.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  }, [porAlumno])

  const filas = useMemo(() => porAlumno.filter((r) => !diasOcultos.has(r._dia)), [porAlumno, diasOcultos])
  const seleccionadas = filas.filter((r) => seleccion.has(r.id))
  const pagadasSel = seleccionadas.filter((r) => r.pagado).length
  const todasMarcadas = filas.length > 0 && seleccionadas.length === filas.length
  const alumnosEnSel = new Set(seleccionadas.map((r) => r.alumnoId)).size
  const diasEnSel = new Set(seleccionadas.map((r) => r._dia)).size

  const alternar = (id) => setSeleccion((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const alternarTodas = () => setSeleccion(todasMarcadas ? new Set() : new Set(filas.map((r) => r.id)))
  const alternarDia = (d) => setDiasOcultos((prev) => { const n = new Set(prev); if (n.has(d)) n.delete(d); else n.add(d); return n })
  const soloDia = (d) => setDiasOcultos(new Set(dias.map(([x]) => x).filter((x) => x !== d)))
  const todosLosDias = () => setDiasOcultos(new Set())
  const agregarAlumno = (a) => { setElegidos((prev) => [...prev, a]); setBusqueda('') }
  const quitarAlumno = (id) => setElegidos((prev) => prev.filter((a) => a.id !== id))

  async function eliminarUno(r) {
    await eliminarRegistro({ coleccion, id: r.id, alumno: r._alumno, user })
    setRegistros((prev) => prev.filter((x) => x.id !== r.id))
    setSeleccion((prev) => { const n = new Set(prev); n.delete(r.id); return n })
  }

  async function eliminarLote() {
    if (borrandoLote || seleccionadas.length === 0 || desactualizada) return
    setBorrandoLote(true); setError(''); setAviso('')
    const fallos = []
    const fallidos = new Set()
    let hechos = 0
    for (const r of seleccionadas) {
      try {
        await eliminarRegistro({ coleccion, id: r.id, alumno: r._alumno, user })
        hechos += 1
        setRegistros((prev) => prev.filter((x) => x.id !== r.id))
      } catch (err) {
        console.error(err)
        fallidos.add(r.id)
        fallos.push(`${r.alumnoNombre || r.id}: ${err?.message || 'error'}`)
      }
    }
    setSeleccion(fallidos)
    setConfirmandoLote(false)
    setBorrandoLote(false)
    setAviso(`Eliminados: ${hechos}.`)
    if (hechos > 0) {
      registrarLog({
        user, accion: 'admin.correccion_eliminar_lote', modulo: 'admin', entidad: coleccion,
        detalle: { modulo, desde, hasta, eliminados: hechos, fallidos: fallos.length, alumnos: alumnosEnSel, dias: diasEnSel },
      })
    }
    if (fallos.length) setError(`No se pudieron eliminar ${fallos.length}: ${fallos.slice(0, 3).join(' · ')}`)
  }

  const estadoDe = (r) => (r.pagado ? <span className="badge badge-ok">Pagado</span>
    : r.pendiente ? <span className="badge badge-warn">Cobro pendiente</span>
    : r.cargado ? <span className="badge badge-warn">Cargado</span>
    : <span className="badge badge-muted">Sin cargar</span>)

  const fechaNuevaValida = fechaValida(nuevaFecha) && nuevaFecha <= hoy
  // Los que ya están en la fecha elegida no necesitan moverse.
  const porMover = seleccionadas.filter((r) => r._dia !== nuevaFecha)

  async function moverLote() {
    if (moviendo || !fechaNuevaValida || !porMover.length || desactualizada) return
    setMoviendo(true); setError(''); setAviso('')
    try {
      const { movidos, omitidos } = await moverRegistros({ coleccion, registros: porMover, iso: nuevaFecha, user })
      if (movidos.length) {
        registrarLog({
          user, accion: 'admin.correccion_mover_lote', modulo: 'admin', entidad: coleccion,
          detalle: { modulo, nuevaFecha, movidos: movidos.map((r) => ({ id: r.id, alumno: r.alumnoNombre, antes: r._dia })), omitidos: omitidos.length },
        })
      }
      await consultar()
      setAviso(`Movidos al ${fmtDia(nuevaFecha)}: ${movidos.length}.`)
      if (omitidos.length) setError(`No se movieron ${omitidos.length}: ${omitidos.slice(0, 5).join(' · ')}`)
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No fue posible mover los registros.')
    } finally {
      setConfirmandoMover(false)
      setMoviendo(false)
    }
  }

  if (!esAdmin) return <div className="card form-error">⚠️ Este módulo es exclusivo del administrador.</div>

  return (
    <div className="corr-page">
      <div style={{ marginBottom: '1rem' }}>
        <h2 style={{ margin: 0, fontSize: '1.15rem' }}>🔎 Consulta y corrección</h2>
        <p style={{ margin: '.25rem 0 0', color: 'var(--ink-muted)', fontSize: '.82rem' }}>
          Elige qué vas a hacer, en qué módulo, qué días y a quién. Cada eliminación queda en la auditoría con la copia completa del registro.
        </p>
      </div>

      {/* Paso 1 */}
      <div className="card corr-paso">
        <h3><span className="corr-num">1</span> ¿Qué vas a hacer?</h3>
        <div className="corr-opciones">
          <button type="button" className={`corr-opcion${accion === 'consultar' ? ' activa' : ''}`} onClick={() => cambiarAccion('consultar')}>
            <strong>🔎 Consultar</strong><span>Solo ver los registros</span>
          </button>
          <button type="button" className={`corr-opcion${modoMover ? ' activa' : ''}`} onClick={() => cambiarAccion('mover')}>
            <strong>📅 Mover de fecha</strong><span>Pasar registros a otro día</span>
          </button>
          <button type="button" className={`corr-opcion peligro${accion === 'eliminar' ? ' activa' : ''}`} onClick={() => cambiarAccion('eliminar')}>
            <strong>🗑 Eliminar</strong><span>Borrar registros (queda auditoría)</span>
          </button>
        </div>
        <div className="corr-opciones" style={{ marginTop: '.7rem' }}>
          <button type="button" className={`corr-opcion${modulo === 'comedor' ? ' activa' : ''}`} onClick={() => cambiarModulo('comedor')}>
            <strong>🍽️ Comedor</strong><span>Desayunos y comidas</span>
          </button>
          <button type="button" className={`corr-opcion${modulo === 'estancia' ? ' activa' : ''}`} onClick={() => cambiarModulo('estancia')}>
            <strong>🏫 Estancia</strong><span>Entradas y salidas</span>
          </button>
        </div>
        {modulo === 'comedor' && (
          <label className="consulta-field" style={{ marginTop: '.8rem', maxWidth: 260 }}>
            <span>Servicio</span>
            <select className="input" value={servicio} onChange={(e) => setServicio(e.target.value)}>
              <option value="">Desayuno y comida</option>
              <option value="desayuno">Solo desayuno</option>
              <option value="comida">Solo comida</option>
            </select>
          </label>
        )}
      </div>

      {/* Paso 2 */}
      <div className="card corr-paso">
        <h3><span className="corr-num">2</span> ¿Qué días?</h3>
        <div className="consulta-filtros" style={{ marginTop: '.6rem' }}>
          <label className="consulta-field"><span>Desde</span><input className="input" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
          <label className="consulta-field"><span>Hasta</span><input className="input" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        </div>
        <div className="consulta-rapidos">
          <span>Atajos:</span>
          <button type="button" className="chip" onClick={() => rangoRapido(hoyD, hoyD)}>Hoy</button>
          <button type="button" className="chip" onClick={() => rangoRapido(ayer, ayer)}>Ayer</button>
          <button type="button" className="chip" onClick={() => rangoRapido(lunes, hoyD)}>Esta semana</button>
          <button type="button" className="chip" onClick={() => rangoRapido(mesIni, hoyD)}>Este mes</button>
        </div>
        <p className="consulta-aviso">Para un solo día pon la misma fecha en “Desde” y “Hasta”. Al consultar podrás marcar o desmarcar días concretos del periodo.</p>
      </div>

      {/* Paso 3 */}
      <div className="card corr-paso">
        <h3><span className="corr-num">3</span> ¿A quién?</h3>
        <p className="consulta-aviso" style={{ marginTop: 0 }}>Busca y agrega alumnos concretos. Si no agregas ninguno, aplica a todos (puedes acotar por plantel o nivel).</p>

        <div className="corr-buscador">
          <input className="input" placeholder="Buscar alumno por nombre o matrícula…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda.trim() && (
            <div className="corr-sugerencias">
              {sugerencias.length === 0
                ? <div className="corr-sin">Sin coincidencias.</div>
                : sugerencias.map((a) => (
                  <button type="button" key={a.id} onClick={() => agregarAlumno(a)}>
                    <strong>{a.nombre}</strong>
                    <small>{[a.plantel, a.nivel, [a.grado, a.grupo].filter(Boolean).join(' '), a.matricula].filter(Boolean).join(' · ')}</small>
                  </button>
                ))}
            </div>
          )}
        </div>

        {elegidos.length > 0 && (
          <div className="corr-elegidos">
            {elegidos.map((a) => (
              <span key={a.id} className="corr-tag">
                {a.nombre}
                <button type="button" aria-label={`Quitar ${a.nombre}`} onClick={() => quitarAlumno(a.id)}>×</button>
              </span>
            ))}
            <button type="button" className="chip" onClick={() => setElegidos([])}>Quitar todos</button>
          </div>
        )}

        <div className="consulta-filtros">
          <label className="consulta-field">
            <span>Plantel</span>
            <select className="input" value={plantel} onChange={(e) => { setPlantel(e.target.value); setNivel('') }}>
              <option value="">Todos</option>
              {planteles.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="consulta-field">
            <span>Nivel</span>
            <select className="input" value={nivel} onChange={(e) => setNivel(e.target.value)}>
              <option value="">Todos</option>
              {niveles.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div style={{ margin: '1rem 0' }}>
        <button type="button" className="btn btn-primary" disabled={cargando} onClick={consultar}>
          {cargando ? 'Consultando…' : `Buscar registros de ${modulo}`}
        </button>
      </div>

      {error && <div className="form-error" style={{ marginTop: '.7rem' }}>⚠️ {error}</div>}
      {aviso && <p className="consulta-aviso">{aviso}</p>}
      {desactualizada && <div className="corr-alerta">Cambiaste el módulo o el periodo. Vuelve a presionar “Buscar registros” para actualizar la lista; mientras tanto no se puede eliminar.</div>}

      {consultadoDe && (
        <div className="card corr-paso">
          {dias.length > 0 && (
            <div className="corr-dias">
              <div className="corr-dias-head">
                <strong>Días con registros ({dias.length})</strong>
                <button type="button" className="chip" onClick={todosLosDias}>Marcar todos</button>
              </div>
              <div className="corr-dias-lista">
                {dias.map(([d, n]) => (
                  <span key={d} className={`corr-dia${diasOcultos.has(d) ? ' off' : ''}`}>
                    <label>
                      <input type="checkbox" checked={!diasOcultos.has(d)} onChange={() => alternarDia(d)} />
                      {fmtDia(d)} <em>{n}</em>
                    </label>
                    <button type="button" title="Mostrar solo este día" onClick={() => soloDia(d)}>solo</button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="consulta-barra">
            <span className="conteo">
              <strong>{filas.length}</strong> {filas.length === 1 ? 'registro' : 'registros'}
              {seleccionando && seleccionadas.length > 0 ? ` · ${seleccionadas.length} seleccionado${seleccionadas.length === 1 ? '' : 's'}` : ''}
            </span>
            {modoMover && (
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem', alignItems: 'center' }}>
                <label style={{ display: 'flex', gap: '.4rem', alignItems: 'center', fontSize: '.85rem' }}>Nueva fecha
                  <input className="input" type="date" max={hoy} value={nuevaFecha} style={{ width: 'auto' }} onChange={(e) => { setNuevaFecha(e.target.value); setConfirmandoMover(false) }} />
                </label>
                {confirmandoMover ? (
                  <>
                    <strong style={{ fontSize: '.8rem' }}>¿Mover {porMover.length} al {fmtDia(nuevaFecha)}?{[0, 6].includes(aLocal(nuevaFecha).getDay()) ? ' Es fin de semana.' : ''}{porMover.some((r) => r.cargado || r.pagado) ? ' Incluye registros ya cargados o pagados.' : ''}</strong>
                    <button type="button" className="btn btn-small btn-primary" disabled={moviendo || desactualizada} onClick={moverLote}>{moviendo ? 'Moviendo…' : 'Sí, mover'}</button>
                    <button type="button" className="btn btn-small btn-outline" disabled={moviendo} onClick={() => setConfirmandoMover(false)}>No</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-small btn-primary" disabled={!fechaNuevaValida || !porMover.length || desactualizada} onClick={() => setConfirmandoMover(true)}>📅 Mover seleccionados ({porMover.length})</button>
                )}
              </span>
            )}
            {eliminando && seleccionadas.length > 0 && (confirmandoLote ? (
              <span className="confirmar-eliminar">
                <strong>¿Eliminar {seleccionadas.length} {seleccionadas.length === 1 ? 'registro' : 'registros'} de {alumnosEnSel} {alumnosEnSel === 1 ? 'alumno' : 'alumnos'} en {diasEnSel} {diasEnSel === 1 ? 'día' : 'días'}?{pagadasSel ? ` ${pagadasSel} ya están PAGADOS.` : ''}</strong>
                <button type="button" className="btn btn-small btn-danger" disabled={borrandoLote || desactualizada} onClick={eliminarLote}>{borrandoLote ? 'Eliminando…' : 'Sí, eliminar'}</button>
                <button type="button" className="btn btn-small btn-outline" disabled={borrandoLote} onClick={() => setConfirmandoLote(false)}>No</button>
              </span>
            ) : (
              <button type="button" className="btn btn-small btn-eliminar" disabled={desactualizada} onClick={() => setConfirmandoLote(true)}>🗑 Eliminar seleccionados ({seleccionadas.length})</button>
            ))}
          </div>

          {filas.length === 0 ? <p className="page-muted" style={{ marginTop: '.8rem' }}>Sin registros con esos filtros.</p> : (
            <div className="consulta-tabla-wrap">
              <table className="consulta-table">
                <thead>
                  <tr>
                    {seleccionando && <th className="col-check"><input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} title="Seleccionar todos los que se ven" /></th>}
                    <th className="col-fecha">Fecha</th>
                    <th>Alumno</th>
                    <th>{modulo === 'comedor' ? 'Servicio' : 'Estancia'}</th>
                    <th className="num">Costo</th>
                    <th className="col-estado">Estado</th>
                    {eliminando && <th className="col-accion" />}
                  </tr>
                </thead>
                <tbody>
                  {filas.map((r) => (
                    <tr key={r.id} className={seleccionando && seleccion.has(r.id) ? 'marcada' : ''}>
                      {seleccionando && <td className="col-check"><input type="checkbox" checked={seleccion.has(r.id)} onChange={() => alternar(r.id)} /></td>}
                      <td className="col-fecha">{fmt(r._fecha)}</td>
                      <td>
                        <strong>{r.alumnoNombre || '—'}</strong>
                        <small>{[r._plantel, r._nivel, r._grado].filter(Boolean).join(' · ')}{r._matricula ? ` · ${r._matricula}` : ''}</small>
                      </td>
                      <td>
                        {modulo === 'comedor'
                          ? <>{r.tipo === 'desayuno' ? '🍳 Desayuno' : '🍲 Comida'}{/_(\d+)$/.test(r.id) ? <small>#{r.id.match(/_(\d+)$/)[1]} del día</small> : null}</>
                          : <>{r._salida ? `Salida ${fmt(r._salida)}` : 'Sin salida (en estancia)'}{r.minutos ? <small>{r.minutos} min</small> : null}</>}
                      </td>
                      <td className="num">{dinero(r.costo)}</td>
                      <td className="col-estado">{estadoDe(r)}</td>
                      {eliminando && (
                        <td className="col-accion">
                          {desactualizada ? null : <BotonEliminar advertencia={r.pagado ? 'Ya está PAGADO.' : r.cargado ? 'Ya está cargado.' : ''} onConfirmar={() => eliminarUno(r)} />}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
