import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { api, ApiError, User } from '../api'
import { checkServer, DEFAULT_SERVER, getServer, isAndroid, isApp, setServer } from '../platform'
import { RackPlace, Racks } from '../Rack'
import { Field, Form } from '../ui'

const d = (category: string, status = 'in_stock') => ({ id: Math.random(), number: '', name: '', category, status })
const p = (compartment: string, devices: ReturnType<typeof d>[], cartons: number[] = []): RackPlace => ({
  id: Number(compartment), room: '', shelf: '', compartment, devices,
  materials: cartons.map((quantity, id) => ({ id, name: '', quantity })),
})
const SCENE = [
  p('1', [d('Laptop'), d('Laptop'), d('Laptop'), d('Laptop'), d('Laptop', 'defect'), d('Monitor'), d('Monitor')]),
  p('2', [d('Server'), d('Server'), d('Switch')], [24]),
  p('3', [d(''), d('')], [48, 12]),
  p('4', [d('Phone'), d('Phone'), d('Phone'), d('Switch'), d('Laptop'), d('Laptop')], [6]),
]

export function Login({ onDone }: { onDone(user: User): void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [step, setStep] = useState<{ code: string; uri?: string; secret?: string } | null>(null)
  const [otp, setOtp] = useState('')
  const [qr, setQr] = useState('')
  const [server, setServerText] = useState(DEFAULT_SERVER)

  useEffect(() => { getServer().then(setServerText) }, [])
  useEffect(() => { if (step?.uri) QRCode.toDataURL(step.uri, { margin: 2, width: 360 }).then(setQr) }, [step?.uri])

  const submit = async () => {
    if (isApp) {
      try { await setServer(checkServer(server.trim())) } catch (e) {
        throw new ApiError(400, '', { server: e instanceof TypeError ? 'Das ist keine gültige Adresse.' : (e as Error).message })
      }
    }
    try {
      const reply = await api('POST', '/auth/login/', {
        username, password, otp, client: isApp ? 'app' : 'web', name: isAndroid ? 'Android-App' : 'Windows-App',
      })
      onDone(reply.user)
    } catch (error) {
      if (error instanceof ApiError && error.data?.code?.startsWith('otp_')) {
        setStep(error.data); setOtp('')
        if (!error.data.detail) return
      }
      throw error
    }
  }

  return (
    <div className="login">
      <main>
        <div className="brand"><img src="/icon.svg" alt="" />Lagerverwaltung</div>
        {!step ? (
          <>
            <h1>Anmelden</h1>
            <Form key="password" action="Anmelden" onSubmit={submit}>
              {(errors) => (
                <>
                  <Field label="Benutzername"><input name="username" autoComplete="username" autoCapitalize="none" autoFocus required value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
                  <Field label="Passwort"><input name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
                  {isApp && <Field label="Server" error={errors.server} hint="Adresse deines Lagerservers"><input inputMode="url" autoCapitalize="none" value={server} onChange={(e) => setServerText(e.target.value)} /></Field>}
                </>
              )}
            </Form>
          </>
        ) : (
          <>
            <h1>{step.code === 'otp_setup' ? 'Zweiten Faktor einrichten' : 'Code eingeben'}</h1>
            {step.code === 'otp_setup' ? (
              <>
                <p>Scanne den Code mit einer Authenticator-App. Danach fragt die Anmeldung immer nach den 6 Ziffern daraus.</p>
                {qr && <img className="qr" src={qr} alt="QR-Code für die Authenticator-App" />}
                <p className="muted">Ohne Kamera: <code>{step.secret}</code></p>
              </>
            ) : <p>Die 6 Ziffern stehen in deiner Authenticator-App.</p>}
            <Form key="otp" action="Bestätigen" onSubmit={submit}
              extra={<button type="button" onClick={() => { setStep(null); setPassword('') }}>Zurück</button>}>
              {() => <Field label="Code"><input className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus value={otp} onChange={(e) => setOtp(e.target.value)} /></Field>}
            </Form>
          </>
        )}
      </main>
      <aside aria-hidden><Racks places={SCENE} link={false} /></aside>
    </div>
  )
}
