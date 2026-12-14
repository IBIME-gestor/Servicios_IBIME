// Docente que está a cargo en este momento (cuenta compartida por plantel).
//
// Lo fija AuthContext cuando el docente confirma su número de empleado. Vive
// en un módulo aparte para que las funciones de src/lib (estancia, consumos)
// puedan sellar sus registros con el docente sin tener que recibirlo como
// parámetro en cada llamada.

let actual = null // { id, nombre, numeroEmpleado } | null

export function setDocenteActivo(docente) {
  actual = docente ? { id: docente.id, nombre: docente.nombre, numeroEmpleado: docente.numeroEmpleado } : null
}

export function getDocenteActivo() {
  return actual
}

/**
 * Campos para guardar en un registro. Sin prefijo: docenteId / docenteNombre /
 * docenteNumero (quién lo capturó). Con prefijo, por ejemplo 'pago':
 * pagoDocenteId / pagoDocenteNombre / pagoDocenteNumero.
 * Si no hay docente activo (administrador, caja, etc.) devuelve {}.
 */
export function camposDocente(prefijo = '') {
  if (!actual) return {}
  const k = (sufijo) => (prefijo ? `${prefijo}${sufijo}` : `${sufijo[0].toLowerCase()}${sufijo.slice(1)}`)
  return {
    [k('DocenteId')]: actual.id,
    [k('DocenteNombre')]: actual.nombre,
    [k('DocenteNumero')]: actual.numeroEmpleado,
  }
}
