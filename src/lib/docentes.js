import { addDoc, collection, doc, getDocs, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore'
import { db } from '../firebase'
import { normalizar } from './alumnos'

/** Número de empleado comparable: sin espacios y en mayúsculas ("a 123" == "A123"). */
export const normalizarNumeroEmpleado = (n) => String(n ?? '').replace(/\s+/g, '').toUpperCase()

/** Todos los docentes (activos e inactivos); la colección es pequeña. */
export async function listarDocentes() {
  const snap = await getDocs(collection(db, 'docentes'))
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'))
}

/** Docentes activos del plantel indicado (compara sin acentos ni mayúsculas). */
export function docentesActivosDePlantel(lista, plantel) {
  const mio = normalizar(plantel)
  if (!mio) return []
  return lista.filter((d) => d.activo !== false && normalizar(d.plantel) === mio)
}

function validar({ nombre, numeroEmpleado, plantel }) {
  if (!String(nombre || '').trim()) throw new Error('Falta el nombre del docente.')
  if (!normalizarNumeroEmpleado(numeroEmpleado)) throw new Error('Falta el número de empleado.')
  if (!String(plantel || '').trim()) throw new Error('Elige el plantel del docente.')
}

/** El número de empleado no puede repetirse entre docentes (distinto de `exceptoId`). */
function asegurarNumeroUnico(lista, numeroEmpleado, exceptoId = null) {
  const n = normalizarNumeroEmpleado(numeroEmpleado)
  const repetido = lista.find((d) => d.id !== exceptoId && normalizarNumeroEmpleado(d.numeroEmpleado) === n)
  if (repetido) throw new Error(`El número de empleado ${numeroEmpleado} ya pertenece a ${repetido.nombre}.`)
}

export async function crearDocente({ nombre, numeroEmpleado, plantel }) {
  validar({ nombre, numeroEmpleado, plantel })
  asegurarNumeroUnico(await listarDocentes(), numeroEmpleado)
  const ref = await addDoc(collection(db, 'docentes'), {
    nombre: String(nombre).trim(),
    numeroEmpleado: String(numeroEmpleado).replace(/\s+/g, ''),
    plantel: String(plantel).trim(),
    activo: true,
    creado: serverTimestamp(),
  })
  return ref.id
}

export async function actualizarDocente(id, { nombre, numeroEmpleado, plantel }) {
  validar({ nombre, numeroEmpleado, plantel })
  asegurarNumeroUnico(await listarDocentes(), numeroEmpleado, id)
  await updateDoc(doc(db, 'docentes', id), {
    nombre: String(nombre).trim(),
    numeroEmpleado: String(numeroEmpleado).replace(/\s+/g, ''),
    plantel: String(plantel).trim(),
  })
}

export async function cambiarActivoDocente(id, activo) {
  await updateDoc(doc(db, 'docentes', id), { activo: Boolean(activo) })
}

/**
 * Convierte texto pegado ("12345, María López" o "María López; 12345", una
 * persona por renglón; también sirve copiar dos columnas de Excel) en docentes.
 * El número de empleado es el dato sin espacios que lleva dígitos.
 */
export function leerListaDocentes(texto) {
  const esNumero = (t) => /^[A-Za-z]{0,3}-?\d[A-Za-z0-9-]*$/.test(t.trim())
  return String(texto || '')
    .split(/\r?\n/)
    .map((linea) => linea.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean))
    .filter((partes) => partes.length >= 2)
    .map((partes) => {
      const idx = partes.findIndex(esNumero)
      if (idx === -1) return { error: partes.join(', '), motivo: 'no se encontró el número de empleado' }
      const numeroEmpleado = partes[idx]
      const nombre = partes.filter((_, i) => i !== idx).join(' ')
      return { nombre, numeroEmpleado }
    })
}

/** Crea muchos docentes de un plantel; omite los números que ya existen o se repiten en la lista. */
export async function importarDocentes({ plantel, filas }) {
  if (!String(plantel || '').trim()) throw new Error('Elige el plantel de la lista.')
  const existentes = await listarDocentes()
  const usados = new Set(existentes.map((d) => normalizarNumeroEmpleado(d.numeroEmpleado)))
  const omitidos = []
  const nuevos = []
  filas.forEach((f) => {
    if (f.error) { omitidos.push(`${f.error} (${f.motivo})`); return }
    const n = normalizarNumeroEmpleado(f.numeroEmpleado)
    if (usados.has(n)) { omitidos.push(`${f.nombre} (${f.numeroEmpleado} ya existe)`); return }
    usados.add(n)
    nuevos.push(f)
  })
  for (let i = 0; i < nuevos.length; i += 400) {
    const lote = writeBatch(db)
    nuevos.slice(i, i + 400).forEach((f) => {
      lote.set(doc(collection(db, 'docentes')), {
        nombre: f.nombre.trim(),
        numeroEmpleado: String(f.numeroEmpleado).replace(/\s+/g, ''),
        plantel: String(plantel).trim(),
        activo: true,
        creado: serverTimestamp(),
      })
    })
    await lote.commit()
  }
  return { creados: nuevos.length, omitidos }
}
