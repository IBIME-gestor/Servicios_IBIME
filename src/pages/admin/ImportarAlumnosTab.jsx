
import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { registrarLog } from '../../lib/log'
import { leerExcel, importarAlumnos, detectarMapeo, guardarAlumnoManual, CAMPOS_ALUMNO } from '../../lib/excelImport'
import { obtenerCatalogoAlumnos } from '../../lib/alumnos'

function ImportarExcel() {
  const { user } = useAuth()
  const [headers, setHeaders] = useState([])
  const [rows, setRows] = useState([])
  const [mapeo, setMapeo] = useState({})
  const [importando, setImportando] = useState(false)
  const [resultado, setResultado] = useState('')
  const [error, setError] = useState('')

  async function handleArchivo(e) {
    const file = e.target.files[0]
    if (!file) return
    setResultado('')
    setError('')
    try {
      const { headers, rows } = await leerExcel(file)
      setHeaders(headers)
      setRows(rows)
      setMapeo(detectarMapeo(headers))
    } catch (err) {
      console.error(err)
      setHeaders([])
      setRows([])
      setError('No se pudo leer el archivo. Verifica que sea un .xlsx o .xls válido.')
    }
  }

  async function handleImportar() {
    setImportando(true)
    setResultado('')
    setError('')
    try {
      const total = await importarAlumnos(rows, mapeo)
      registrarLog({ user, accion: 'admin.importar_alumnos', modulo: 'admin', entidad: 'alumnos', detalle: { total } })
      setResultado(`Se importaron ${total} alumnos correctamente.`)
    } catch (err) {
      console.error(err)
      setError(err?.message || 'Ocurrió un error al importar. Revisa el mapeo de columnas.')
    } finally {
      setImportando(false)
    }
  }

  const faltantes = CAMPOS_ALUMNO.filter((c) => c.requerido && !mapeo[c.clave])
  const listoParaImportar = faltantes.length === 0 && rows.length > 0

  // Resumen por plantel para validar el archivo antes de importar.
  const resumenPlanteles = useMemo(() => {
    if (!mapeo.plantel) return []
    const conteo = new Map()
    rows.forEach((fila) => {
      const p = String(fila[mapeo.plantel] ?? '').trim() || '(sin plantel)'
      conteo.set(p, (conteo.get(p) || 0) + 1)
    })
    return Array.from(conteo.entries()).sort((a, b) => a[0].localeCompare(b[0], 'es'))
  }, [rows, mapeo.plantel])

  return (
    <div style={{ maxWidth: 680 }}>
      <h3 style={{ marginTop: 0 }}>Cargar base de alumnos (.xlsx / .xls)</h3>
      <p style={{ color: 'var(--ink-muted)', fontSize: '0.9rem', marginBottom: '0.4rem' }}>
        Encabezados esperados en la primera hoja:
      </p>
      <p style={{ fontSize: '0.8rem', fontWeight: 700, marginTop: 0 }}>
        MATRICULA · NOMBRE · CORREO (alumno) · CORREO TUTOR · PLANTEL · NIVEL · GRADO · GRUPO · TUTOR RESPONSABLE · TELEFONO TUTOR RESPONSABLE
      </p>
      <p style={{ color: 'var(--ink-muted)', fontSize: '0.9rem' }}>
        Si un alumno con la misma matrícula ya existe, se actualizan sus datos (no se duplica).
      </p>

      <input type="file" accept=".xlsx,.xls" onChange={handleArchivo} style={{ marginBottom: '1.25rem' }} />

      {error && <div className="card form-error">⚠️ {error}</div>}

      {headers.length > 0 && (
        <div className="card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h4 style={{ marginTop: 0, fontSize: '0.95rem' }}>
            Columnas detectadas ({rows.length} filas)
          </h4>
          {faltantes.length > 0 && (
            <p style={{ color: 'var(--red-600)', fontSize: '0.85rem' }}>
              Falta emparejar: {faltantes.map((c) => c.etiqueta).join(', ')}.
            </p>
          )}
          {CAMPOS_ALUMNO.map((c) => (
            <div key={c.clave} style={{ marginBottom: '0.75rem' }}>
              <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
                {c.etiqueta} {c.requerido && <span style={{ color: 'var(--red-600)' }}>*</span>}
              </label>
              <select
                className="input"
                value={mapeo[c.clave] || ''}
                onChange={(e) => setMapeo({ ...mapeo, [c.clave]: e.target.value })}
              >
                <option value="">— No usar —</option>
                {headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
          ))}

          {resumenPlanteles.length > 0 && (
            <div style={{ marginTop: '1rem', paddingTop: '0.8rem', borderTop: '1px solid var(--border)' }}>
              <strong style={{ fontSize: '0.85rem' }}>Alumnos por plantel en el archivo</strong>
              {resumenPlanteles.map(([plantel, n]) => (
                <div key={plantel} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', padding: '0.2rem 0' }}>
                  <span>{plantel}</span>
                  <span>{n}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <button className="btn btn-primary" disabled={!listoParaImportar || importando} onClick={handleImportar}>
          {importando ? 'Importando…' : `Importar ${rows.length} alumnos`}
        </button>
      )}

      {resultado && <p style={{ marginTop: '1rem', color: 'var(--green-600)' }}>{resultado}</p>}
    </div>
  )
}

const FORM_VACIO = { matricula: '', nombre: '', correoAlumno: '', correoTutor: '', plantel: '', nivel: '', grado: '', grupo: '', tutor: '', telefonoTutor: '' }
// Al capturar varios alumnos de un mismo grupo conviene conservar estos campos.
const CAMPOS_QUE_SE_CONSERVAN = ['plantel', 'nivel', 'grado', 'grupo']

function AltaManual() {
  const { user } = useAuth()
  const [form, setForm] = useState(FORM_VACIO)
  const [catalogo, setCatalogo] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [existente, setExistente] = useState(null) // alumno que ya existe, pendiente de confirmar
  const [error, setError] = useState('')
  const [recientes, setRecientes] = useState([])

  useEffect(() => {
    let vivo = true
    obtenerCatalogoAlumnos().then((c) => { if (vivo) setCatalogo(c) }).catch(() => {})
    return () => { vivo = false }
  }, [])

  const set = (clave, valor) => { setForm((f) => ({ ...f, [clave]: valor })); setExistente(null) }
  const opciones = (clave) => (catalogo?.[clave] || [])

  async function guardar(actualizar = false) {
    setGuardando(true)
    setError('')
    try {
      const { existe, alumno } = await guardarAlumnoManual(form, { soloSiNuevo: !actualizar })
      if (existe && !actualizar) {
        setExistente(alumno)
        return
      }
      registrarLog({
        user, accion: actualizar ? 'admin.alumno_manual_actualizar' : 'admin.alumno_manual_alta', modulo: 'admin',
        entidad: 'alumnos', entidadId: alumno.id, alumno: { id: alumno.id, nombre: alumno.nombre, matricula: alumno.matricula, plantel: alumno.plantel, nivel: alumno.nivel },
      })
      setRecientes((r) => [{ ...alumno, _actualizado: actualizar }, ...r].slice(0, 10))
      setExistente(null)
      setForm((f) => Object.fromEntries(Object.keys(FORM_VACIO).map((k) => [k, CAMPOS_QUE_SE_CONSERVAN.includes(k) ? f[k] : ''])))
      obtenerCatalogoAlumnos().then(setCatalogo).catch(() => {})
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No se pudo guardar al alumno.')
    } finally {
      setGuardando(false)
    }
  }

  const sugeridas = { plantel: 'planteles', nivel: 'niveles', grado: 'grados', grupo: 'grupos' }
  const faltan = CAMPOS_ALUMNO.filter((c) => c.requerido && !String(form[c.clave] || '').trim())

  return (
    <div style={{ maxWidth: 680 }}>
      <h3 style={{ marginTop: 0 }}>Agregar alumno manualmente</h3>
      <p style={{ color: 'var(--ink-muted)', fontSize: '0.9rem' }}>
        Captura uno o varios alumnos sin subir el Excel completo. Después de guardar se conservan plantel, nivel, grado y grupo para que captures al siguiente del mismo grupo.
        Si la matrícula ya existe se te avisa antes de actualizar sus datos.
      </p>

      <form
        className="card"
        style={{ padding: '1.25rem', marginBottom: '1.25rem' }}
        onSubmit={(e) => { e.preventDefault(); if (!guardando && faltan.length === 0) guardar(false) }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: '0.85rem' }}>
          {CAMPOS_ALUMNO.map((c) => (
            <label key={c.clave} style={{ display: 'block', fontSize: '0.85rem' }}>
              <span style={{ display: 'block', marginBottom: '0.25rem' }}>
                {c.etiqueta} {c.requerido && <span style={{ color: 'var(--red-600)' }}>*</span>}
              </span>
              <input
                className="input"
                value={form[c.clave]}
                list={sugeridas[c.clave] ? `alta-${c.clave}` : undefined}
                type={c.clave.startsWith('correo') ? 'email' : 'text'}
                onChange={(e) => set(c.clave, e.target.value)}
              />
              {sugeridas[c.clave] && (
                <datalist id={`alta-${c.clave}`}>
                  {opciones(sugeridas[c.clave]).map((v) => <option key={v} value={v} />)}
                </datalist>
              )}
            </label>
          ))}
        </div>

        {error && <div className="form-error" style={{ marginTop: '0.9rem' }}>⚠️ {error}</div>}

        {existente && (
          <div className="corr-alerta" style={{ marginTop: '0.9rem' }}>
            <strong>La matrícula {existente.matricula} ya existe</strong> ({existente.nombre}
            {existente.plantel ? ` · ${existente.plantel}` : ''}{existente.activo === false ? ' · estaba inactivo' : ''}).
            ¿Quieres reemplazar sus datos con los que capturaste?
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
              <button type="button" className="btn btn-small btn-primary" disabled={guardando} onClick={() => guardar(true)}>Sí, actualizar</button>
              <button type="button" className="btn btn-small btn-outline" disabled={guardando} onClick={() => setExistente(null)}>Cancelar</button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '1.1rem', flexWrap: 'wrap' }}>
          <button className="btn btn-primary" type="submit" disabled={guardando || faltan.length > 0}>
            {guardando ? 'Guardando…' : 'Guardar alumno'}
          </button>
          <button className="btn btn-outline" type="button" disabled={guardando} onClick={() => { setForm(FORM_VACIO); setExistente(null); setError('') }}>
            Limpiar formulario
          </button>
        </div>
      </form>

      {recientes.length > 0 && (
        <div className="card" style={{ padding: '1rem 1.25rem' }}>
          <strong style={{ fontSize: '0.9rem' }}>Guardados en esta sesión</strong>
          {recientes.map((a) => (
            <div key={`${a.id}-${a.nombre}`} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.85rem', padding: '0.3rem 0' }}>
              <span>✅ {a.nombre} <small style={{ color: 'var(--ink-muted)' }}>· {[a.plantel, a.nivel, [a.grado, a.grupo].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</small></span>
              <span style={{ color: 'var(--ink-muted)' }}>{a.matricula}{a._actualizado ? ' · actualizado' : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function ImportarAlumnosTab() {
  const [modo, setModo] = useState('manual') // 'manual' | 'excel'
  return (
    <div>
      <div className="consulta-rapidos" style={{ marginTop: 0, marginBottom: '1rem' }}>
        <button type="button" className={`corr-opcion${modo === 'manual' ? ' activa' : ''}`} style={{ minWidth: 190 }} onClick={() => setModo('manual')}>
          <strong>✍️ Alta manual</strong><span>Uno por uno, sin Excel</span>
        </button>
        <button type="button" className={`corr-opcion${modo === 'excel' ? ' activa' : ''}`} style={{ minWidth: 190 }} onClick={() => setModo('excel')}>
          <strong>📥 Desde Excel</strong><span>Carga masiva de la base</span>
        </button>
      </div>
      {modo === 'manual' ? <AltaManual /> : <ImportarExcel />}
    </div>
  )
}
