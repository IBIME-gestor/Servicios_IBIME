import { doc, runTransaction, serverTimestamp, Timestamp, updateDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { estanciasDelDia } from './cargaRetroactiva'
import { idConsumo } from './consumos'
import { aFechaLocal } from './formato'

/** La misma hora del día, en la fecha nueva. */
function enDia(original, iso) {
  const d = aFechaLocal(iso)
  d.setHours(original.getHours(), original.getMinutes(), original.getSeconds(), 0)
  return d
}

/**
 * Mueve registros a otro día conservando hora, duración, importe y estado de cobro.
 * `registros` son las filas de Consulta y corrección (traen _fecha y _salida).
 * Nunca sobrescribe: si el alumno ya tiene ese servicio en el día destino, se omite.
 */
export async function moverRegistros({ coleccion, registros, iso, user }) {
  const ocupados = coleccion === 'estancias'
    ? new Set((await estanciasDelDia(aFechaLocal(iso))).map((e) => e.alumnoId))
    : null
  const movidos = []
  const omitidos = []

  for (const r of registros) {
    const nombre = r.alumnoNombre || r.id
    try {
      const fecha = enDia(r._fecha, iso)
      const marca = { movidoDe: Timestamp.fromDate(r._fecha), movidoPor: user?.email || user?.uid || 'usuario', movidoEn: serverTimestamp() }

      if (coleccion === 'estancias') {
        if (!r._salida) { omitidos.push(`${nombre}: sigue sin salida`); continue }
        if (ocupados.has(r.alumnoId)) { omitidos.push(`${nombre}: ya tiene estancia ese día`); continue }
        await updateDoc(doc(db, 'estancias', r.id), {
          horaEntrada: Timestamp.fromDate(fecha),
          horaSalida: Timestamp.fromDate(new Date(fecha.getTime() + (r._salida - r._fecha))),
          ...marca,
        })
        ocupados.add(r.alumnoId)
      } else {
        // El ID del consumo incluye la fecha: se crea con el ID nuevo y se quita el anterior, todo o nada.
        const numero = Number(r.id.match(/_\d{4}-\d{2}-\d{2}_(\d+)$/)?.[1] || 1)
        const origen = doc(db, 'consumos', r.id)
        const destino = doc(db, 'consumos', idConsumo(r.alumnoId, r.tipo, fecha, numero))
        const hecho = await runTransaction(db, async (tx) => {
          const actual = await tx.get(origen)
          if (!actual.exists()) throw new Error('el registro ya no existe')
          if ((await tx.get(destino)).exists()) return false
          tx.set(destino, { ...actual.data(), fecha: Timestamp.fromDate(fecha), ...marca })
          tx.delete(origen)
          return true
        })
        if (!hecho) { omitidos.push(`${nombre}: ya tiene ese servicio ese día`); continue }
      }
      movidos.push(r)
    } catch (err) {
      console.error(err)
      omitidos.push(`${nombre}: ${err?.message || 'error'}`)
    }
  }
  return { movidos, omitidos }
}
