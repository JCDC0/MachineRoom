export function createOwnerSession({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let base = null
  let credential = null
  let expiresAt = 0
  let timer = null
  let version = 0
  let ownerRequired = false
  const listeners = new Set()
  const address = (value) => {
    const raw = String(value ?? '').replace(/\/+$/, '')
    try { return new URL(raw || '/', globalThis.location?.href || 'http://localhost/').href.replace(/\/+$/, '') } catch { return raw }
  }
  function notify() { for (const listener of [...listeners]) listener() }
  function lock() {
    const hadCredential = credential !== null
    credential = null
    expiresAt = 0
    version += 1
    if (timer !== null) clearTimer(timer)
    timer = null
    if (hadCredential) notify()
  }
  function select(value) {
    const next = address(value)
    if (base !== next) { ownerRequired = false; lock(); base = next }
  }
  function unlocked() {
    if (credential && now() >= expiresAt) lock()
    return credential !== null
  }
  async function request(value, path, options = {}, fetchImpl = fetch) {
    const target = address(value)
    const current = unlocked() && target === base ? credential : null
    const requestVersion = version
    const headers = { ...options.headers }
    if (current) headers['X-MachineRoom-Owner'] = current
    let response
    try {
      response = await fetchImpl(`${String(value ?? '').replace(/\/+$/, '')}${path}`, { ...options, headers, redirect: 'manual' })
    } catch (error) {
      throw error
    }
    if (response.type === 'opaqueredirect' || response.redirected || (response.status >= 300 && response.status < 400)) {
      if (target === base && requestVersion === version) lock()
      throw new Error('The bridge redirected the request.')
    }
    if (response.status === 401 && target === base && requestVersion === version) {
      let body
      try { body = await response.clone().json() } catch {}
      if (body?.owner === true) { ownerRequired = true; const had = credential !== null; lock(); if (!had) notify() }
    }
    return response
  }
  async function status(value, fetchImpl = fetch) {
    const response = await request(value, '/api/owner/status', {}, fetchImpl)
    if (!response.ok) throw new Error('Could not read owner status.')
    return response.json()
  }
  async function pair(value, input, fetchImpl = fetch) {
    const target = address(value)
    if (target !== base) select(value)
    const requestVersion = version
    const response = await request(value, '/api/owner/pair', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: input }),
    }, fetchImpl)
    const result = await response.json()
    if (!response.ok) throw new Error(result?.error || 'Pairing failed.')
    const expiry = Date.parse(result?.expiresAt)
    if (requestVersion !== version || target !== base || typeof result?.credential !== 'string' || !result.credential || !Number.isFinite(expiry) || expiry <= now()) throw new Error('Pairing failed.')
    lock()
    ownerRequired = false
    credential = result.credential
    expiresAt = expiry
    timer = setTimer(lock, Math.min(expiry - now(), 2147483647))
    notify()
  }
  return { select, unlocked, lock, request, status, pair, ownerRequired: () => ownerRequired, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) } }
}

export const ownerSession = createOwnerSession()
