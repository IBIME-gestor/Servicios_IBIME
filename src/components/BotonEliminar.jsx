import { useState } from 'react'

/**
 * Botón "🗑 Eliminar" con confirmación en dos pasos (sin pedir motivo).
 * `onConfirmar` debe devolver una promesa; si falla, el error se muestra aquí.
 * `advertencia` (opcional) se resalta en la confirmación, p. ej. "Ya está PAGADO.".
 */
export default function BotonEliminar({ onConfirmar, advertencia = '', etiqueta = '🗑 Eliminar' }) {
  const [confirmando, setConfirmando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')

  async function ejecutar() {
    if (ocupado) return
    setOcupado(true)
    setError('')
    try {
      await onConfirmar()
    } catch (err) {
      console.error(err)
      setError(err?.message || 'No se pudo eliminar.')
      setConfirmando(false)
    } finally {
      setOcupado(false)
    }
  }

  if (!confirmando) {
    return (
      <span className="eliminar-wrap">
        <button type="button" className="btn btn-small btn-eliminar" onClick={() => { setError(''); setConfirmando(true) }}>{etiqueta}</button>
        {error && <span className="eliminar-error">{error}</span>}
      </span>
    )
  }
  return (
    <span className="confirmar-eliminar">
      <strong>¿Eliminar este registro?{advertencia ? ` ${advertencia}` : ''}</strong>
      <button type="button" className="btn btn-small btn-danger" disabled={ocupado} onClick={ejecutar}>{ocupado ? 'Eliminando…' : 'Sí, eliminar'}</button>
      <button type="button" className="btn btn-small btn-outline" disabled={ocupado} onClick={() => setConfirmando(false)}>No</button>
    </span>
  )
}
