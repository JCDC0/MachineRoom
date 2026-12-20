export function pageHidden(doc = globalThis.document) {
  if (!doc) return false
  if (typeof doc.hidden === 'boolean') return doc.hidden
  return doc.visibilityState === 'hidden'
}

export function onPageVisible(callback, doc = globalThis.document) {
  if (typeof callback !== 'function' || !doc || typeof doc.addEventListener !== 'function') {
    return () => {}
  }
  function onVisibilityChange() {
    if (!pageHidden(doc)) callback()
  }
  doc.addEventListener('visibilitychange', onVisibilityChange)
  return () => {
    doc.removeEventListener?.('visibilitychange', onVisibilityChange)
  }
}

export function pollWhileVisible(read, everyMs, doc = globalThis.document) {
  const tick = () => {
    if (!pageHidden(doc)) read()
  }
  tick()
  const timer = setInterval(tick, everyMs)
  const stopVisible = onPageVisible(read, doc)
  return {
    tick,
    stop() {
      clearInterval(timer)
      stopVisible()
    },
  }
}
