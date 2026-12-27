import { FormEvent, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { api, Device } from '../api'
import { QrScanner } from '../camera'
import { useWarehouse } from '../prefs'
import { Head, Note } from '../ui'

/** Auf Etiketten steht die Adresse /d/NUMMER, auf fremden Aufklebern oft nur die Seriennummer. */
export function numberFrom(text: string) {
  const found = text.trim().match(/\/d\/([^/?#]+)/)
  try { return found ? decodeURIComponent(found[1]) : text.trim() } catch { return text.trim() }
}

export const lookup = (text: string) => api<Device>('GET', `~/lookup/?number=${encodeURIComponent(numberFrom(text))}`)

export function Scan() {
  const [, go] = useLocation()
  const { canEdit } = useWarehouse()
  const [message, setMessage] = useState('')
  const [typed, setTyped] = useState('')
  const find = async (text: string) => {
    try {
      const device = await lookup(text)
      navigator.vibrate?.(40)
      go(`/geraete/${device.id}`, { replace: true })
      return true
    } catch (e) { setMessage((e as Error).message); return false }
  }
  return (
    <>
      <Head title="Scannen">{canEdit && <Link href="/aufnehmen" className="button">Neues fotografieren</Link>}</Head>
      <div className="scan">
        <QrScanner onCode={find} />
        {message && <Note bad>{message}</Note>}
        <form className="tools" onSubmit={(e: FormEvent) => { e.preventDefault(); if (typed) find(typed) }}>
          <input className="mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Inventar- oder Seriennummer" aria-label="Inventar- oder Seriennummer" />
          <button className="primary">Öffnen</button>
        </form>
      </div>
    </>
  )
}
