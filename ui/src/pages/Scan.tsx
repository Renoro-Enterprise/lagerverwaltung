import jsQR from 'jsqr'
import { FormEvent, useEffect, useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { api, Device } from '../api'
import { Head, Note } from '../ui'

/** Auf Etiketten steht die Adresse /d/NUMMER, auf fremden Aufklebern oft nur die Seriennummer. */
export function numberFrom(text: string) {
  const found = text.trim().match(/\/d\/([^/?#]+)/)
  try { return found ? decodeURIComponent(found[1]) : text.trim() } catch { return text.trim() }
}

export const lookup = (text: string) => api<Device>('GET', `/lookup/?number=${encodeURIComponent(numberFrom(text))}`)

export function Scan() {
  const [, go] = useLocation()
  const video = useRef<HTMLVideoElement>(null)
  const [message, setMessage] = useState('')
  const [camera, setCamera] = useState(true)
  const [typed, setTyped] = useState('')

  const find = async (text: string) => {
    try {
      const device = await lookup(text)
      navigator.vibrate?.(40)
      go(`/geraete/${device.id}`, { replace: true })
      return true
    } catch (e) { setMessage((e as Error).message); return false }
  }

  useEffect(() => {
    let stopped = false
    let stream: MediaStream | undefined
    let last = ''
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const look = async () => {
      const v = video.current
      if (stopped || !v) return
      if (v.videoWidth) {
        const scale = Math.min(1, 720 / v.videoWidth)
        canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale
        context.drawImage(v, 0, 0, canvas.width, canvas.height)
        const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
        if (code?.data && code.data !== last) {
          last = code.data
          if (await find(code.data)) return
        }
      }
      if (!stopped) setTimeout(look, 120)
    }
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        video.current!.srcObject = stream
        await video.current!.play()
        look()
      } catch { if (!stopped) setCamera(false) }
    })()
    return () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])

  return (
    <>
      <Head title="Scannen" />
      <div className="scan">
        {camera ? <div className="finder"><video ref={video} playsInline muted /></div>
          : <Note>Keine Kamera verfügbar. Erlaube den Zugriff oder gib die Nummer ein.</Note>}
        {message && <Note bad>{message}</Note>}
        <form className="tools" onSubmit={(e: FormEvent) => { e.preventDefault(); if (typed) find(typed) }}>
          <input className="mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Inventar- oder Seriennummer" aria-label="Inventar- oder Seriennummer" />
          <button className="primary">Öffnen</button>
        </form>
      </div>
    </>
  )
}
