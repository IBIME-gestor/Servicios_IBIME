import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

/**
 * Pantalla que aparece después de iniciar sesión en una cuenta compartida:
 * se elige quién está a cargo y se confirma con su número de empleado.
 * A partir de ahí, los registros quedan a nombre de ese docente.
 */
export default function SelectorDocente() {
  const { user, docentesPlantel, seleccionarDocente, logout } = useAuth()
  const navigate = useNavigate()
  const [docenteId, setDocenteId] = useState('')
  const [numero, setNumero] = useState('')
  const [error, setError] = useState('')
  const [verificando, setVerificando] = useState(false)

  async function confirmar(e) {
    e.preventDefault()
    if (verificando) return
    setError('')
    setVerificando(true)
    try {
      const res = await seleccionarDocente(docenteId, numero)
      if (!res.ok) {
        setError(res.error)
        setNumero('')
      }
    } finally {
      setVerificando(false)
    }
  }

  const salir = async () => { await logout(); navigate('/login') }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={confirmar}>
        <img className="login-logo" src="/icons/icon-96.png" alt="IBIME" />
        <h1>¿Quién está a cargo?</h1>
        <p>
          {user?.plantel ? `${user.plantel} · ` : ''}Elige tu nombre y confirma con tu número de empleado.
          Todo lo que registres quedará a tu nombre.
        </p>

        <div style={{ textAlign: 'left', marginBottom: '0.9rem' }}>
          <label className="field-label" htmlFor="docente-sel">Docente</label>
          <select
            id="docente-sel"
            className="input"
            value={docenteId}
            onChange={(e) => { setDocenteId(e.target.value); setError('') }}
            autoFocus
          >
            <option value="">— Selecciona tu nombre —</option>
            {docentesPlantel.map((d) => (
              <option key={d.id} value={d.id}>{d.nombre}</option>
            ))}
          </select>
        </div>

        <div style={{ textAlign: 'left', marginBottom: '1rem' }}>
          <label className="field-label" htmlFor="docente-num">Número de empleado</label>
          <input
            id="docente-num"
            className="input"
            type="password"
            inputMode="text"
            autoComplete="off"
            value={numero}
            onChange={(e) => { setNumero(e.target.value); setError('') }}
            placeholder="Escríbelo para confirmar que eres tú"
            disabled={!docenteId}
          />
        </div>

        {error && <p style={{ color: 'var(--red-600)', margin: '0 0 0.9rem' }} role="alert">{error}</p>}

        <button className="btn btn-primary" type="submit" disabled={!docenteId || !numero.trim() || verificando} style={{ width: '100%' }}>
          {verificando ? 'Verificando…' : 'Confirmar y entrar'}
        </button>

        <button type="button" className="btn btn-outline btn-small" onClick={salir} style={{ marginTop: '0.8rem' }}>
          Cerrar sesión
        </button>
      </form>
    </div>
  )
}
