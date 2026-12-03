import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from '../firebase'
import { PERMISO_ADMIN } from './permisos'
import { registrarLog } from './log'

/**
 * Elimina un consumo o una estancia y deja, EN LA MISMA OPERACIÓN, una copia
 * completa en la colección `eliminaciones` (auditoría). Si una de las dos
 * escrituras falla, no se hace ninguna. No pide motivo.
 *
 * El ID de la auditoría lleva los segundos de `capturadoEn` del registro:
 * las reglas de Firestore lo usan para exigir que la auditoría exista.
 */
export async function eliminarRegistro({ coleccion, id, alumno = null, user }) {
  if (!['consumos', 'estancias'].includes(coleccion)) throw new Error('Tipo de registro no válido.')
  const ref = doc(db, coleccion, id)
  const snap = await getDoc(ref)
  if (!snap.exists()) throw new Error('El registro ya no existe.')
  const data = snap.data()

  const esConsumo = coleccion === 'consumos'
  const esAdmin = Boolean(user?.permisos?.includes(PERMISO_ADMIN))
  if (!esAdmin) {
    if (data.registradoPor !== user?.uid) throw new Error('Solo puedes eliminar los registros que capturaste tú.')
    if (data.pagado || data.cargado || data.pendiente) throw new Error('Este registro ya fue cargado, pagado o quedó pendiente en Caja; solo el administrador puede eliminarlo.')
  }
  // Registros muy antiguos pueden no tener capturadoEn: solo el administrador puede borrarlos.
  const segundos = data.capturadoEn?.seconds ?? (esAdmin ? `x${Date.now()}` : null)
  if (segundos == null) throw new Error('Este registro es antiguo y solo el administrador puede eliminarlo.')

  const { firmaDataUrl, ...registro } = data // la imagen de la firma no se copia (pesa mucho)
  const email = String(user?.email || '').trim().toLowerCase()
  const auditoria = {
    coleccion,
    registroId: id,
    tipo: esConsumo ? (data.tipo || '') : 'estancia',
    alumnoId: data.alumnoId || '',
    alumnoNombre: data.alumnoNombre || alumno?.nombre || '',
    alumnoGrupo: data.alumnoGrupo || alumno?.grupo || '',
    alumnoPlantel: data.alumnoPlantel || alumno?.plantel || '',
    fechaServicio: (esConsumo ? data.fecha : data.horaEntrada) || null,
    costo: data.costo ?? null,
    eraCargado: Boolean(data.cargado),
    eraPagado: Boolean(data.pagado),
    registradoPor: data.registradoPor || '',
    eliminadoPorUid: user?.uid || '',
    eliminadoPorEmail: email,
    eliminadoPorNombre: user?.nombre || '',
    eliminadoPorPlantel: user?.plantel || '',
    eliminadoEn: serverTimestamp(),
    registro,
  }

  const lote = writeBatch(db)
  lote.set(doc(db, 'eliminaciones', `${coleccion}_${id}_${segundos}`), auditoria)
  lote.delete(ref)
  await lote.commit()

  registrarLog({
    user, accion: `${esConsumo ? 'cafeteria' : 'estancia'}.eliminar_registro`, modulo: esConsumo ? 'cafeteria' : 'estancia',
    entidad: coleccion, entidadId: id, alumno: { id: auditoria.alumnoId, nombre: auditoria.alumnoNombre, plantel: auditoria.alumnoPlantel },
    detalle: { tipo: auditoria.tipo, eraPagado: auditoria.eraPagado, eraCargado: auditoria.eraCargado },
  })
}
