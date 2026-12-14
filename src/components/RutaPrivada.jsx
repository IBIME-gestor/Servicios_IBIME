import { Navigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { tienePermiso, rutaInicial } from '../lib/permisos'
import SelectorDocente from './SelectorDocente'

/**
 * Envuelve una página y exige sesión iniciada y, opcionalmente, un permiso
 * específico (o el permiso "admin", que los tiene todos).
 */
export default function RutaPrivada({ permisoRequerido, children }) {
  const { user, loading, cargandoDocentes, requiereDocente } = useAuth()

  if (loading || cargandoDocentes) return <div style={{ padding: '2rem' }}>Cargando…</div>
  if (!user) return <Navigate to="/login" replace />
  if (!user.permisos || user.permisos.length === 0) return <Navigate to="/sin-permisos" replace />

  const requeridos = Array.isArray(permisoRequerido) ? permisoRequerido : permisoRequerido ? [permisoRequerido] : []
  const tieneAlguno = requeridos.length === 0 || requeridos.some((clave) => tienePermiso(user, clave))
  if (!tieneAlguno) return <Navigate to={rutaInicial(user)} replace />

  // Cuenta compartida del plantel: antes de operar hay que decir quién está a cargo.
  if (requiereDocente) return <SelectorDocente />

  return children
}
