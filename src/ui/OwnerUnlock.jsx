import { useEffect, useState } from 'react'

export default function OwnerUnlock({ client }) {
  const [pairing, setPairing] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    setPairing(false)
    setUnlocked(client?.ownerSession?.unlocked() === true)
    const unsubscribe = client?.ownerSession?.subscribe(() => {
      if (active) setUnlocked(client.ownerSession.unlocked())
    })
    client?.ownerStatus?.().then((status) => {
      if (active) setPairing(status?.pairing === true)
    }).catch(() => {})
    return () => { active = false; unsubscribe?.() }
  }, [client])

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
