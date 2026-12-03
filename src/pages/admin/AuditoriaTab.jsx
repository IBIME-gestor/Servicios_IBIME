import { Fragment, useEffect, useMemo, useState } from 'react'
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore'
import * as XLSX from 'xlsx'
import { db } from '../../firebase'
import { normalizar } from '../../lib/alumnos'

const fmt = (d) => (d ? d.toLocaleString('es-MX') : '—')
const aFecha = (v) => v?.toDate?.() || null
const etiquetaTipo = { desayuno: 'Desayuno', comida: 'Comida', estancia: 'Estancia' }
const dinero = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`)

export default function AuditoriaTab() {
  const [registros, setRegistros] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [plantel, setPlantel] = useState('')
  const [usuario, setUsuario] = useState('')
  const [tipo, setTipo] = useState('')
  const [texto, setTexto] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [abierto, setAbierto] = useState(null)

  async function cargar() {
    setCargando(true); setError('')
    try {
      const snap = await getDocs(query(collection(db, 'eliminaciones'), orderBy('eliminadoEn', 'desc'), limit(1000)))
      setRegistros(snap.docs.map((d) => {
        const x = d.data()
        return { id: d.id, ...x, eliminadoEn: aFecha(x.eliminadoEn), fechaServicio: aFecha(x.fechaServicio) }
      }))
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No fue posible leer las eliminaciones. ¿Publicaste las reglas de Firestore?')
    } finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [])

  const planteles = useMemo(() => Array.from(new Set(registros.map((r) => r.alumnoPlantel).filter(Boolean))).sort(), [registros])
  const usuarios = useMemo(() => {
    const mapa = new Map()
    registros.forEach((r) => { if (r.eliminadoPorEmail) mapa.set(r.eliminadoPorEmail, r.eliminadoPorNombre || r.eliminadoPorEmail) })
    return Array.from(mapa.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [registros])

  const dia = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '')
  const filtrados = registros.filter((r) => {
    if (plantel && r.alumnoPlantel !== plantel) return false
    if (usuario && r.eliminadoPorEmail !== usuario) return false
    if (tipo && r.tipo !== tipo) return false
    if (desde && dia(r.eliminadoEn) < desde) return false
    if (hasta && dia(r.eliminadoEn) > hasta) return false
    const t = normalizar(texto)
    if (!t) return true
    return [r.alumnoNombre, r.alumnoGrupo, r.eliminadoPorEmail, r.eliminadoPorNombre, r.registroId].some((v) => normalizar(v).includes(t))
  })

  function excel() {
    const filas = filtrados.map((r) => ({
      'Eliminado el': fmt(r.eliminadoEn), 'Eliminado por': r.eliminadoPorNombre, Correo: r.eliminadoPorEmail, 'Plantel usuario': r.eliminadoPorPlantel,
      Tipo: etiquetaTipo[r.tipo] || r.tipo, Alumno: r.alumnoNombre, Grupo: r.alumnoGrupo, 'Plantel alumno': r.alumnoPlantel,
      'Fecha del servicio': fmt(r.fechaServicio), Costo: r.costo ?? '', 'Estaba cargado': r.eraCargado ? 'Sí' : 'No', 'Estaba pagado': r.eraPagado ? 'Sí' : 'No',
      'Capturado por (uid)': r.registradoPor, 'ID registro': r.registroId,
    }))
    const libro = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), 'Eliminaciones')
    XLSX.writeFile(libro, `auditoria_eliminaciones_${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  return (
    <div className="card" style={{ padding: '1.1rem' }}>
      <div className="section-heading">
        <div><h3 style={{ margin: 0 }}>🗑️ Auditoría de eliminaciones</h3><span>Últimos {registros.length} · inmutable, solo lectura</span></div>
        <div style={{ display: 'flex', gap: '.5rem' }}>
          <button className="btn btn-outline btn-small" onClick={cargar}>Actualizar</button>
          <button className="btn btn-outline btn-small" disabled={!filtrados.length} onClick={excel}>Descargar Excel</button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '.6rem', flexWrap: 'wrap', margin: '.8rem 0' }}>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Alumno, grupo, usuario…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <select className="input" style={{ maxWidth: 180 }} value={plantel} onChange={(e) => setPlantel(e.target.value)}>
          <option value="">Todos los planteles</option>
          {planteles.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 220 }} value={usuario} onChange={(e) => setUsuario(e.target.value)}>
          <option value="">Todos los usuarios</option>
          {usuarios.map(([email, nombre]) => <option key={email} value={email}>{nombre}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 160 }} value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos los tipos</option>
          <option value="desayuno">Desayuno</option>
          <option value="comida">Comida</option>
          <option value="estancia">Estancia</option>
        </select>
        <input className="input" style={{ maxWidth: 160 }} type="date" value={desde} onChange={(e) => setDesde(e.target.value)} title="Eliminado desde" />
        <input className="input" style={{ maxWidth: 160 }} type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} title="Eliminado hasta" />
      </div>
      {error && <div className="form-error">⚠️ {error}</div>}
      {cargando ? <p className="page-muted">Cargando…</p> : filtrados.length === 0 ? <p className="page-muted">Sin eliminaciones con esos filtros.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="caja-table" style={{ width: '100%' }}>
            <thead><tr><th>Eliminado</th><th>Eliminado por</th><th>Tipo</th><th>Alumno</th><th>Servicio</th><th /></tr></thead>
            <tbody>
              {filtrados.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <td>{fmt(r.eliminadoEn)}</td>
                    <td><strong>{r.eliminadoPorNombre || r.eliminadoPorEmail}</strong><small>{r.eliminadoPorEmail} · {r.eliminadoPorPlantel || 'sin plantel'}</small></td>
                    <td>{etiquetaTipo[r.tipo] || r.tipo}</td>
                    <td>{r.alumnoNombre || '—'}<small>{[r.alumnoGrupo, r.alumnoPlantel].filter(Boolean).join(' · ')}</small></td>
                    <td>{fmt(r.fechaServicio)}<small>{dinero(r.costo)}{r.eraPagado ? ' · estaba PAGADO' : r.eraCargado ? ' · estaba cargado' : ''}</small></td>
                    <td><button className="btn btn-outline btn-small" onClick={() => setAbierto(abierto === r.id ? null : r.id)}>{abierto === r.id ? '−' : '+'}</button></td>
                  </tr>
                  {abierto === r.id && (
                    <tr><td colSpan={6}><pre style={{ margin: 0, fontSize: '.75rem', whiteSpace: 'pre-wrap' }}>{JSON.stringify({ id: r.registroId, coleccion: r.coleccion, capturadoPorUid: r.registradoPor, eliminadoPorUid: r.eliminadoPorUid, registroOriginal: r.registro }, (k, v) => (v && typeof v === 'object' && typeof v.seconds === 'number' ? new Date(v.seconds * 1000).toLocaleString('es-MX') : v), 2)}</pre></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
