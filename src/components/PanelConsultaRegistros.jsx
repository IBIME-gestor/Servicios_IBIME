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
export default function PanelConsultaRegistros({ tipo, user }) {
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
    if (fallos.length) setError(`No se pudieron eliminar ${fallos.length}: ${fallos.slice(0, 3).join(' · ')}`)
  }

  const titulo = tipo === 'comedor' ? 'comedor' : 'estancia'

  return (
    <div className="card" style={{ padding: '1rem', marginTop: '1rem' }}>
      <div className="section-heading">
        <div>
          <h3 style={{ margin: 0 }}>🔎 Consulta y corrección de registros de {titulo}</h3>
          <span>Solo administrador · busca por periodo, plantel, nivel o alumno y elimina</span>
        </div>
        <button type="button" className="btn btn-outline btn-small" onClick={() => setAbierto((v) => !v)}>{abierto ? 'Ocultar' : 'Abrir panel'}</button>
      </div>

      {abierto && (
        <>
          <div style={{ display: 'flex', gap: '.6rem', flexWrap: 'wrap', alignItems: 'end', margin: '.8rem 0 .4rem' }}>
            <label><div style={{ fontSize: '.74rem' }}>Desde</div><input className="input" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
            <label><div style={{ fontSize: '.74rem' }}>Hasta</div><input className="input" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
            <button type="button" className="btn btn-outline btn-small" onClick={() => rangoRapido(hoyD, hoyD)}>Hoy</button>
            <button type="button" className="btn btn-outline btn-small" onClick={() => rangoRapido(ayer, ayer)}>Ayer</button>
            <button type="button" className="btn btn-outline btn-small" onClick={() => rangoRapido(lunes, hoyD)}>Esta semana</button>
            <button type="button" className="btn btn-outline btn-small" onClick={() => rangoRapido(mesIni, hoyD)}>Este mes</button>
            <button type="button" className="btn btn-primary" disabled={cargando} onClick={consultar}>{cargando ? 'Consultando…' : 'Consultar periodo'}</button>
          </div>
          <div style={{ display: 'flex', gap: '.6rem', flexWrap: 'wrap', margin: '.4rem 0 .8rem' }}>
            <input className="input" style={{ maxWidth: 280 }} placeholder="Buscar alumno, matrícula, grupo…" value={texto} onChange={(e) => setTexto(e.target.value)} />
            <select className="input" style={{ maxWidth: 200 }} value={plantel} onChange={(e) => { setPlantel(e.target.value); setNivel('') }}>
              <option value="">Todos los planteles</option>
              {planteles.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select className="input" style={{ maxWidth: 180 }} value={nivel} onChange={(e) => setNivel(e.target.value)}>
              <option value="">Todos los niveles</option>
              {niveles.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            {tipo === 'comedor' && (
              <select className="input" style={{ maxWidth: 160 }} value={servicio} onChange={(e) => setServicio(e.target.value)}>
                <option value="">Desayuno y comida</option>
                <option value="desayuno">Solo desayuno</option>
                <option value="comida">Solo comida</option>
              </select>
            )}
          </div>

          {error && <div className="form-error">⚠️ {error}</div>}
          {aviso && <p style={{ fontSize: '.82rem', color: 'var(--ink-muted)' }}>{aviso}</p>}

          {consultado && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', flexWrap: 'wrap', margin: '.3rem 0 .6rem' }}>
              <strong>{filas.length} {filas.length === 1 ? 'registro' : 'registros'}</strong>
              {seleccionadas.length > 0 && (confirmandoLote ? (
                <span style={{ display: 'inline-flex', gap: '.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong style={{ color: '#b91c1c', fontSize: '.8rem' }}>
                    ¿Eliminar {seleccionadas.length} {seleccionadas.length === 1 ? 'registro' : 'registros'}?{pagadasSel ? ` ${pagadasSel} ya están PAGADOS.` : ''}
                  </strong>
                  <button type="button" className="btn btn-primary btn-small" disabled={borrandoLote} onClick={eliminarLote}>{borrandoLote ? 'Eliminando…' : 'Sí, eliminar'}</button>
                  <button type="button" className="btn btn-outline btn-small" disabled={borrandoLote} onClick={() => setConfirmandoLote(false)}>No</button>
                </span>
              ) : (
                <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmandoLote(true)}>🗑 Eliminar seleccionados ({seleccionadas.length})</button>
              ))}
            </div>
          )}

          {consultado && filas.length === 0 ? <p className="page-muted">Sin registros con esos filtros.</p> : filas.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="caja-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th><input type="checkbox" checked={todasMarcadas} onChange={alternarTodas} title="Seleccionar todos los filtrados" /></th>
                    <th>Fecha</th><th>Alumno</th><th>{tipo === 'comedor' ? 'Servicio' : 'Estancia'}</th><th>Costo</th><th>Estado</th><th />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((r) => (
                    <tr key={r.id}>
                      <td><input type="checkbox" checked={seleccion.has(r.id)} onChange={() => alternar(r.id)} /></td>
                      <td>{fmt(r._fecha)}</td>
                      <td>
                        <strong>{r.alumnoNombre || '—'}</strong>
                        <small style={{ display: 'block' }}>{[r._plantel, r._nivel, r._grado].filter(Boolean).join(' · ')}{r._matricula ? ` · ${r._matricula}` : ''}</small>
                      </td>
                      <td>
                        {tipo === 'comedor'
                          ? <>{r.tipo === 'desayuno' ? '🍳 Desayuno' : '🍲 Comida'}{/_(\d+)$/.test(r.id) ? ` (#${r.id.match(/_(\d+)$/)[1]} del día)` : ''}</>
                          : <>{r._salida ? `Salida ${fmt(r._salida)}` : 'Sin salida (en estancia)'}{r.minutos ? ` · ${r.minutos} min` : ''}</>}
                      </td>
                      <td>{dinero(r.costo)}</td>
                      <td>{r.pagado ? <strong style={{ color: '#b91c1c' }}>PAGADO</strong> : r.cargado ? 'Cargado' : r.pendiente ? 'Pendiente' : '—'}</td>
                      <td><BotonEliminar advertencia={r.pagado ? 'Ya está PAGADO.' : r.cargado ? 'Ya está cargado.' : ''} onConfirmar={() => eliminarUno(r)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
