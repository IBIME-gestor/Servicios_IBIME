import {
  collection,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  deleteDoc,
  doc,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../firebase'
import { registrarConsumo } from './consumos'
import { iniciarEstancia, finalizarEstancia } from './estancia'
import { obtenerConfigEstancia, horaInicioConfigurada, nivelAplicaEstancia, calcularCostoEstancia } from './pricing'
import { camposDocente } from './docenteActivo'
import { aFechaLocal } from './formato'

function limitesDelDia(fecha) {
  const inicio = new Date(fecha)
  inicio.setHours(0, 0, 0, 0)
  const fin = new Date(fecha)
  fin.setHours(23, 59, 59, 999)
  return { inicio, fin }
}

/**
 * Devuelve los IDs de alumnos que ya tienen ese servicio registrado en la fecha.
 * Se consulta por día y se filtra en cliente para no depender de índices compuestos.
 */
export async function consumosDelDia(fecha) {
  const { inicio, fin } = limitesDelDia(fecha)
  const q = query(
    collection(db, 'consumos'),
    where('fecha', '>=', Timestamp.fromDate(inicio)),
    where('fecha', '<=', Timestamp.fromDate(fin)),
    orderBy('fecha', 'asc')
  )
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), fecha: d.data().fecha?.toDate() }))
}

export async function estanciasDelDia(fecha) {
  const { inicio, fin } = limitesDelDia(fecha)
  const q = query(
    collection(db, 'estancias'),
    where('horaEntrada', '>=', Timestamp.fromDate(inicio)),
    where('horaEntrada', '<=', Timestamp.fromDate(fin)),
    orderBy('horaEntrada', 'asc')
  )
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
    horaEntrada: d.data().horaEntrada?.toDate(),
    horaSalida: d.data().horaSalida?.toDate() || null,
  }))
}

export async function registrarConsumosRetroactivos({ alumnos, tipo, fecha, hora, registradoPor }) {
  const existentes = await consumosDelDia(fecha)
  const existentesIds = new Set(
    existentes
      .filter((x) => x.tipo === tipo)
      .map((x) => x.alumnoId)
  )
  const fechaHora = new Date(fecha)
  fechaHora.setHours(hora.horas, hora.minutos, 0, 0)

  const pendientes = alumnos.filter((a) => !existentesIds.has(a.id))
  for (const alumno of pendientes) {
    await registrarConsumo({
      alumno,
      tipo,
      registradoPor,
      fechaServicio: fechaHora,
      retroactivo: true,
    })
  }

  return {
    creados: pendientes.length,
    omitidos: alumnos.length - pendientes.length,
  }
}

export async function registrarEstanciaRetroactiva({
  alumno,
  fecha,
  horaEntrada,
  horaSalida,
  retiradoPor,
  registradoPor,
}) {
  const existentes = await estanciasDelDia(fecha)
  if (existentes.some((x) => x.alumnoId === alumno.id)) {
    return { creado: false, motivo: 'ya-existe' }
  }

  const entrada = new Date(fecha)
  entrada.setHours(horaEntrada.horas, horaEntrada.minutos, 0, 0)
  const salida = new Date(fecha)
  salida.setHours(horaSalida.horas, horaSalida.minutos, 0, 0)

  if (salida <= entrada) throw new Error('La hora de retiro debe ser posterior a la entrada.')

  const estanciaId = await iniciarEstancia({
    alumno,
    registradoPor,
    horaEntrada: entrada,
    retroactivo: true,
  })

  await finalizarEstancia({
    estanciaId,
    retiradoPor: retiradoPor || 'Captura administrativa retroactiva',
    horaSalida: salida,
    retroactivo: true,
  })

  return { creado: true }
}

/* ------------------------------------------------------------------ */
/* Carga por lotes: varios alumnos x varios días                       */
/* ------------------------------------------------------------------ */

/**
 * Un "lote" es: { servicio: 'estancia' | 'comedor', alumnos, fechas: ['AAAA-MM-DD'],
 *                 minutos (estancia), tipo y hora 'HH:MM' (comedor) }.
 * revisarLotes NO escribe nada: dice qué se crearía y qué se omite por ya existir.
 */
export async function revisarLotes(lotes) {
  const claves = new Set()
  lotes.forEach((l) => l.fechas.forEach((iso) => claves.add(`${l.servicio}|${iso}`)))
  const existentes = new Map()
  await Promise.all(Array.from(claves).map(async (clave) => {
    const [servicio, iso] = clave.split('|')
    const fecha = aFechaLocal(iso)
    if (servicio === 'estancia') {
      existentes.set(clave, new Set((await estanciasDelDia(fecha)).map((x) => x.alumnoId)))
    } else {
      existentes.set(clave, new Set((await consumosDelDia(fecha)).map((x) => `${x.tipo}|${x.alumnoId}`)))
    }
  }))

  const vistos = new Set()
  const resultado = lotes.map((lote) => {
    const crear = []
    let omitidos = 0
    for (const iso of lote.fechas) {
      const previos = existentes.get(`${lote.servicio}|${iso}`)
      for (const alumno of lote.alumnos) {
        const llave = lote.servicio === 'estancia' ? alumno.id : `${lote.tipo}|${alumno.id}`
        const unica = `${lote.servicio}|${llave}|${iso}`
        if (previos.has(llave) || vistos.has(unica)) { omitidos += 1; continue }
        vistos.add(unica)
        crear.push({ alumno, iso })
      }
    }
    return { lote, crear, omitidos }
  })
  return {
    lotes: resultado,
    totalCrear: resultado.reduce((n, r) => n + r.crear.length, 0),
    totalOmitir: resultado.reduce((n, r) => n + r.omitidos, 0),
  }
}

export function nuevoIdLote() {
  return `lote_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Crea lo que dejó revisarLotes. Nunca modifica registros existentes.
 * Cada registro lleva cargaLoteId para poder localizarlo o deshacerlo.
 */
export async function ejecutarPlanLotes(plan, { registradoPor, loteId, onProgreso, concurrencia = 4 }) {
  const config = await obtenerConfigEstancia()
  const tareas = plan.lotes.flatMap(({ lote, crear }) => crear.map((c) => ({ lote, ...c })))
  const extra = { cargaLoteId: loteId }
  let creados = 0
  let hechos = 0
  const errores = []
  let i = 0

  async function crearUno({ lote, alumno, iso }) {
    const fecha = aFechaLocal(iso)
    if (lote.servicio === 'comedor') {
      const [h, m] = lote.hora.split(':').map(Number)
      fecha.setHours(h, m, 0, 0)
      const r = await registrarConsumo({ alumno, tipo: lote.tipo, registradoPor, fechaServicio: fecha, retroactivo: true, extra })
      return r.creado
    }
    const inicio = horaInicioConfigurada({ plantel: alumno.plantel, nivel: alumno.nivel, grado: alumno.grado }, config)
    if (!inicio) throw new Error(`Sin horario de inicio para ${alumno.nombre}`)
    const [h, m] = inicio.split(':').map(Number)
    const entrada = new Date(fecha); entrada.setHours(h, m, 0, 0)
    const salida = new Date(entrada.getTime() + lote.minutos * 60000)
    const estanciaId = await iniciarEstancia({ alumno, registradoPor, horaEntrada: entrada, retroactivo: true, extra })
    try {
      await finalizarEstancia({ estanciaId, retiradoPor: 'Carga masiva', horaSalida: salida, retroactivo: true })
    } catch (e) {
      // Evita dejar una estancia abierta de un día pasado.
      await deleteDoc(doc(db, 'estancias', estanciaId)).catch(() => {})
      throw e
    }
    return true
  }

  async function trabajador() {
    while (i < tareas.length) {
      const t = tareas[i++]
      try {
        if (await crearUno(t)) creados += 1
      } catch (e) {
        errores.push(`${t.alumno.nombre} (${t.iso}): ${e.message || 'error'}`)
      }
      hechos += 1
      onProgreso?.(hechos, tareas.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrencia, tareas.length) }, trabajador))
  return { creados, errores, total: tareas.length }
}

/** Elimina lo creado por un lote, salvo lo que Caja ya marcó como cargado o pagado. */
export async function deshacerLote(loteId) {
  let eliminados = 0
  let conservados = 0
  for (const nombre of ['estancias', 'consumos']) {
    const snap = await getDocs(query(collection(db, nombre), where('cargaLoteId', '==', loteId)))
    for (const d of snap.docs) {
      const x = d.data()
      if (x.cargado || x.pagado || x.pendiente) { conservados += 1; continue }
      await deleteDoc(d.ref)
      eliminados += 1
    }
  }
  return { eliminados, conservados }
}

/* ------------------------------------------------------------------ */
/* Carga rápida de estancia: el registro se crea ya cerrado            */
/* ------------------------------------------------------------------ */

/**
 * items: [{ alumno, iso: 'AAAA-MM-DD', minutos }]. Cada estancia se escribe
 * completa (entrada y salida) en bloques de 400, sin lecturas por alumno.
 * Antes de escribir se consulta una vez cada día y se omite lo que ya exista.
 */
export async function crearEstanciasRapido({ items, config, registradoPor, loteId }) {
  const dias = Array.from(new Set(items.map((x) => x.iso)))
  const previos = new Map(await Promise.all(dias.map(async (iso) =>
    [iso, new Set((await estanciasDelDia(aFechaLocal(iso))).map((e) => e.alumnoId))])))

  const nuevos = []
  let omitidos = 0
  for (const { alumno, iso, minutos } of items) {
    if (previos.get(iso).has(alumno.id)) { omitidos += 1; continue }
    previos.get(iso).add(alumno.id)
    const inicio = horaInicioConfigurada({ plantel: alumno.plantel, nivel: alumno.nivel, grado: alumno.grado }, config)
    if (!inicio || !nivelAplicaEstancia(alumno.nivel, config)) throw new Error(`${alumno.nombre}: sin horario de estancia configurado.`)
    const [h, m] = inicio.split(':').map(Number)
    const entrada = aFechaLocal(iso)
    entrada.setHours(h, m, 0, 0)
    const { costo, desglose } = calcularCostoEstancia(minutos, config)
    nuevos.push({
      alumnoId: alumno.id,
      alumnoNombre: alumno.nombre,
      alumnoGrupo: alumno.grupo || '',
      alumnoNivel: alumno.nivel || '',
      alumnoGrado: alumno.grado || '',
      alumnoPlantel: alumno.plantel || '',
      horaInicioConteo: inicio,
      horaEntrada: Timestamp.fromDate(entrada),
      horaSalida: Timestamp.fromDate(new Date(entrada.getTime() + minutos * 60000)),
      minutos,
      costo,
      desgloseCosto: desglose,
      cargado: false,
      pagado: false,
      pendiente: false,
      retiroPendiente: false,
      retiradoPor: 'Carga masiva',
      firmaUrl: null,
      registradoPor,
      ...camposDocente(),
      ...camposDocente('salida'),
      ...camposDocente('retiro'),
      capturadoEn: serverTimestamp(),
      retroactivo: true,
      cargaLoteId: loteId,
    })
  }

  let creados = 0
  for (let i = 0; i < nuevos.length; i += 400) {
    const bloque = nuevos.slice(i, i + 400)
    const lote = writeBatch(db)
    bloque.forEach((datos) => lote.set(doc(collection(db, 'estancias')), datos))
    try {
      await lote.commit()
    } catch (e) {
      throw new Error(`Se guardaron ${creados} de ${nuevos.length}. ${e.message || 'Error al guardar.'} Vuelve a guardar: solo se crearán los que faltan.`)
    }
    creados += bloque.length
  }
  return { creados, omitidos }
}
