import { useEffect, useState } from 'react'

export default function OwnerUnlock({ client, pairing: pairingOverride = undefined }) {
  const [pairing, setPairing] = useState(() => pairingOverride === true)
  const [unlocked, setUnlocked] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    let ticket = 0
    const required = () => client?.ownerSession?.ownerRequired?.() === true
    function readStatus() {
      const current = ++ticket
      if (typeof client?.ownerStatus !== 'function') {
        setPairing(required())
        return
      }
      client.ownerStatus().then((status) => {
        if (active && current === ticket) setPairing(status?.pairing === true)
      }).catch(() => {
        if (active && current === ticket) setPairing(required())
      })
    }
    setPairing(pairingOverride === true)
    setUnlocked(client?.ownerSession?.unlocked() === true)
    const unsubscribe = client?.ownerSession?.subscribe(() => {
      if (!active) return
      setUnlocked(client.ownerSession.unlocked())
      if (pairingOverride !== true && required()) readStatus()
    })
    if (pairingOverride === undefined) readStatus()
    return () => { active = false; unsubscribe?.() }
  }, [client, pairingOverride])

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await client.pairOwner(value)
      setValue('')
      setUnlocked(true)
    } catch (failure) {
      setValue('')
      setError(failure?.message || 'Pairing failed.')
    } finally { setBusy(false) }
  }

  if (!pairing) return null
  return (
    <section className="owner-unlock" aria-label="Owner controls">
      <span className="mr-side-field-label mono" role="status">Owner controls: {unlocked ? 'Unlocked' : 'Locked'}</span>
      {!unlocked && <form onSubmit={submit}>
        <label>Pairing value <input type="password" autoComplete="off" minLength={16} maxLength={256} value={value} onChange={(event) => setValue(event.target.value)} required /></label>
        <button className="hud-settings-switch" type="submit" disabled={busy}>Unlock</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
