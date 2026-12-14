import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { listarPlanteles, normalizar } from '../../lib/alumnos'
import {
  actualizarDocente,
  cambiarActivoDocente,
  crearDocente,
  importarDocentes,
  leerListaDocentes,
  listarDocentes,
} from '../../lib/docentes'
import { registrarLog } from '../../lib/log'

const VACIO = { nombre: '', numeroEmpleado: '', plantel: '' }

export default function DocentesTab() {
  const { user } = useAuth()
  const [docentes, setDocentes] = useState([])
  const [planteles, setPlanteles] = useState([])
  const [cargando, setCargando] = useState(true)
  const [filtroPlantel, setFiltroPlantel] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [form, setForm] = useState(VACIO)
  const [editandoId, setEditandoId] = useState(null)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [verImportar, setVerImportar] = useState(false)
  const [textoImportar, setTextoImportar] = useState('')
  const [plantelImportar, setPlantelImportar] = useState('')

  async function cargar() {
    setCargando(true)
    try {
      setDocentes(await listarDocentes())
    } catch (err) {
      setError(err?.message || 'No se pudo cargar la lista de docentes.')
    } finally {
      setCargando(false)
    }
  }

  useEffect(() => {
    cargar()
    listarPlanteles().then(setPlanteles).catch(() => setPlanteles([]))
  }, [])

  // Incluye planteles que ya tengan docentes aunque no salgan del catálogo de alumnos.
  const opcionesPlantel = useMemo(
    () => Array.from(new Set([...planteles, ...docentes.map((d) => d.plantel).filter(Boolean)])).sort((a, b) => a.localeCompare(b, 'es')),
    [planteles, docentes]
  )

  const visibles = useMemo(() => {
    const t = normalizar(busqueda)
    return docentes.filter((d) =>
      (!filtroPlantel || normalizar(d.plantel) === normalizar(filtroPlantel)) &&
      (!t || normalizar(d.nombre).includes(t) || normalizar(d.numeroEmpleado).includes(t))
    )
  }, [docentes, filtroPlantel, busqueda])

  function limpiarMensajes() { setError(''); setAviso('') }

  function editar(d) {
    limpiarMensajes()
    setEditandoId(d.id)
    setForm({ nombre: d.nombre || '', numeroEmpleado: d.numeroEmpleado || '', plantel: d.plantel || '' })
  }

  function cancelar() {
    setEditandoId(null)
    setForm(VACIO)
  }

  async function guardar(e) {
    e.preventDefault()
    limpiarMensajes()
    setGuardando(true)
    try {
      if (editandoId) {
        await actualizarDocente(editandoId, form)
        registrarLog({ user, accion: 'admin.docente_actualizar', modulo: 'admin', entidad: 'docentes', entidadId: editandoId, detalle: { nombre: form.nombre, numeroEmpleado: form.numeroEmpleado, plantel: form.plantel } })
        setAviso('Docente actualizado.')
      } else {
        const id = await crearDocente(form)
        registrarLog({ user, accion: 'admin.docente_crear', modulo: 'admin', entidad: 'docentes', entidadId: id, detalle: { nombre: form.nombre, numeroEmpleado: form.numeroEmpleado, plantel: form.plantel } })
        setAviso('Docente agregado.')
      }
      cancelar()
      await cargar()
    } catch (err) {
      setError(err?.message || 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }

  async function alternarActivo(d) {
    limpiarMensajes()
    try {
      await cambiarActivoDocente(d.id, d.activo === false)
      registrarLog({ user, accion: d.activo === false ? 'admin.docente_activar' : 'admin.docente_desactivar', modulo: 'admin', entidad: 'docentes', entidadId: d.id, detalle: { nombre: d.nombre, numeroEmpleado: d.numeroEmpleado } })
      await cargar()
    } catch (err) {
      setError(err?.message || 'No se pudo cambiar el estado.')
    }
  }

  const filasImportar = useMemo(() => leerListaDocentes(textoImportar), [textoImportar])

  async function importar() {
    limpiarMensajes()
    setGuardando(true)
    try {
      const res = await importarDocentes({ plantel: plantelImportar, filas: filasImportar })
      registrarLog({ user, accion: 'admin.docente_importar', modulo: 'admin', entidad: 'docentes', detalle: { plantel: plantelImportar, creados: res.creados, omitidos: res.omitidos.length } })
      setAviso(
        `${res.creados} docente(s) agregado(s).` +
        (res.omitidos.length ? ` Omitidos (${res.omitidos.length}): ${res.omitidos.join('; ')}.` : '')
      )
      setTextoImportar('')
      await cargar()
    } catch (err) {
      setError(err?.message || 'No se pudo importar.')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div>
      <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1.5rem', borderLeft: '3px solid var(--navy-500)', maxWidth: 820 }}>
        <p style={{ margin: 0, fontSize: '0.9rem' }}>
          Aquí das de alta a los <strong>docentes de cada plantel</strong>. Cuando alguien inicia sesión con la cuenta
          compartida del plantel, elige su nombre y confirma con su <strong>número de empleado</strong>; los registros
          de estancia y cafetería, y la bitácora, quedan a nombre de ese docente. Si un docente ya no está, <strong>desactívalo</strong> en lugar
          de borrarlo para conservar su nombre en los registros anteriores.
        </p>
      </div>

      {(error || aviso) && (
        <p role={error ? 'alert' : 'status'} style={{ color: error ? 'var(--red-600)' : 'var(--ink)', maxWidth: 820 }}>{error || aviso}</p>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: '1.5rem', alignItems: 'start', maxWidth: 1100 }}>
        <div>
          <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '0.8rem', flexWrap: 'wrap' }}>
            <select className="input" style={{ maxWidth: 220 }} value={filtroPlantel} onChange={(e) => setFiltroPlantel(e.target.value)}>
              <option value="">Todos los planteles</option>
              {opcionesPlantel.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input className="input" style={{ maxWidth: 260 }} placeholder="Buscar nombre o número…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </div>

          {cargando ? (
            <p style={{ color: 'var(--ink-muted)' }}>Cargando…</p>
          ) : visibles.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)' }}>No hay docentes que coincidan. Agrega el primero con el formulario.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                  <th style={{ padding: '0.4rem' }}>Nombre</th>
                  <th style={{ padding: '0.4rem' }}>No. empleado</th>
                  <th style={{ padding: '0.4rem' }}>Plantel</th>
                  <th style={{ padding: '0.4rem' }}>Estado</th>
                  <th style={{ padding: '0.4rem' }} />
                </tr>
              </thead>
              <tbody>
                {visibles.map((d) => (
                  <tr key={d.id} style={{ borderTop: '1px solid var(--border)', opacity: d.activo === false ? 0.55 : 1 }}>
                    <td style={{ padding: '0.5rem 0.4rem' }}>{d.nombre}</td>
                    <td style={{ padding: '0.5rem 0.4rem', fontVariantNumeric: 'tabular-nums' }}>{d.numeroEmpleado}</td>
                    <td style={{ padding: '0.5rem 0.4rem', fontSize: '0.85rem' }}>{d.plantel}</td>
                    <td style={{ padding: '0.5rem 0.4rem', fontSize: '0.85rem' }}>{d.activo === false ? 'Inactivo' : 'Activo'}</td>
                    <td style={{ padding: '0.5rem 0.4rem', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-outline btn-small" onClick={() => editar(d)}>Editar</button>{' '}
                      <button className="btn btn-outline btn-small" onClick={() => alternarActivo(d)}>{d.activo === false ? 'Activar' : 'Desactivar'}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <form className="card" style={{ padding: '1.25rem', marginBottom: '1rem' }} onSubmit={guardar}>
            <h3 style={{ marginTop: 0 }}>{editandoId ? 'Editar docente' : 'Agregar docente'}</h3>

            <label className="field-label" htmlFor="doc-nombre">Nombre completo</label>
            <input id="doc-nombre" className="input" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} style={{ marginBottom: '0.8rem' }} />

            <label className="field-label" htmlFor="doc-num">Número de empleado</label>
            <input id="doc-num" className="input" value={form.numeroEmpleado} onChange={(e) => setForm({ ...form, numeroEmpleado: e.target.value })} style={{ marginBottom: '0.8rem' }} />

            <label className="field-label" htmlFor="doc-plantel">Plantel</label>
            <select id="doc-plantel" className="input" value={form.plantel} onChange={(e) => setForm({ ...form, plantel: e.target.value })} style={{ marginBottom: '1rem' }}>
              <option value="">— Elige el plantel —</option>
              {opcionesPlantel.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>

            <div style={{ display: 'flex', gap: '0.6rem' }}>
              <button className="btn btn-primary" type="submit" disabled={guardando}>{guardando ? 'Guardando…' : editandoId ? 'Guardar cambios' : 'Agregar'}</button>
              {editandoId && <button className="btn btn-outline" type="button" onClick={cancelar}>Cancelar</button>}
            </div>
          </form>

          <div className="card" style={{ padding: '1.25rem' }}>
            <button className="btn btn-outline btn-small" type="button" onClick={() => setVerImportar((v) => !v)}>
              {verImportar ? 'Ocultar carga por lista' : '📋 Cargar varios de golpe'}
            </button>
            {verImportar && (
              <div style={{ marginTop: '0.9rem' }}>
                <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)', marginTop: 0 }}>
                  Pega una persona por renglón, con número y nombre separados por coma, punto y coma o tabulador
                  (sirve copiar dos columnas de Excel). Ejemplo: <code>12345, María López Ruiz</code>
                </p>
                <label className="field-label" htmlFor="imp-plantel">Plantel de esta lista</label>
                <select id="imp-plantel" className="input" value={plantelImportar} onChange={(e) => setPlantelImportar(e.target.value)} style={{ marginBottom: '0.8rem' }}>
                  <option value="">— Elige el plantel —</option>
                  {opcionesPlantel.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <textarea className="input" rows={7} value={textoImportar} onChange={(e) => setTextoImportar(e.target.value)} placeholder={'12345, María López Ruiz\n12346, Juan Pérez Soto'} style={{ marginBottom: '0.6rem', fontFamily: 'inherit' }} />
                <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', margin: '0 0 0.8rem' }}>
                  {filasImportar.length} renglón(es) leído(s){filasImportar.some((f) => f.error) ? `, ${filasImportar.filter((f) => f.error).length} con problema` : ''}.
                </p>
                <button className="btn btn-primary" type="button" disabled={guardando || !plantelImportar || filasImportar.length === 0} onClick={importar}>
                  {guardando ? 'Importando…' : 'Importar lista'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
