// src/lib/permisos.js
import { ADMIN_SECCIONES } from './adminSecciones'

export const PERMISO_ADMIN = 'admin'

export const CATALOGO_PERMISOS = [
  {
    grupo: 'Alumnos',
    permisos: [
      {
        clave: 'alumnos.ver',
        etiqueta: 'Ver alumnos y grupos',
        descripcion: 'Consulta de solo lectura del directorio de alumnos.',
      },
    ],
  },

  {
    grupo: 'Cafetería',
    permisos: [
      {
        clave: 'cafeteria.ver',
        etiqueta: 'Entrar al módulo de cafetería',
        descripcion: '',
      },
      {
        clave: 'cafeteria.registrar',
        etiqueta: 'Registrar desayuno/comida',
        descripcion: '',
      },
    ],
  },

  {
    grupo: 'Estancia',
    permisos: [
      {
        clave: 'estancia.ver',
        etiqueta: 'Entrar al módulo de estancia',
        descripcion: '',
      },
      {
        clave: 'estancia.registrar',
        etiqueta: 'Registrar llegadas y retiros',
        descripcion: '',
      },
      {
        clave: 'estancia.corte',
        etiqueta: 'Hacer corte de estancia (efectivo / tarjeta)',
        descripcion:
          'Ver lo cobrado en estancia por método de pago y hacer el corte para entregarlo.',
      },
      {
        clave: 'estancia.dashboard',
        etiqueta: 'Dashboard y cobranza histórica de estancia',
        descripcion:
          'Ver indicadores por periodo, consultar pendientes históricos agrupados y registrar su pago.',
      },
    ],
  },

  {
    grupo: 'Caja',
    permisos: [
      {
        clave: 'caja.ver',
        etiqueta: 'Ver concentrado semanal de caja',
        descripcion: '',
      },
      {
        clave: 'caja.asignar_plan_comedor',
        etiqueta: 'Asignar planes de comedor',
        descripcion:
          'Permite asignar mensualidades de comedor a un alumno desde Caja.',
      },
    ],
  },

  {
    grupo: 'Administración',
    permisos: [
      {
        clave: 'admin.usuarios',
        etiqueta: 'Gestionar usuarios y permisos',
        descripcion: '',
      },
      {
        clave: 'admin.docentes',
        etiqueta: 'Gestionar docentes de los planteles',
        descripcion:
          'Dar de alta docentes (nombre y número de empleado) que se eligen al iniciar sesión en la cuenta compartida del plantel.',
      },
      {
        clave: 'admin.importar',
        etiqueta: 'Importar alumnos por Excel',
        descripcion: '',
      },
      {
        clave: 'admin.config_estancia',
        etiqueta: 'Configurar tarifas de estancia',
        descripcion: '',
      },
      {
        clave: 'admin.config_comedor',
        etiqueta: 'Configurar precios de comedor',
        descripcion: '',
      },
      {
        clave: 'admin.planes_comedor',
        etiqueta: 'Gestionar planes de comedor',
        descripcion:
          'Crear, editar, activar y desactivar planes del catálogo de comedor.',
      },
      {
        clave: 'admin.calendario_comedor',
        etiqueta: 'Configurar calendario y vacaciones',
        descripcion:
          'Definir días de suspensión/vacaciones que se descuentan de los días de consumo.',
      },
      {
        clave: 'admin.pagos',
        etiqueta: 'Ver panel de pagos (estancia y cafetería)',
        descripcion: '',
      },
      {
        clave: 'admin.cargas_masivas',
        etiqueta: 'Cargas masivas de servicios',
        descripcion:
          'Permite cargar masivamente servicios de comedor y estancias. Esta función pertenece exclusivamente a Administración.',
      },
      {
        clave: 'admin.carga_retroactiva',
        etiqueta:
          'Hacer cargas retroactivas de comedor y estancia',
        descripcion:
          'Permite capturar servicios de una fecha y hora anteriores conservando la fecha real de captura.',
      },
      {
        clave: 'admin.log',
        etiqueta: 'Consultar la bitácora (log) de auditoría',
        descripcion:
          'Ver qué usuario registró cada movimiento (consumos, estancias, cobros, cortes, configuración).',
      },
      {
        clave: 'admin.auditoria',
        etiqueta: 'Auditar registros eliminados',
        descripcion:
          'Ver qué registros de comedor y estancia se eliminaron, quién los eliminó y la copia completa del registro. Normalmente solo el administrador.',
      },
      {
        clave: 'admin.notificaciones',
        etiqueta: 'Gestionar notificaciones (semanal, ticket de pago y saldo pendiente)',
        descripcion:
          'Cargar plantilla HTML y preparar envíos de resumen a padres/tutores.',
      },
    ],
  },
]

export const PERMISOS_COLABORADOR = ['alumnos.ver']

export function normalizarPermisos(permisos) {
  if (!Array.isArray(permisos)) return []
  return [...new Set(permisos.map((p) => String(p || '').trim()).filter(Boolean))]
}

export function tienePermiso(user, clave) {
  const permisos = normalizarPermisos(user?.permisos)
  if (!clave) return false

  return permisos.includes(PERMISO_ADMIN) || permisos.includes(clave)
}

/** Todos los permisos que dan acceso a alguna sección de Administración. */
export const PERMISOS_ADMIN_SECCIONES = ADMIN_SECCIONES.map((s) => s.permiso)

/**
 * Primera pantalla a la que el usuario SÍ tiene acceso. Se usa para el inicio
 * y para redirigir cuando entra a una ruta sin permiso (evita el ciclo
 * /alumnos -> /alumnos cuando no tiene "alumnos.ver").
 */
export function rutaInicial(user) {
  if (tienePermiso(user, 'caja.ver')) return '/caja'
  if (tienePermiso(user, 'cafeteria.ver')) return '/cafeteria'
  if (tienePermiso(user, 'estancia.ver') || tienePermiso(user, 'estancia.dashboard')) return '/estancia'
  if (tienePermiso(user, 'alumnos.ver')) return '/alumnos'
  if (PERMISOS_ADMIN_SECCIONES.some((p) => tienePermiso(user, p))) return '/admin'
  return '/sin-permisos'
}
