import { useEffect, useMemo, useRef, useState } from 'react'
import { listarAlumnosActivos, filtrarPorPlantel, plantelesDe, normalizar, gradoGrupo } from '../lib/alumnos'
import { crearEstanciasRapido, estanciasDelDia, deshacerLote, nuevoIdLote } from '../lib/cargaRetroactiva'
import { obtenerConfigEstancia, nivelAplicaEstancia, horaInicioConfigurada, calcularCostoEstancia } from '../lib/pricing'
import { obtenerCalendario, esDiaHabil, fechaISO } from '../lib/calendario'
import { aFechaLocal, fechaDiaValida, hoyISO, dinero } from '../lib/formato'
import { useAuth } from '../contexts/AuthContext'
import { registrarLog } from '../lib/log'

const BLOQUES = [30, 60, 90, 120, 150, 180]
const textoBloque = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`)
const etiquetaDia = (iso) => aFechaLocal(iso).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })
const sumarMinutos = (hhmm, min) => {
  const [h, m] = hhmm.split(':').map(Number)
  const t = h * 60 + m + min
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
const horaDe = (d) => (d ? d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false }) : '')

const tenue = { color: 'var(--ink-muted)' }
const caja = { border: '1px solid var(--border)', borderRadius: 8, maxHeight: 340, overflowY: 'auto' }
const fila = { display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0.6rem', borderBottom: '1px solid var(--border)', fontSize: '0.85rem' }

/**
 * Carga rápida de estancia: día › tocar alumnos › ajustar horario › guardar.
 * Lo ya registrado se marca en la lista, así no hace falta un paso de revisión.
 */
export default function CargaEstancia({ onGuardado }) {
  const { user } = useAuth()
  const [alumnos, setAlumnos] = useState([])
  const [config, setConfig] = useState(null)
  const [vacaciones, setVacaciones] = useState([])

  const [desde, setDesde] = useState(hoyISO())
  const [hasta, setHasta] = useState(hoyISO())
  const [varios, setVarios] = useState(false)
  const [excluidos, setExcluidos] = useState(() => new Set())

  const [plantel, setPlantel] = useState('')
  const [nivel, setNivel] = useState('')
  const [grado, setGrado] = useState('')
  const [texto, setTexto] = useState('')

  const [minutos, setMinutos] = useState(60)
  const [marcados, setMarcados] = useState(() => new Map()) // alumnoId -> minutos propios o null (usa el general)

  const [registrados, setRegistrados] = useState({}) // iso -> Map(alumnoId -> "14:00–15:00")
  const [version, setVersion] = useState(0)
  const [ocupado, setOcupado] = useState('')
  const [ultimoLote, setUltimoLote] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [error, setError] = useState('')
  const buscador = useRef(null)

  useEffect(() => {
    let activo = true
    Promise.all([listarAlumnosActivos(), obtenerConfigEstancia(), obtenerCalendario()])
      .then(([lista, cfg, cal]) => {
        if (!activo) return
        const propios = filtrarPorPlantel(lista, user)
        setAlumnos(propios)
        setConfig(cfg)
        setVacaciones(cal.vacaciones || [])
        const p = plantelesDe(propios)
        if (p.length === 1) setPlantel(p[0])
      })
      .catch((e) => activo && setError(e.message || 'No se pudo cargar la información.'))
    return () => { activo = false }
  }, [])

  const dias = useMemo(() => {
    const fin = varios ? hasta : desde
    if (!fechaDiaValida(desde) || !fechaDiaValida(fin) || desde > fin || fin > hoyISO()) return []
    const lista = []
    const d = aFechaLocal(desde)
    const ultimo = aFechaLocal(fin)
    while (d <= ultimo && lista.length < 60) {
      if (esDiaHabil(d, vacaciones)) lista.push(fechaISO(d))
      d.setDate(d.getDate() + 1)
    }
    return lista
  }, [desde, hasta, varios, vacaciones])
  const diasElegidos = useMemo(() => dias.filter((d) => !excluidos.has(d)), [dias, excluidos])

  // Consulta automática de lo que ya existe en los días elegidos.
  useEffect(() => {
    let activo = true
    const faltan = diasElegidos.filter((iso) => !registrados[iso])
    if (!faltan.length) return undefined
    Promise.all(faltan.map(async (iso) => [iso, new Map((await estanciasDelDia(aFechaLocal(iso)))
      .map((e) => [e.alumnoId, `${horaDe(e.horaEntrada)}–${horaDe(e.horaSalida) || 'sin salida'}`]))]))
      .then((pares) => activo && setRegistrados((prev) => ({ ...prev, ...Object.fromEntries(pares) })))
      .catch((e) => activo && setError(e.message || 'No se pudo consultar lo ya registrado.'))
    return () => { activo = false }
  }, [diasElegidos, version])
  const consultando = diasElegidos.some((iso) => !registrados[iso])

  const inicioDe = (a) => horaInicioConfigurada({ plantel: a.plantel, nivel: a.nivel, grado: a.grado }, config)
  const diasCon = (id) => diasElegidos.filter((iso) => registrados[iso]?.has(id))
  const completo = (id) => diasElegidos.length > 0 && diasCon(id).length === diasElegidos.length

  const base = useMemo(
    () => (config ? alumnos.filter((a) => (!plantel || a.plantel === plantel) && nivelAplicaEstancia(a.nivel, config)) : []),
    [alumnos, plantel, config]
  )
  const ordenados = (lista) => Array.from(new Set(lista.filter(Boolean))).sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true }))
  const niveles = ordenados(base.map((a) => a.nivel))
  const grados = ordenados(base.filter((a) => !nivel || a.nivel === nivel).map((a) => a.grado))
  const t = normalizar(texto)
  const visibles = base
    .filter((a) => (!nivel || a.nivel === nivel) && (!grado || a.grado === grado))
    .filter((a) => !t || normalizar(a.nombre).includes(t) || normalizar(a.matricula).includes(t) || normalizar(a.grupo).includes(t))
    .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'))
  const disponible = (a) => Boolean(inicioDe(a)) && !completo(a.id)

  const porId = useMemo(() => new Map(alumnos.map((a) => [a.id, a])), [alumnos])
  // El último marcado queda arriba, a la vista.
  const seleccion = Array.from(marcados)
    .map(([id, propio]) => ({ a: porId.get(id), minutos: propio || minutos, propio }))
    .filter((x) => x.a && disponible(x.a))
    .reverse()
  const items = seleccion.flatMap(({ a, minutos: m }) =>
    diasElegidos.filter((iso) => !registrados[iso]?.has(a.id)).map((iso) => ({ alumno: a, iso, minutos: m })))
  const importe = config ? items.reduce((s, x) => s + calcularCostoEstancia(x.minutos, config).costo, 0) : 0

  const limpiarAvisos = () => { setError(''); setMensaje('') }

  function alternar(id) {
    limpiarAvisos()
    setMarcados((prev) => { const n = new Map(prev); n.has(id) ? n.delete(id) : n.set(id, null); return n })
  }
  function marcarVisibles() {
    limpiarAvisos()
    setMarcados((prev) => { const n = new Map(prev); visibles.filter(disponible).forEach((a) => { if (!n.has(a.id)) n.set(a.id, null) }); return n })
  }
  function cambiarHorario(id, valor) {
    setMarcados((prev) => new Map(prev).set(id, valor === minutos ? null : valor))
  }
  // Al elegir un alumno ya buscado, el buscador queda limpio y listo para el siguiente.
  function elegir(id) {
    const marcando = !marcados.has(id)
    alternar(id)
    if (marcando && texto) { setTexto(''); buscador.current?.focus() }
  }
  // Escribir nombre + Enter marca al alumno si es la única coincidencia.
  function alPresionar(e) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const opciones = visibles.filter(disponible)
    if (!t || opciones.length !== 1) return
    if (marcados.has(opciones[0].id)) setTexto('')
    else elegir(opciones[0].id)
  }

  const opcionesHorario = (inicio, actual) => (BLOQUES.includes(actual) ? BLOQUES : [...BLOQUES, actual].sort((a, b) => a - b))
    .map((m) => <option key={m} value={m}>{inicio} – {sumarMinutos(inicio, m)} · {textoBloque(m)} · {dinero(calcularCostoEstancia(m, config).costo)}</option>)

  async function guardar() {
    if (!items.length || ocupado) return
    const loteId = nuevoIdLote()
    limpiarAvisos(); setOcupado('guardando')
    try {
      const r = await crearEstanciasRapido({ items, config, registradoPor: user.uid, loteId })
      registrarLog({
        user, accion: 'carga_masiva.lote', modulo: 'estancia', entidad: 'estancias',
        detalle: { loteId, creados: r.creados, omitidos: r.omitidos },
      })
      setMensaje(`✅ Se guardaron ${r.creados} registro(s) en ${diasElegidos.map(etiquetaDia).join(', ')}.${r.omitidos ? ` ${r.omitidos} ya existían y se omitieron.` : ''}`)
      setUltimoLote(r.creados ? loteId : '')
      setMarcados(new Map()); setTexto('')
      buscador.current?.focus()
    } catch (e) {
      setError(e.message || 'No se pudo completar la carga.')
    } finally {
      setRegistrados({}); setVersion((v) => v + 1); setOcupado('')
      onGuardado?.()
    }
  }

  async function deshacer() {
    if (!ultimoLote || !window.confirm('¿Eliminar lo creado en la última carga? Lo que Caja ya marcó como cargado o pagado se conserva.')) return
    limpiarAvisos(); setOcupado('deshaciendo')
    try {
      const r = await deshacerLote(ultimoLote)
      setMensaje(`Se eliminaron ${r.eliminados} registro(s).${r.conservados ? ` Se conservaron ${r.conservados} por estar cargados o pagados.` : ''}`)
      setUltimoLote('')
    } catch (e) {
      setError(e.message || 'No se pudo deshacer. Esta acción solo la puede hacer un administrador.')
    } finally {
      setRegistrados({}); setVersion((v) => v + 1); setOcupado('')
      onGuardado?.()
    }
  }

  return (
    <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--red-600)' }}>
      <h3 style={{ marginTop: 0 }}>📦 Carga masiva de estancia</h3>
      {!config && !error && <p style={tenue}>Cargando alumnos…</p>}

      {config && (<>
        <div style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.6rem' }}>
          <label>{varios ? 'Desde' : 'Día'} <input className="input" type="date" max={hoyISO()} value={desde} onChange={(e) => { setDesde(e.target.value); if (e.target.value > hasta) setHasta(e.target.value); setExcluidos(new Set()); limpiarAvisos() }} /></label>
          {varios && <label>Hasta <input className="input" type="date" min={desde} max={hoyISO()} value={hasta} onChange={(e) => { setHasta(e.target.value); setExcluidos(new Set()); limpiarAvisos() }} /></label>}
          <label style={{ fontSize: '0.85rem' }}><input type="checkbox" checked={varios} onChange={(e) => { setVarios(e.target.checked); setHasta(desde); setExcluidos(new Set()) }} /> Varios días</label>
        </div>
        {varios && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginBottom: '0.6rem' }}>
            {dias.map((d) => (
              <button key={d} type="button" className={`btn btn-small ${excluidos.has(d) ? 'btn-outline' : 'btn-primary'}`} style={{ textDecoration: excluidos.has(d) ? 'line-through' : 'none' }}
                onClick={() => setExcluidos((prev) => { const n = new Set(prev); n.has(d) ? n.delete(d) : n.add(d); return n })}>
                {etiquetaDia(d)}
              </button>
            ))}
          </div>
        )}
        {diasElegidos.length === 0 && <div className="form-error" style={{ marginBottom: '0.6rem' }}>⚠️ No hay días hábiles elegidos (fin de semana, vacaciones del calendario o fecha futura).</div>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '0.6rem', marginBottom: '0.8rem' }}>
          <label>Plantel
            <select className="input" value={plantel} onChange={(e) => { setPlantel(e.target.value); setNivel(''); setGrado('') }}>
              <option value="">Todos</option>
              {plantelesDe(alumnos).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label>Nivel
            <select className="input" value={nivel} onChange={(e) => { setNivel(e.target.value); setGrado('') }}>
              <option value="">Todos</option>
              {niveles.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label>Grado
            <select className="input" value={grado} onChange={(e) => setGrado(e.target.value)}>
              <option value="">Todos</option>
              {grados.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <label>Tiempo para todos
            <select className="input" value={minutos} onChange={(e) => setMinutos(Number(e.target.value))}>
              {BLOQUES.map((m) => <option key={m} value={m}>{textoBloque(m)} · {dinero(calcularCostoEstancia(m, config).costo)}</option>)}
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(330px,100%),1fr))', gap: '0.8rem' }}>
          <div>
            <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.4rem' }}>
              <input ref={buscador} className="input" value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={alPresionar} placeholder="Buscar nombre y Enter…" />
              <button type="button" className="btn btn-outline btn-small" onClick={marcarVisibles} disabled={!visibles.some(disponible)}>Marcar todos</button>
            </div>
            <div style={caja}>
              {visibles.length === 0 && <p style={{ ...tenue, padding: '0 0.6rem', fontSize: '0.85rem' }}>No hay alumnos con esos filtros.</p>}
              {visibles.slice(0, 400).map((a) => {
                const previos = diasCon(a.id)
                const nota = !inicioDe(a) ? 'Sin horario configurado'
                  : !previos.length ? ''
                    : diasElegidos.length === 1 ? `Ya registrado ${registrados[diasElegidos[0]].get(a.id)}`
                      : `Ya registrado en ${previos.length} de ${diasElegidos.length} días`
                return (
                  <label key={a.id} style={{ ...fila, cursor: disponible(a) ? 'pointer' : 'default', opacity: disponible(a) ? 1 : 0.55, background: marcados.has(a.id) && disponible(a) ? 'var(--amber-100)' : 'transparent' }}>
                    <input type="checkbox" checked={marcados.has(a.id) && disponible(a)} disabled={!disponible(a)} onChange={() => elegir(a.id)} />
                    <span>{a.nombre} <small style={tenue}>· {gradoGrupo(a)}</small>{nota && <small style={{ display: 'block', ...tenue }}>{nota}</small>}</span>
                  </label>
                )
              })}
              {visibles.length > 400 && <small>Se muestran 400; afina los filtros para ver el resto.</small>}
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem', minHeight: 42 }}>
              <strong>Vas a asignar: {seleccion.length} alumno(s)</strong>
              {seleccion.length > 0 && <button type="button" className="btn btn-outline btn-small" onClick={() => setMarcados(new Map())}>Limpiar</button>}
            </div>
            <div style={caja}>
              {seleccion.length === 0 && <p style={{ ...tenue, padding: '0 0.6rem', fontSize: '0.85rem' }}>Toca un alumno de la lista y aparecerá aquí con su horario.</p>}
              {seleccion.map(({ a, minutos: m, propio }) => (
                <div key={a.id} style={{ ...fila, flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, minWidth: 0 }}><strong>{a.nombre}</strong> <small style={tenue}>· {gradoGrupo(a)}</small></span>
                  <button type="button" className="btn btn-outline btn-small" aria-label={`Quitar a ${a.nombre}`} onClick={() => alternar(a.id)}>✕</button>
                  <select className="input" aria-label={`Horario de ${a.nombre}`} value={m} onChange={(e) => cambiarHorario(a.id, Number(e.target.value))}
                    style={{ flexBasis: '100%', minHeight: 36, padding: '0.3rem 0.5rem', ...(propio ? { borderColor: 'var(--amber-500)', background: 'var(--amber-100)' } : {}) }}>
                    {opcionesHorario(inicioDe(a), m)}
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>

        <button type="button" className="btn btn-primary" style={{ width: '100%', marginTop: '0.8rem', minHeight: 48 }} disabled={Boolean(ocupado) || consultando || !items.length} onClick={guardar}>
          {ocupado === 'guardando' ? 'Guardando…'
            : consultando ? 'Consultando lo ya registrado…'
              : `💾 Guardar ${items.length} registro(s)${diasElegidos.length === 1 ? ` · ${etiquetaDia(diasElegidos[0])}` : ` · ${diasElegidos.length} días`}${importe ? ` · ${dinero(importe)}` : ''}`}
        </button>
      </>)}

      {error && <div className="form-error" style={{ marginTop: '0.8rem' }}>⚠️ {error}</div>}
      {mensaje && <p style={{ color: 'var(--green-600)', fontSize: '0.88rem', marginBottom: 0 }}>{mensaje}</p>}
      {ultimoLote && (
        <button type="button" className="btn btn-outline btn-small" style={{ marginTop: '0.6rem' }} disabled={Boolean(ocupado)} onClick={deshacer}>
          ↩ Deshacer la última carga
        </button>
      )}
    </div>
  )
}
