import { useEffect, useState } from 'react'
import { checkUpdate, installUpdate, isAndroid, isApp, VERSION } from './platform'
import { Dialog, Note } from './ui'

/** Fragt den Update-Server beim Start und danach alle vier Stunden. Ohne Netz bleibt es still. */
export function UpdateNotice() {
  const [version, setVersion] = useState<string | null>(null)
  const [later, setLater] = useState<string | null>(null)
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})

  useEffect(() => {
    if (!isApp) return
    const check = () => { checkUpdate().then(setVersion, () => {}) }
    check()
    const timer = setInterval(check, 4 * 60 * 60 * 1000)
    return () => clearInterval(timer)
  }, [])

  if (!version || version === later) return null
  const install = async () => {
    setState({ busy: true })
    try {
      await installUpdate()
      if (isAndroid) { setState({}); setLater(version) }
    } catch (e) { setState({ error: String(e) }) }
  }
  return (
    <Dialog title="Neue Version verfügbar" onClose={() => { if (!state.busy) setLater(version) }}>
      <div className="update">
      <p>Version {version} ist da, du nutzt {VERSION}.</p>
      <p className="muted">{isAndroid
        ? 'Der Browser lädt die neue App. Öffne danach die Datei und bestätige die Installation.'
        : 'Die App lädt das Update, installiert es und startet neu.'}</p>
      {state.error && <Note bad>{state.error}</Note>}
      <div className="actions">
        <button className="primary" disabled={state.busy} onClick={install}>{state.busy ? 'Wird geladen' : 'Jetzt aktualisieren'}</button>
        <button disabled={state.busy} onClick={() => setLater(version)}>Später</button>
      </div>
      </div>
    </Dialog>
  )
}
