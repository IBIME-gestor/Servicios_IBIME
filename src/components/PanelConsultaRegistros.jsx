import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs, limit, orderBy, query, Timestamp, where } from 'firebase/firestore'
import { db } from '../firebase'
import { listarAlumnosActivos, normalizar, plantelesDe } from '../lib/alumnos'
import { eliminarRegistro } from '../lib/eliminaciones'
import BotonEliminar from './BotonEliminar'

const LIMITE = 3000
const fechaISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const aLocal = (v, fin = false) => {
  const d = new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)))
  if (fin) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0)
  return d
}
// Un <input type="date"> a medio escribir manda '' o años raros: solo se consulta con fecha completa.
const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && Number(v.slice(0, 4)) >= 2000 && Number(v.slice(0, 4)) <= 2100
const fmt = (d) => (d ? d.toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const dinero = (n) => `$${Number(n || 0).toFixed(2)}`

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
 * Panel de consulta y corrección (solo administrador): busca registros de
 * comedor o estancia por periodo, plantel, nivel y texto, y permite eliminarlos
 * uno por uno o varios a la vez. Cada eliminación deja su copia en la auditoría.
 */
export default function PanelConsultaRegistros({ tipo, user, onEliminado }) {
  const coleccion = tipo === 'comedor' ? 'consumos' : 'estancias'
  const hoy = fechaISO(new Date())
  const [abierto, setAbierto] = useState(false)
  const [desde, setDesde] = useState(hoy)
  const [hasta, setHasta] = useState(hoy)
  const [plantel, setPlantel] = useState('')
  const [nivel, setNivel] = useState('')
  const [servicio, setServicio] = useState('')
  const [texto, setTexto] = useState('')
  const [alumnos, setAlumnos] = useState([])
  const [registros, setRegistros] = useState([])
  const [seleccion, setSeleccion] = useState(() => new Set())
  const [cargando, setCargando] = useState(false)
  const [consultado, setConsultado] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [confirmandoLote, setConfirmandoLote] = useState(false)
  const [borrandoLote, setBorrandoLote] = useState(false)

  const mapaAlumnos = useMemo(() => new Map(alumnos.map((a) => [a.id, a])), [alumnos])
  const planteles = useMemo(() => plantelesDe(alumnos), [alumnos])
  const niveles = useMemo(
    () => Array.from(new Set(alumnos.filter((a) => !plantel || a.plantel === plantel).map((a) => String(a.nivel || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es')),
    [alumnos, plantel],
  )

  async function consultar() {
    if (!fechaValida(desde) || !fechaValida(hasta)) { setError('Selecciona una fecha inicial y una final válidas.'); return }
    if (desde > hasta) { setError('La fecha inicial no puede ser posterior a la final.'); return }
    setCargando(true); setError(''); setAviso(''); setConfirmandoLote(false)
    try {
      const [lista, alu] = await Promise.all([consultarRango(coleccion, aLocal(desde), aLocal(hasta, true)), alumnos.length ? Promise.resolve(alumnos) : listarAlumnosActivos()])
      setAlumnos(alu)
      setRegistros(lista)
      setSeleccion(new Set())
      setConsultado(true)
      if (lista.length >= LIMITE) setAviso(`Se muestran solo los primeros ${LIMITE} registros del periodo; acota las fechas para ver el resto.`)
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No fue posible consultar los registros.')
    } finally {
      setCargando(false)
    }
  }

  // Al abrir el panel por primera vez se consulta el día de hoy.
  useEffect(() => { if (abierto && !consultado && !cargando) consultar() }, [abierto])

  const rangoRapido = (d1, d2) => { setDesde(fechaISO(d1)); setHasta(fechaISO(d2)) }
  const hoyD = new Date()
  const ayer = new Date(hoyD); ayer.setDate(hoyD.getDate() - 1)
  const lunes = new Date(hoyD); lunes.setDate(hoyD.getDate() - ((hoyD.getDay() || 7) - 1))
  const mesIni = new Date(hoyD.getFullYear(), hoyD.getMonth(), 1)

  const filas = useMemo(() => {
    const t = normalizar(texto)
    return registros
      .map((r) => {
        const a = mapaAlumnos.get(r.alumnoId)
        return {
          ...r,
          _plantel: a?.plantel || r.alumnoPlantel || '',
          _nivel: a?.nivel || '',
          _grado: [a?.grado, a?.grupo].filter(Boolean).join(' ') || r.alumnoGrupo || '',
          _matricula: a?.matricula || '',
          _alumno: a || null,
        }
      })
      .filter((r) => {
        if (plantel && r._plantel !== plantel) return false
        if (nivel && r._nivel !== nivel) return false
        if (servicio && r.tipo !== servicio) return false
        if (!t) return true
        return [r.alumnoNombre, r._matricula, r._grado, r._nivel, r._plantel].some((v) => normalizar(v).includes(t))
      })
  }, [registros, mapaAlumnos, plantel, nivel, servicio, texto])

  const idsFiltrados = filas.map((r) => r.id)
  const seleccionadas = filas.filter((r) => seleccion.has(r.id))
  const pagadasSel = seleccionadas.filter((r) => r.pagado).length
  const todasMarcadas = filas.length > 0 && seleccionadas.length === filas.length

  const alternar = (id) => setSeleccion((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const alternarTodas = () => setSeleccion(todasMarcadas ? new Set() : new Set(idsFiltrados))

  async function eliminarUno(r) {
    await eliminarRegistro({ coleccion, id: r.id, alumno: r._alumno, user })
    setRegistros((prev) => prev.filter((x) => x.id !== r.id))
    setSeleccion((prev) => { const n = new Set(prev); n.delete(r.id); return n })
    onEliminado?.()
  }

  async function eliminarLote() {
    if (borrandoLote || seleccionadas.length === 0) return
    setBorrandoLote(true); setError(''); setAviso('')
    const fallos = []
    let hechos = 0
    for (const r of seleccionadas) {
      try {
        await eliminarRegistro({ coleccion, id: r.id, alumno: r._alumno, user })
        hechos += 1
        setRegistros((prev) => prev.filter((x) => x.id !== r.id))
      } catch (err) {
        console.error(err)
        fallos.push(`${r.alumnoNombre || r.id}: ${err?.message || 'error'}`)
      }
    }
    setSeleccion(new Set(seleccionadas.filter((r) => fallos.some((f) => f.startsWith(r.alumnoNombre || r.id))).map((r) => r.id)))
    setConfirmandoLote(false)
    setBorrandoLote(false)
    setAviso(`Eliminados: ${hechos}.`)
    if (hechos > 0) onEliminado?.()
    if (fallos.length) setError(`No se pudieron eliminar ${fallos.length}: ${fallos.slice(0, 3).join(' · ')}`)
  }

  const titulo = tipo === 'comedor' ? 'comedor' : 'estancia'
  const estadoDe = (r) => (r.pagado ? <span className="badge badge-ok">Pagado</span>
    : r.pendiente ? <span className="badge badge-warn">Cobro pendiente</span>
    : r.cargado ? <span className="badge badge-warn">Cargado</span>
    : <span className="badge badge-muted">Sin cargar</span>)

  return (
    <div className="card consulta-panel">
      <div className="consulta-head">
        <div>
          <h3>🔎 Consulta y corrección · {titulo}</h3>
          <span>Solo administrador · filtra por periodo, plantel, nivel o alumno y elimina registros</span>
        </div>
        <button type="button" className="btn btn-outline btn-small" onClick={() => setAbierto((v) => !v)}>{abierto ? 'Ocultar' : 'Abrir panel'}</button>
      </div>

      {abierto && (
        <div className="consulta-body">
          <div className="consulta-filtros">
            <label className="consulta-field"><span>Desde</span><input className="input" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
            <label className="consulta-field"><span>Hasta</span><input className="input" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
            <label className="consulta-field wide"><span>Buscar alumno</span><input className="input" placeholder="Nombre, matrícula o grupo…" value={texto} onChange={(e) => setTexto(e.target.value)} /></label>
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
            {tipo === 'comedor' && (
              <label className="consulta-field">
                <span>Servicio</span>
                <select className="input" value={servicio} onChange={(e) => setServicio(e.target.value)}>
                  <option value="">Desayuno y comida</option>
                  <option value="desayuno">Solo desayuno</option>
                  <option value="comida">Solo comida</option>
                </select>
              </label>
            )}
            <button type="button" className="btn btn-primary" disabled={cargando} onClick={consultar}>{cargando ? 'Consultando…' : 'Consultar periodo'}</button>
          </div>

          <div className="consulta-rapidos">
            <span>Atajos:</span>
            <button type="button" className="chip" onClick={() => rangoRapido(hoyD, hoyD)}>Hoy</button>
            <button type="button" className="chip" onClick={() => rangoRapido(ayer, ayer)}>Ayer</button>
            <button type="button" className="chip" onClick={() => rangoRapido(lunes, hoyD)}>Esta semana</button>
            <button type="button" className="chip" onClick={() => rangoRapido(mesIni, hoyD)}>Este mes</button>
          </div>

          {error && <div className="form-error" style={{ marginTop: '.7rem' }}>⚠️ {error}</div>}
          {aviso && <p className="consulta-aviso">{aviso}</p>}

          {consultado && (
            <div className="consulta-barra">
              <span className="conteo"><strong>{filas.length}</strong> {filas.length === 1 ? 'registro' : 'registros'}{seleccionadas.length > 0 ? ` · ${seleccionadas.length} seleccionado${seleccionadas.length === 1 ? '' : 's'}` : ''}</span>
              {seleccionadas.length > 0 && (confirmandoLote ? (
                <span className="confirmar-eliminar">
                  <strong>¿Eliminar {seleccionadas.length} {seleccionadas.length === 1 ? 'registro' : 'registros'}?{pagadasSel ? ` ${pagadasSel} ya están PAGADOS.` : ''}</strong>
                  <button type="button" className="btn btn-small btn-danger" disabled={borrandoLote} onClick={eliminarLote}>{borrandoLote ? 'Eliminando…' : 'Sí, eliminar'}</button>
                  <button type="button" className="btn btn-small btn-outline" disabled={borrandoLote} onClick={() => setConfirmandoLote(false)}>No</button>
                </span>
              ) : (
                <button type="button" className="btn btn-small btn-eliminar" onClick={() => setConfirmandoLote(true)}>🗑 Eliminar seleccionados ({seleccionadas.length})</button>
              ))}
            </div>
          )}

          {consultado && filas.length === 0 ? <p className="page-muted" style={{ marginTop: '.8rem' }}>Sin registros con esos filtros.</p> : filas.length > 0 && (
            <div className="consulta-tabla-wrap">
              <table className="consulta-table">
                <thead>
                  <tr>
                    <th className="col-check"><input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} title="Seleccionar todos los filtrados" /></th>
                    <th className="col-fecha">Fecha</th>
                    <th>Alumno</th>
                    <th>{tipo === 'comedor' ? 'Servicio' : 'Estancia'}</th>
                    <th className="num">Costo</th>
                    <th className="col-estado">Estado</th>
                    <th className="col-accion" />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((r) => (
                    <tr key={r.id} className={seleccion.has(r.id) ? 'marcada' : ''}>
                      <td className="col-check"><input type="checkbox" checked={seleccion.has(r.id)} onChange={() => alternar(r.id)} /></td>
                      <td className="col-fecha">{fmt(r._fecha)}</td>
                      <td>
                        <strong>{r.alumnoNombre || '—'}</strong>
                        <small>{[r._plantel, r._nivel, r._grado].filter(Boolean).join(' · ')}{r._matricula ? ` · ${r._matricula}` : ''}</small>
                      </td>
                      <td>
                        {tipo === 'comedor'
                          ? <>{r.tipo === 'desayuno' ? '🍳 Desayuno' : '🍲 Comida'}{/_(\d+)$/.test(r.id) ? <small>#{r.id.match(/_(\d+)$/)[1]} del día</small> : null}</>
                          : <>{r._salida ? `Salida ${fmt(r._salida)}` : 'Sin salida (en estancia)'}{r.minutos ? <small>{r.minutos} min</small> : null}</>}
                      </td>
                      <td className="num">{dinero(r.costo)}</td>
                      <td className="col-estado">{estadoDe(r)}</td>
                      <td className="col-accion"><BotonEliminar advertencia={r.pagado ? 'Ya está PAGADO.' : r.cargado ? 'Ya está cargado.' : ''} onConfirmar={() => eliminarUno(r)} /></td>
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
