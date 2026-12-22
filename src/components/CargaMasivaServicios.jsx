import { useEffect, useMemo, useState } from 'react'
import { listarAlumnosActivos, filtrarPorPlantel, plantelesDe, normalizar, gradoGrupo } from '../lib/alumnos'
import { revisarLotes, ejecutarPlanLotes, deshacerLote, nuevoIdLote } from '../lib/cargaRetroactiva'
import { obtenerConfigEstancia, nivelAplicaEstancia, horaInicioConfigurada, calcularCostoEstancia, CONFIG_ESTANCIA_DEFAULT } from '../lib/pricing'
import { obtenerCalendario, esDiaHabil, fechaISO } from '../lib/calendario'
import { aFechaLocal, fechaDiaValida, hoyISO, dinero } from '../lib/formato'
import { useAuth } from '../contexts/AuthContext'
import { registrarLog } from '../lib/log'
import { tienePermiso } from '../lib/permisos'

const BLOQUES = [30, 60, 90, 120, 150, 180]
const textoBloque = (min) => (min < 60 ? `${min} min` : `${min / 60 % 1 ? (min / 60).toFixed(1) : min / 60} h`)
const etiquetaDia = (iso) => aFechaLocal(iso).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })

const seccion = { marginTop: '1.1rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border)' }
const titulo = { margin: '0 0 0.5rem', fontSize: '0.92rem' }

/**
 * Carga masiva unificada (estancia y comedor): plantel › nivel › grado, alumnos marcados,
 * bloque de tiempo y varios días a la vez. Revisa antes de guardar y nunca toca lo existente.
 * `tipo` fija el servicio ('estancia' | 'comedor'); sin `tipo` se puede elegir.
 */
export default function CargaMasivaServicios({ tipo = null }) {
  const { user } = useAuth()
  const [servicio, setServicio] = useState(tipo || 'estancia')
  const [alumnos, setAlumnos] = useState([])
  const [config, setConfig] = useState(CONFIG_ESTANCIA_DEFAULT)
  const [vacaciones, setVacaciones] = useState([])

  const [plantel, setPlantel] = useState('')
  const [nivel, setNivel] = useState('')
  const [grado, setGrado] = useState('')
  const [texto, setTexto] = useState('')
  const [marcados, setMarcados] = useState(() => new Set())

  const [minutos, setMinutos] = useState(60)
  const [otroMin, setOtroMin] = useState('')
  const [tipoComedor, setTipoComedor] = useState('desayuno')
  const [horaComedor, setHoraComedor] = useState('08:00')

  const [desde, setDesde] = useState(hoyISO())
  const [hasta, setHasta] = useState(hoyISO())
  const [excluidos, setExcluidos] = useState(() => new Set())

  const [cola, setCola] = useState([])
  const [plan, setPlan] = useState(null)
  const [fase, setFase] = useState('')
  const [progreso, setProgreso] = useState([0, 0])
  const [resultado, setResultado] = useState(null)
  const [ultimoLote, setUltimoLote] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let activo = true
    Promise.all([listarAlumnosActivos(), obtenerConfigEstancia(), obtenerCalendario()])
      .then(([lista, cfg, cal]) => {
        if (!activo) return
        setAlumnos(filtrarPorPlantel(lista, user))
        setConfig(cfg)
        setVacaciones(cal.vacaciones || [])
      })
      .catch((e) => activo && setError(e.message || 'No se pudo cargar la información.'))
    return () => { activo = false }
  }, [])

  const soloRegistro = config.soloRegistro !== false
  const esEstancia = servicio === 'estancia'
  const planteles = useMemo(() => plantelesDe(alumnos), [alumnos])
  useEffect(() => { if (planteles.length === 1) setPlantel(planteles[0]) }, [planteles])

  const base = useMemo(
    () => alumnos.filter((a) => (!plantel || a.plantel === plantel) && (!esEstancia || nivelAplicaEstancia(a.nivel, config))),
    [alumnos, plantel, esEstancia, config]
  )
  const niveles = useMemo(() => Array.from(new Set(base.map((a) => a.nivel).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es')), [base])
  const grados = useMemo(
    () => Array.from(new Set(base.filter((a) => !nivel || a.nivel === nivel).map((a) => a.grado).filter(Boolean))).sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })),
    [base, nivel]
  )
  const visibles = useMemo(() => {
    const t = normalizar(texto)
    return base
      .filter((a) => (!nivel || a.nivel === nivel) && (!grado || a.grado === grado))
      .filter((a) => !t || normalizar(a.nombre).includes(t) || normalizar(a.matricula).includes(t) || normalizar(a.grupo).includes(t))
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'))
  }, [base, nivel, grado, texto])

  const dias = useMemo(() => {
    if (!fechaDiaValida(desde) || !fechaDiaValida(hasta) || desde > hasta) return []
    const lista = []
    const d = aFechaLocal(desde)
    const fin = aFechaLocal(hasta)
    while (d <= fin && lista.length < 400) {
      if (esDiaHabil(d, vacaciones)) lista.push(fechaISO(d))
      d.setDate(d.getDate() + 1)
    }
    return lista
  }, [desde, hasta, vacaciones])
  const diasElegidos = dias.filter((d) => !excluidos.has(d))

  if (!tienePermiso(user, 'admin.cargas_masivas') && !tienePermiso(user, 'admin.carga_retroactiva')) return null

  const minutosLote = otroMin ? Number(otroMin) : minutos
  const invalidar = () => { setPlan(null); setResultado(null); setMensaje('') }

  function alternar(id) {
    setMarcados((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }
  function marcarVisibles() { setMarcados((prev) => new Set([...prev, ...visibles.map((a) => a.id)])) }
  function alternarDia(iso) {
    setExcluidos((prev) => { const n = new Set(prev); n.has(iso) ? n.delete(iso) : n.add(iso); return n })
  }

  function agregarALaCola() {
    setError(''); invalidar()
    const elegidos = alumnos.filter((a) => marcados.has(a.id))
    if (!elegidos.length) return setError('Marca al menos un alumno.')
    if (!diasElegidos.length) return setError('Elige al menos un día (revisa las fechas Desde y Hasta).')
    if (esEstancia) {
      if (!(minutosLote > 0)) return setError('Indica un bloque de tiempo válido.')
      const sinHorario = elegidos.filter((a) => !horaInicioConfigurada({ plantel: a.plantel, nivel: a.nivel, grado: a.grado }, config))
      if (sinHorario.length) return setError(`Falta configurar el horario de inicio de estancia de ${sinHorario.length} alumno(s), por ejemplo ${sinHorario[0].nombre} (Admin › Configuración de estancia).`)
    } else if (!/^\d{2}:\d{2}$/.test(horaComedor)) {
      return setError('Indica la hora del servicio.')
    }
    setCola((prev) => [...prev, {
      id: `${Date.now()}_${prev.length}`,
      servicio, alumnos: elegidos, fechas: diasElegidos,
      minutos: esEstancia ? minutosLote : null,
      tipo: esEstancia ? null : tipoComedor,
      hora: esEstancia ? null : horaComedor,
      etiqueta: [plantel || 'Todos los planteles', nivel, grado].filter(Boolean).join(' › '),
    }])
    setMarcados(new Set())
  }

  async function revisar() {
    setError(''); setMensaje(''); setResultado(null); setFase('revisando')
    try { setPlan(await revisarLotes(cola)) }
    catch (e) { setError(e.message || 'No se pudo revisar la carga.') }
    finally { setFase('') }
  }

  async function guardar() {
    if (!plan || !plan.totalCrear) return
    if (!window.confirm(`Se crearán ${plan.totalCrear} registro(s). Los que ya existen no se modifican. ¿Continuar?`)) return
    const loteId = nuevoIdLote()
    setError(''); setFase('guardando'); setProgreso([0, plan.totalCrear])
    try {
      const r = await ejecutarPlanLotes(plan, { registradoPor: user.uid, loteId, onProgreso: (h, t) => setProgreso([h, t]) })
      for (const s of new Set(cola.map((l) => l.servicio))) {
        registrarLog({
          user, accion: 'carga_masiva.lote', modulo: s, entidad: s === 'estancia' ? 'estancias' : 'consumos',
          detalle: { loteId, creados: r.creados, errores: r.errores.length, omitidos: plan.totalOmitir },
        })
      }
      setResultado({ ...r, omitidos: plan.totalOmitir, loteId })
      setUltimoLote(loteId)
      setCola([]); setPlan(null)
    } catch (e) {
      setError(e.message || 'No se pudo completar la carga.')
    } finally {
      setFase('')
    }
  }

  async function deshacer() {
    if (!ultimoLote || !window.confirm('¿Eliminar lo creado en la última carga? Lo que Caja ya marcó como cargado o pagado se conserva.')) return
    setError(''); setFase('deshaciendo')
    try {
      const r = await deshacerLote(ultimoLote)
      setMensaje(`Se eliminaron ${r.eliminados} registro(s).${r.conservados ? ` Se conservaron ${r.conservados} por estar cargados o pagados.` : ''}`)
      setResultado(null); setUltimoLote('')
    } catch (e) {
      setError(e.message || 'No se pudo deshacer. Esta acción solo la puede hacer un administrador.')
    } finally {
      setFase('')
    }
  }

  const costoBloque = (m) => calcularCostoEstancia(m, config).costo
  const importeEstimado = plan
    ? plan.lotes.reduce((s, r) => s + (r.lote.servicio === 'estancia' ? r.crear.length * costoBloque(r.lote.minutos) : 0), 0)
    : 0
  const ocupado = Boolean(fase)

  return (
    <div className="card" style={{ padding: '1rem', borderLeft: '3px solid var(--red-600)' }}>
      <h3 style={{ marginTop: 0 }}>📦 Carga masiva{tipo ? ` de ${esEstancia ? 'estancia' : 'comedor'}` : ''}</h3>
      <p style={{ color: 'var(--ink-muted)', fontSize: '0.82rem', marginTop: 0 }}>
        Marca alumnos, elige el bloque de tiempo y los días. Antes de guardar se revisa qué ya existe: <strong>nunca se modifica ni se duplica lo ya capturado</strong>.
        {esEstancia && ' La entrada es la hora de inicio configurada para cada alumno y la salida se calcula con el bloque.'}
      </p>
      {esEstancia && soloRegistro && <p style={{ fontSize: '0.8rem', margin: '0 0 0.5rem' }}>📝 Modo solo registro: se guarda tiempo e importe, sin cobrar. Caja puede marcar cargado/pagado después.</p>}

      {!tipo && (
        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.8rem' }}>
          {['estancia', 'comedor'].map((s) => (
            <button key={s} type="button" className={`btn btn-small ${servicio === s ? 'btn-primary' : 'btn-outline'}`} disabled={ocupado}
              onClick={() => { setServicio(s); setMarcados(new Set()); setNivel(''); setGrado(''); invalidar() }}>
              {s === 'estancia' ? '🏫 Estancia' : '🍽️ Comedor'}
            </button>
          ))}
        </div>
      )}

      <h4 style={titulo}>1 · ¿A quiénes?</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '0.6rem' }}>
        <label>Plantel
          <select className="input" value={plantel} onChange={(e) => { setPlantel(e.target.value); setNivel(''); setGrado('') }}>
            {planteles.length !== 1 && <option value="">Todos</option>}
            {planteles.map((p) => <option key={p} value={p}>{p}</option>)}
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
        <label>Buscar
          <input className="input" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre, matrícula o grupo" />
        </label>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', margin: '0.6rem 0 0.4rem', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-outline btn-small" onClick={marcarVisibles} disabled={!visibles.length}>Marcar los {visibles.length} visibles</button>
        <button type="button" className="btn btn-outline btn-small" onClick={() => setMarcados(new Set())} disabled={!marcados.size}>Limpiar</button>
        <strong style={{ fontSize: '0.85rem' }}>{marcados.size} marcado(s)</strong>
      </div>
      <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: '0.3rem 0.6rem' }}>
        {visibles.length === 0 && <p style={{ color: 'var(--ink-muted)', fontSize: '0.85rem' }}>No hay alumnos con esos filtros.</p>}
        {visibles.slice(0, 400).map((a) => (
          <label key={a.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0.2rem 0', fontSize: '0.85rem' }}>
            <input type="checkbox" checked={marcados.has(a.id)} onChange={() => alternar(a.id)} />
            <span>{a.nombre} <small style={{ color: 'var(--ink-muted)' }}>· {gradoGrupo(a)}</small></span>
          </label>
        ))}
        {visibles.length > 400 && <small>Se muestran 400; afina los filtros para ver el resto.</small>}
      </div>

      <div style={seccion}>
        <h4 style={titulo}>2 · {esEstancia ? '¿Cuánto tiempo estuvieron?' : '¿Qué servicio?'}</h4>
        {esEstancia ? (
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
            {BLOQUES.map((m) => (
              <button key={m} type="button" className={`btn btn-small ${!otroMin && minutos === m ? 'btn-primary' : 'btn-outline'}`} onClick={() => { setMinutos(m); setOtroMin('') }}>
                {textoBloque(m)} · {dinero(costoBloque(m))}
              </button>
            ))}
            <input className="input" type="number" min={5} step={5} style={{ width: 110 }} placeholder="Otro (min)" value={otroMin} onChange={(e) => setOtroMin(e.target.value)} />
          </div>
        ) : (
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <select className="input" style={{ width: 160 }} value={tipoComedor} onChange={(e) => { setTipoComedor(e.target.value); setHoraComedor(e.target.value === 'desayuno' ? '08:00' : '13:00') }}>
              <option value="desayuno">Desayuno</option>
              <option value="comida">Comida</option>
            </select>
            <input className="input" type="time" style={{ width: 130 }} value={horaComedor} onChange={(e) => setHoraComedor(e.target.value)} />
          </div>
        )}
        {esEstancia && <small style={{ color: 'var(--ink-muted)' }}>El importe sale de tus tarifas actuales{config.minutosGracia ? ` (con ${config.minutosGracia} min de gracia)` : ''}.</small>}
      </div>

      <div style={seccion}>
        <h4 style={titulo}>3 · ¿Qué días?</h4>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <label>Desde <input className="input" type="date" max={hoyISO()} value={desde} onChange={(e) => { setDesde(e.target.value); setExcluidos(new Set()) }} /></label>
          <label>Hasta <input className="input" type="date" max={hoyISO()} value={hasta} onChange={(e) => { setHasta(e.target.value); setExcluidos(new Set()) }} /></label>
        </div>
        <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', margin: '0.5rem 0 0.3rem' }}>
          Solo días hábiles (sin fines de semana ni vacaciones del calendario). Toca un día para quitarlo. <strong>{diasElegidos.length} día(s)</strong> elegido(s).
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', maxHeight: 150, overflowY: 'auto' }}>
          {dias.map((d) => (
            <button key={d} type="button" className={`btn btn-small ${excluidos.has(d) ? 'btn-outline' : 'btn-primary'}`} style={{ textDecoration: excluidos.has(d) ? 'line-through' : 'none' }} onClick={() => alternarDia(d)}>
              {etiquetaDia(d)}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-primary" style={{ marginTop: '0.8rem' }} disabled={ocupado} onClick={agregarALaCola}>
          ➕ Agregar a la carga ({marcados.size} alumno(s) × {diasElegidos.length} día(s))
        </button>
      </div>

      {error && <div className="form-error" style={{ marginTop: '0.8rem' }}>⚠️ {error}</div>}

      {cola.length > 0 && (
        <div style={seccion}>
          <h4 style={titulo}>4 · Carga preparada</h4>
          {cola.map((l) => (
            <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', padding: '0.4rem 0', borderBottom: '1px solid var(--border)', fontSize: '0.85rem' }}>
              <span>
                <strong>{l.servicio === 'estancia' ? `Estancia ${textoBloque(l.minutos)}` : `${l.tipo === 'desayuno' ? 'Desayuno' : 'Comida'} ${l.hora}`}</strong> · {l.etiqueta}<br />
                {l.alumnos.length} alumno(s) × {l.fechas.length} día(s) = {l.alumnos.length * l.fechas.length} registro(s)
                <small style={{ color: 'var(--ink-muted)' }}> · {etiquetaDia(l.fechas[0])} → {etiquetaDia(l.fechas[l.fechas.length - 1])}</small>
              </span>
              <button type="button" className="btn btn-outline btn-small" disabled={ocupado} onClick={() => { setCola((p) => p.filter((x) => x.id !== l.id)); invalidar() }}>Quitar</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.7rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline" disabled={ocupado} onClick={revisar}>{fase === 'revisando' ? 'Revisando…' : '🔍 Revisar qué ya existe'}</button>
            <button type="button" className="btn btn-primary" disabled={ocupado || !plan || !plan.totalCrear} onClick={guardar}>
              {fase === 'guardando' ? `Guardando ${progreso[0]} de ${progreso[1]}…` : `💾 Guardar${plan ? ` ${plan.totalCrear} registro(s)` : ''}`}
            </button>
          </div>
          {plan && (
            <div style={{ marginTop: '0.7rem', padding: '0.7rem', background: 'var(--surface-sunken)', borderRadius: 8, fontSize: '0.85rem' }}>
              Se crearán <strong>{plan.totalCrear}</strong> registro(s); <strong>{plan.totalOmitir}</strong> se omiten porque ya existen o se repiten en la carga.
              {importeEstimado > 0 && <> Importe estimado de estancia: <strong>{dinero(importeEstimado)}</strong>{soloRegistro ? ' (solo informativo)' : ''}.</>}
            </div>
          )}
        </div>
      )}

      {resultado && (
        <div style={{ ...seccion, fontSize: '0.88rem' }}>
          ✅ Se crearon <strong>{resultado.creados}</strong> registro(s); {resultado.omitidos} ya existían y se omitieron.
          {resultado.errores.length > 0 && (
            <div className="form-error" style={{ marginTop: '0.5rem' }}>
              {resultado.errores.length} no se pudieron crear (puedes repetir la carga: solo se intentarán los que falten):
              <ul style={{ margin: '0.3rem 0 0', paddingLeft: '1.2rem' }}>{resultado.errores.slice(0, 5).map((e) => <li key={e}>{e}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {ultimoLote && (
        <button type="button" className="btn btn-outline btn-small" style={{ marginTop: '0.6rem' }} disabled={ocupado} onClick={deshacer}>
          ↩ Deshacer la última carga
        </button>
      )}
      {mensaje && <p style={{ color: 'var(--green-600)', fontSize: '0.85rem' }}>{mensaje}</p>}
    </div>
  )
}
