import { useState } from 'react'

/**
 * Botón "🗑 Eliminar" con confirmación en dos pasos (sin pedir motivo).
 * `onConfirmar` debe devolver una promesa; si falla, se muestra el error aquí.
 * `advertencia` (opcional) se muestra en rojo durante la confirmación.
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
      <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
        <button type="button" className="btn btn-outline btn-small" onClick={() => { setError(''); setConfirmando(true) }}>{etiqueta}</button>
        {error && <small style={{ color: '#b91c1c' }}>{error}</small>}
      </span>
    )
  }
  return (
    <span style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <strong style={{ color: advertencia ? '#b91c1c' : 'var(--amber-500)', fontSize: '0.78rem' }}>
        ¿Eliminar este registro?{advertencia ? ` ${advertencia}` : ''}
      </strong>
      <button type="button" className="btn btn-primary btn-small" disabled={ocupado} onClick={ejecutar}>{ocupado ? 'Eliminando…' : 'Sí, eliminar'}</button>
      <button type="button" className="btn btn-outline btn-small" disabled={ocupado} onClick={() => setConfirmando(false)}>No</button>
    </span>
  )
}
