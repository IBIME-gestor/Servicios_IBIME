// Formatos compartidos. Solo afectan cómo se muestran o leen datos en pantalla.
export const dinero = (n) => `$${Number(n || 0).toFixed(2)}`
export const dineroMXN = (n) => `${dinero(n)} MXN`

/** Texto AAAA-MM-DD con año entre 2000 y 2100. */
export const fechaDiaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && Number(v.slice(0, 4)) >= 2000 && Number(v.slice(0, 4)) <= 2100

/** AAAA-MM-DD -> Date a medianoche, hora local. */
export const aFechaLocal = (v) => new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)))

/** Fecha de hoy (hora local) como AAAA-MM-DD. */
export const hoyISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
