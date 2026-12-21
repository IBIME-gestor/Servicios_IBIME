import { useEffect, useState } from 'react'
import { obtenerConfigEstancia } from './pricing'

/**
 * Modo solo registro: se muestran tiempo e importe, pero Estancia no cobra.
 * Caja no cambia. Mientras carga (o si falla la lectura) queda activo, para no cobrar por error.
 */
export function useSoloRegistro() {
  const [activo, setActivo] = useState(true)
  useEffect(() => {
    obtenerConfigEstancia().then((c) => setActivo(c.soloRegistro !== false)).catch(() => {})
  }, [])
  return activo
}
