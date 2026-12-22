import { collection, doc, getDocs, orderBy, query, runTransaction, serverTimestamp, Timestamp, where } from 'firebase/firestore'
import { db } from '../firebase'
import { rangoSemanaActual } from './fechas'
import { camposDocente } from './docenteActivo'
import { obtenerConfigComedor, calcularTotalComedor } from './pricingComedor'

export async function existeConsumoDelDia({ alumnoId, tipo, fechaServicio = null }) {
  const fecha = fechaServicio || new Date()
  const inicio = new Date(fecha)
  inicio.setHours(0, 0, 0, 0)
  const fin = new Date(fecha)
  fin.setHours(23, 59, 59, 999)

  // Evitamos una consulta compuesta adicional de Firestore: filtramos el día
  // en memoria después de traer los consumos del alumno y tipo.
  const q = query(
    collection(db, 'consumos'),
    where('alumnoId', '==', alumnoId),
    where('tipo', '==', tipo),
  )
  const snap = await getDocs(q)
  return snap.docs.some((doc) => {
    const fecha = doc.data().fecha?.toDate?.()
    return fecha && fecha >= inicio && fecha <= fin
  })
}

const claveDia = (fecha) =>
  `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`

/** ID del consumo: el 1.º del día conserva el ID de siempre; del 2.º en adelante lleva sufijo _2, _3… */
export const idConsumo = (alumnoId, tipo, fecha, numero = 1) => {
  const base = `${alumnoId}_${tipo}_${claveDia(fecha)}`
  return numero > 1 ? `${base}_${numero}` : base
}

/**
 * Cuántos consumos de ese tipo tiene el alumno en el día y qué número toca
 * registrar (el primer hueco libre). Cafetería lo usa para pedir confirmación
 * cuando ya existe uno y evitar un segundo registro por doble clic.
 */
export async function prepararConsumo({ alumnoId, tipo, fechaServicio = null }) {
  const fecha = fechaServicio ? new Date(fechaServicio) : new Date()
  const inicio = new Date(fecha); inicio.setHours(0, 0, 0, 0)
  const fin = new Date(fecha); fin.setHours(23, 59, 59, 999)
  const snap = await getDocs(query(collection(db, 'consumos'), where('alumnoId', '==', alumnoId), where('tipo', '==', tipo)))
  const delDia = snap.docs.filter((d) => {
    const f = d.data().fecha?.toDate?.()
    return f && f >= inicio && f <= fin
  })
  const ids = new Set(delDia.map((d) => d.id))
  let numero = 1
  while (ids.has(idConsumo(alumnoId, tipo, fecha, numero))) numero += 1
  return { cantidad: delDia.length, numero }
}

export async function registrarConsumo({ alumno, tipo, registradoPor, fechaServicio = null, retroactivo = false, numero = 1, extra = {} }) {
  // La clave del documento hace que la operación sea idempotente:
  // un alumno solo puede tener un desayuno y una comida por día, incluso
  // si se hacen dos clics casi simultáneos o dos terminales intentan capturarlo.
  const fecha = fechaServicio ? new Date(fechaServicio) : new Date()
  const id = idConsumo(alumno.id, tipo, fecha, numero)
  const ref = doc(db, 'consumos', id)

  const config = await obtenerConfigComedor()
  const costo = tipo === 'desayuno' ? config.precioDesayuno : config.precioComida

  const creado = await runTransaction(db, async (transaction) => {
    const existente = await transaction.get(ref)
    if (existente.exists()) return false

    transaction.set(ref, {
      alumnoId: alumno.id,
      alumnoNombre: alumno.nombre,
      alumnoGrupo: alumno.grupo || '',
      tipo,
      costo,
      cargado: false,
      pagado: false,
      fecha: Timestamp.fromDate(fecha),
      capturadoEn: serverTimestamp(),
      registradoPor,
      ...camposDocente(),
      retroactivo: Boolean(retroactivo),
      ...extra,
    })
    return true
  })

  return { creado, duplicado: !creado, id }
}

export async function consumosSemanaAlumno(alumnoId) {
  const { inicio, fin } = rangoSemanaActual()
  const q = query(collection(db, 'consumos'), where('alumnoId', '==', alumnoId), where('fecha', '>=', Timestamp.fromDate(inicio)), where('fecha', '<=', Timestamp.fromDate(fin)), orderBy('fecha', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), fecha: d.data().fecha?.toDate() }))
}

export async function consumosSemanaTodos() {
  const { inicio, fin } = rangoSemanaActual()
  const q = query(collection(db, 'consumos'), where('fecha', '>=', Timestamp.fromDate(inicio)), where('fecha', '<=', Timestamp.fromDate(fin)), orderBy('fecha', 'desc'))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), fecha: d.data().fecha?.toDate() }))
}

export function costoConsumo(consumo, config) {
  if (Number.isFinite(Number(consumo?.costo))) return Number(consumo.costo)
  return calcularTotalComedor([consumo], config).total
}
