/**
 * Synchronize the map with its actual container after responsive layout changes.
 * Coalesce notifications into one animation frame; never resize a hidden map.
 * Camera fitting remains the responsibility of the route planner.
 */
export function observeMapContainer(element: HTMLElement, resize: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  let active = true
  let frame: number | null = null
  let width = -1
  let height = -1
  const observer = new ResizeObserver(() => {
    if (!active || frame !== null) return
    frame = window.requestAnimationFrame(() => {
      frame = null
      if (!active) return
      const nextWidth = element.clientWidth
      const nextHeight = element.clientHeight
      if (nextWidth === width && nextHeight === height) return
      width = nextWidth
      height = nextHeight
      if (width > 0 && height > 0) resize()
    })
  })
  observer.observe(element)
  return () => {
    active = false
    observer.disconnect()
    if (frame !== null) window.cancelAnimationFrame(frame)
    frame = null
  }
}
