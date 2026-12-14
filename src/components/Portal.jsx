import { useEffect } from 'react'
import { createPortal } from 'react-dom'

/**
 * Renderiza sus hijos directamente en <body>, fuera del árbol de la página.
 * Así los paneles/modales `position: fixed` siempre cubren TODA la ventana
 * (ningún ancestro con transform/animation puede "atraparlos") y, mientras
 * están abiertos, se bloquea el scroll de la página de fondo para que el
 * desplazamiento ocurra solo dentro del panel.
 */
export default function Portal({ children, bloquearScroll = true }) {
  useEffect(() => {
    if (!bloquearScroll) return undefined
    const previo = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previo }
  }, [bloquearScroll])

  return createPortal(children, document.body)
}
