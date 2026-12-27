import jsQR from 'jsqr'
import { ReactNode, RefObject, useEffect, useRef, useState } from 'react'
import { Note } from './ui'

/** Kamerabild, solange die Seite offen ist. */
export function useCamera() {
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<'wait' | 'on' | 'none'>('wait')
  useEffect(() => {
    let stopped = false
    let stream: MediaStream | undefined
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        video.current!.srcObject = stream
        await video.current!.play()
        setState('on')
      } catch { if (!stopped) setState('none') }
    })()
    return () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return { video, state }
}

export const Finder = ({ camera, children }: { camera: { video: RefObject<HTMLVideoElement | null>; state: string }; children?: ReactNode }) => (
  camera.state === 'none'
    ? <Note>Keine Kamera verfügbar. Schließe eine an oder erlaube den Zugriff.</Note>
    : <div className="finder"><video ref={camera.video} playsInline muted />{children}</div>
)

/** Sucht im Kamerabild nach QR-Codes. onCode gibt true zurück, wenn die Suche fertig ist. */
export function QrScanner({ onCode }: { onCode(text: string): Promise<boolean> }) {
  const camera = useCamera()
  const handler = useRef(onCode)
  handler.current = onCode
  useEffect(() => {
    if (camera.state !== 'on') return
    let stopped = false
    let last = ''
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const look = async () => {
      const v = camera.video.current
      if (stopped || !v) return
      const scale = Math.min(1, 720 / v.videoWidth)
      canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale
      if (canvas.width) {
        context.drawImage(v, 0, 0, canvas.width, canvas.height)
        const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
        if (code?.data && code.data !== last) {
          last = code.data
          if (await handler.current(code.data)) return
        }
      }
      if (!stopped) setTimeout(look, 120)
    }
    look()
    return () => { stopped = true }
  }, [camera.state])
  return <Finder camera={camera} />
}
