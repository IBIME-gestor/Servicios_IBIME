import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth'
import { doc, getDoc, setDoc, serverTimestamp, onSnapshot } from 'firebase/firestore'
import { auth, db } from '../firebase'
import { PERMISO_ADMIN, PERMISOS_COLABORADOR, normalizarPermisos, tienePermiso } from '../lib/permisos'
import { registrarLog } from '../lib/log'
import { PLANTEL_TODOS } from '../lib/alumnos'
import { docentesActivosDePlantel, listarDocentes, normalizarNumeroEmpleado } from '../lib/docentes'
import { setDocenteActivo } from '../lib/docenteActivo'

// Dominio de Google Workspace del colegio, ej. "colegioibime.edu.mx".
// Cualquier cuenta fuera de este dominio se rechaza aunque tenga sesión
// válida de Google, para que no entre cualquiera con Gmail personal.
const DOMINIO_PERMITIDO = import.meta.env.VITE_WORKSPACE_DOMAIN

// Correos que entran como administrador automáticamente la primera vez
// que inician sesión (sin que nadie tenga que editarlos a mano en
// Firestore). Varios correos separados por coma, ej.
// VITE_ADMIN_EMAILS=direccion@colegio.edu.mx,sistemas@colegio.edu.mx
const CORREOS_ADMIN = (import.meta.env.VITE_ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean)

const AuthContext = createContext(null)

const CLAVE_DOCENTE = 'ibime-docente' // sessionStorage: { uid, docenteId }

const leerDocenteGuardado = () => {
  try { return JSON.parse(sessionStorage.getItem(CLAVE_DOCENTE) || 'null') } catch { return null }
}
const guardarDocente = (valor) => {
  try {
    if (valor) sessionStorage.setItem(CLAVE_DOCENTE, JSON.stringify(valor))
    else sessionStorage.removeItem(CLAVE_DOCENTE)
  } catch { /* sin almacenamiento: solo se pierde la recuperación al recargar */ }
}

export function AuthProvider({ children }) {
  const [userBase, setUser] = useState(null) // { uid, email, nombre, permisos: string[], plantel: string }
  const [loading, setLoading] = useState(true)
  const [errorDominio, setErrorDominio] = useState('')
  const [docentesPlantel, setDocentesPlantel] = useState([]) // docentes activos del plantel de la cuenta
  const [docenteId, setDocenteId] = useState(null) // docente a cargo, ya confirmado con su número de empleado
  const [docentesCargadosPara, setDocentesCargadosPara] = useState(null) // clave uid|plantel ya consultada

  // ¿Esta cuenta opera una cuenta compartida de plantel que debe identificar al docente?
  // Administradores y cuentas de "todos los planteles" no. Solo quien registra en estancia o cafetería.
  const necesitaDocente = Boolean(
    userBase && userBase.plantel && userBase.plantel !== PLANTEL_TODOS &&
    !userBase.permisos.includes(PERMISO_ADMIN) &&
    (tienePermiso(userBase, 'estancia.registrar') || tienePermiso(userBase, 'cafeteria.registrar'))
  )
  const claveDocentes = userBase ? `${userBase.uid}|${userBase.plantel}` : null
  const cargandoDocentes = necesitaDocente && docentesCargadosPara !== claveDocentes

  const docente = useMemo(() => {
    const d = docentesPlantel.find((x) => x.id === docenteId)
    return d ? { id: d.id, nombre: d.nombre, numeroEmpleado: d.numeroEmpleado } : null
  }, [docentesPlantel, docenteId])

  // `user` lleva además el docente a cargo; así bitácora y registros lo toman sin cambiar cada pantalla.
  const user = useMemo(() => (userBase ? { ...userBase, docente } : null), [userBase, docente])
  const requiereDocente = necesitaDocente && !cargandoDocentes && docentesPlantel.length > 0 && !docente

  useEffect(() => {
    let unsubPerfil = null

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (unsubPerfil) {
        unsubPerfil()
        unsubPerfil = null
      }

      if (!fbUser) {
        setUser(null)
        setDocenteId(null)
        guardarDocente(null)
        setLoading(false)
        return
      }

      setLoading(true)

      const dominioCuenta = (fbUser.email || '').split('@')[1]?.toLowerCase()
      if (DOMINIO_PERMITIDO && dominioCuenta !== DOMINIO_PERMITIDO.toLowerCase()) {
        await signOut(auth)
        setErrorDominio(`Solo cuentas @${DOMINIO_PERMITIDO} pueden entrar.`)
        setUser(null)
        setLoading(false)
        return
      }

      const perfilRef = doc(db, 'usuarios', fbUser.uid)
      const esAdminPorCorreo = CORREOS_ADMIN.includes((fbUser.email || '').toLowerCase())

      try {
        const perfilSnap = await getDoc(perfilRef)

        if (!perfilSnap.exists()) {
          const permisosIniciales = esAdminPorCorreo ? [PERMISO_ADMIN] : [...PERMISOS_COLABORADOR]
          await setDoc(perfilRef, {
            nombre: fbUser.displayName || fbUser.email,
            email: fbUser.email,
            permisos: permisosIniciales,
            activo: true,
            creado: serverTimestamp(),
          })
        }

        // Escucha el perfil en tiempo real. Así, si el administrador asigna
        // caja.ver mientras la persona ya está dentro, su sesión recibe el
        // permiso inmediatamente sin depender de cerrar sesión o borrar caché.
        unsubPerfil = onSnapshot(perfilRef, async (snap) => {
          if (!snap.exists()) {
            setUser(null)
            setLoading(false)
            return
          }

          const perfil = snap.data()
          if (perfil.activo === false) {
            await signOut(auth)
            setErrorDominio('Tu cuenta fue desactivada por el administrador.')
            setUser(null)
            setLoading(false)
            return
          }

          const permisos = normalizarPermisos(perfil.permisos)
          setUser({
            uid: fbUser.uid,
            email: fbUser.email,
            nombre: perfil.nombre || fbUser.displayName || fbUser.email,
            permisos,
            plantel: perfil.plantel || '',
          })
          setLoading(false)
        }, (err) => {
          console.error('Error escuchando perfil de usuario:', err)
          setUser({ uid: fbUser.uid, email: fbUser.email, nombre: fbUser.email, permisos: [], plantel: '' })
          setLoading(false)
        })
      } catch (err) {
        console.error('Error leyendo/creando perfil de usuario:', err)
        setUser({ uid: fbUser.uid, email: fbUser.email, nombre: fbUser.email, permisos: [], plantel: '' })
        setLoading(false)
      }
    })

    return () => {
      if (unsubPerfil) unsubPerfil()
      unsubAuth()
    }
  }, [])

  // Carga los docentes del plantel y recupera al que ya había confirmado en esta sesión del navegador.
  useEffect(() => {
    if (!necesitaDocente) {
      setDocentesPlantel([])
      setDocenteId(null)
      return undefined
    }
    let cancelado = false
    listarDocentes()
      .then((lista) => {
        if (cancelado) return
        const delPlantel = docentesActivosDePlantel(lista, userBase.plantel)
        setDocentesPlantel(delPlantel)
        const guardado = leerDocenteGuardado()
        const sigueValido = guardado?.uid === userBase.uid && delPlantel.some((d) => d.id === guardado.docenteId)
        setDocenteId(sigueValido ? guardado.docenteId : null)
        if (!sigueValido) guardarDocente(null)
      })
      .catch((err) => {
        // Si no se puede leer la lista (p. ej. reglas aún sin publicar) no se bloquea la operación.
        console.warn('No se pudo cargar la lista de docentes:', err)
        if (!cancelado) { setDocentesPlantel([]); setDocenteId(null) }
      })
      .finally(() => { if (!cancelado) setDocentesCargadosPara(claveDocentes) })
    return () => { cancelado = true }
  }, [necesitaDocente, claveDocentes]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setDocenteActivo(docente) }, [docente])

  /** Confirma al docente con su número de empleado. Devuelve { ok } o { ok:false, error }. */
  const seleccionarDocente = useCallback(async (id, numeroEmpleado) => {
    const d = docentesPlantel.find((x) => x.id === id)
    if (!d) return { ok: false, error: 'Elige tu nombre de la lista.' }
    const coincide = normalizarNumeroEmpleado(numeroEmpleado) === normalizarNumeroEmpleado(d.numeroEmpleado)
    if (!coincide) {
      registrarLog({ user: userBase, accion: 'sesion.docente_rechazado', modulo: 'sesion', detalle: { docenteId: d.id, docenteNombre: d.nombre } })
      return { ok: false, error: 'El número de empleado no coincide con el nombre elegido.' }
    }
    setDocenteId(d.id)
    guardarDocente({ uid: userBase.uid, docenteId: d.id })
    registrarLog({ user: { ...userBase, docente: { id: d.id, nombre: d.nombre, numeroEmpleado: d.numeroEmpleado } }, accion: 'sesion.docente', modulo: 'sesion', detalle: { docenteId: d.id, docenteNombre: d.nombre } })
    return { ok: true }
  }, [docentesPlantel, userBase])

  /** Vuelve a pedir quién está a cargo (cambio de docente sin cerrar sesión). */
  const cambiarDocente = useCallback(() => {
    registrarLog({ user, accion: 'sesion.docente_cambio', modulo: 'sesion' })
    setDocenteId(null)
    guardarDocente(null)
  }, [user])

  const loginConGoogle = () => {
    const provider = new GoogleAuthProvider()
    // Restringe la propia pantalla de selección de cuenta de Google al dominio,
    // así la mayoría de la gente ni siquiera ve su cuenta personal como opción.
    if (DOMINIO_PERMITIDO) provider.setCustomParameters({ hd: DOMINIO_PERMITIDO })
    return signInWithPopup(auth, provider).then((res) => {
      registrarLog({ user: { email: res.user.email, uid: res.user.uid, nombre: res.user.displayName }, accion: 'sesion.inicio', modulo: 'sesion' })
      return res
    })
  }

  const logout = () => {
    setDocenteId(null)
    guardarDocente(null)
    return signOut(auth)
  }

  return (
    <AuthContext.Provider value={{ user, loading, loginConGoogle, logout, errorDominio, setErrorDominio, docentesPlantel, cargandoDocentes, requiereDocente, seleccionarDocente, cambiarDocente }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
