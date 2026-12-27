import { ScanLine } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError, TreePlace, User } from '../api'
import { QrScanner } from '../camera'
import { checkServer, DEFAULT_SERVER, deviceName, getServer, isAndroid, setServer } from '../platform'
import { Rack } from '../Rack'
import { Field, Form, Icon, Note } from '../ui'

const d = (category: string, status = 'in_stock') => ({ id: Math.random(), number: '', name: '', category, status, photo: null }) as TreePlace['devices'][number]
const p = (name: string, devices: TreePlace['devices'], cartons: number[] = []): TreePlace => ({
  id: Number(name), parent: null, kind: 'compartment', name, label: '', devices,
  materials: cartons.map((quantity, id) => ({ id, name: '', category: '', quantity, photo: null })),
})
export const SCENE = [
  p('1', [d('Laptop'), d('Laptop'), d('Laptop'), d('Laptop'), d('Laptop', 'defect'), d('Monitor'), d('Monitor')]),
  p('2', [d('Server'), d('Server'), d('Switch')], [24]),
  p('3', [d(''), d('')], [48, 12]),
  p('4', [d('Phone'), d('Phone'), d('Phone'), d('Switch'), d('Laptop'), d('Laptop')], [6]),
]

/** Der QR-Code der anderen App enthält Server und Einmalcode: https://server/verbinden/#CODE */
export function readPairing(text: string) {
  const found = text.trim().match(/^(https?:\/\/[^/\s]+)\/verbinden\/?#([A-Za-z0-9-]+)$/)
  return found ? { server: found[1], code: found[2] } : null
}

async function applyServer(text: string) {
  try { await setServer(checkServer(text.trim())) } catch (e) {
    throw new ApiError(400, '', { server: e instanceof TypeError ? 'Das ist keine gültige Adresse.' : (e as Error).message })
  }
}

type Props = { server: string; setServerText(v: string): void; onDone(user: User): void; back(): void }

const ServerField = ({ server, setServerText, error }: Pick<Props, 'server' | 'setServerText'> & { error?: string }) => (
  <details className="server" open={server !== DEFAULT_SERVER || !!error}>
    <summary>Eigener Server</summary>
    <Field label="Adresse" error={error}><input inputMode="url" autoCapitalize="none" value={server} onChange={(e) => setServerText(e.target.value)} /></Field>
  </details>
)

/** Der Code erscheint nur dieses eine Mal. */
export function RecoveryNote({ code, onDone }: { code: string; onDone(): void }) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <p>Schreib dir diesen Code auf. Nur damit kommst du wieder in dein Konto, wenn du dein Passwort vergisst. Er wird nicht noch einmal angezeigt.</p>
      <p className="recovery">{code}</p>
      <div className="actions">
        <button className="primary" onClick={onDone}>Code ist notiert</button>
        <button onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true), () => {})}>{copied ? 'Kopiert' : 'Kopieren'}</button>
      </div>
    </>
  )
}

function Pair({ server, setServerText, onDone, back }: Props) {
  const [code, setCode] = useState('')
  const [scanning, setScanning] = useState(isAndroid)
  const [strange, setStrange] = useState('')
  const claim = async (at: string, value: string) => {
    await applyServer(at)
    onDone((await api('POST', '/auth/pair/claim/', { code: value, name: deviceName })).user)
  }
  const [error, setError] = useState('')
  return (
    <>
      <h1>App verbinden</h1>
      <p>Öffne die App, in der du schon angemeldet bist, und dort Einstellungen, Geräte, „Weiteres Gerät verbinden“.</p>
      {scanning ? <>
        <QrScanner onCode={async (text) => {
          const pairing = readPairing(text)
          if (!pairing) { setError('Das ist kein Code zum Verbinden.'); return false }
          setCode(pairing.code); setServerText(pairing.server); setScanning(false); setError('')
          // Bei einem fremden Server entscheidet der Mensch, nicht der QR-Code.
          if (pairing.server !== server) { setStrange(pairing.server); return true }
          claim(pairing.server, pairing.code).catch((e) => setError(e.message || e.fields?.server || e.fields?.code))
          return true
        }} />
        {error && <Note bad>{error}</Note>}
        <button onClick={() => setScanning(false)}>Code eintippen</button>
      </> : <>
        {strange && <Note>Dieser Code gehört zum Server {strange}. Verbinde dich nur, wenn du ihn kennst.</Note>}
        {error && <Note bad>{error}</Note>}
        <Form action="Verbinden" onSubmit={() => claim(server, code)} extra={<button type="button" onClick={() => { setError(''); setScanning(true) }}><Icon of={ScanLine} />QR-Code scannen</button>}>
          {(errors) => <>
            <Field label="Code" error={errors.code}><input className="code" autoCapitalize="characters" autoComplete="off" maxLength={16} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <ServerField {...{ server, setServerText }} error={errors.server} />
          </>}
        </Form>
      </>}
      <button className="link" onClick={back}>Mit Passwort anmelden</button>
    </>
  )
}

function Register({ server, setServerText, onDone, back }: Props) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [code, setCode] = useState('')
  // Vor dem Ausfüllen sagen, wenn der eingestellte Server keine neuen Konten annimmt.
  const [closed, setClosed] = useState(false)
  const [still, setStill] = useState(false)
  const look = () => api('GET', '/info/').then((i) => { setClosed(!i.registration); return !i.registration })
  useEffect(() => { look().catch(() => {}) }, [])
  const signIn = async () => onDone((await api('POST', '/auth/login/', { username, password, name: deviceName })).user)
  if (code) return <><h1>Dein Wiederherstellungscode</h1><RecoveryNote code={code} onDone={signIn} /></>
  if (closed) return (
    <>
      <h1>Hier ist die Registrierung zu</h1>
      <p>Auf diesem Server legt nur der Betreiber Konten an. Bitte ihn um Benutzername und Passwort und melde dich damit an.</p>
      <div className="actions"><button className="primary" onClick={back}>Zur Anmeldung</button></div>
      <div className="other-server">
      <Form action="Diesen Server nehmen" onSubmit={async () => { setStill(false); await applyServer(server); setStill(await look()) }}>
        {(errors) => <><ServerField {...{ server, setServerText }} error={errors.server} />{still && <Note bad>Auch dieser Server nimmt keine neuen Konten an.</Note>}</>}
      </Form>
      </div>
    </>
  )
  return (
    <>
      <h1>Kostenloses Konto</h1>
      <Form action="Konto anlegen" onSubmit={async () => {
        await applyServer(server)
        const reply = await api('POST', '/auth/register/', { username, password, private: isPrivate })
        setUsername(reply.username); setCode(reply.recovery)
      }}>
        {(errors) => <>
          <Field label="Benutzername" error={errors.username}><input autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Passwort" error={errors.password} hint="Mindestens 12 Zeichen"><input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <label className="check-line"><input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /><span>Ich nutze das Lagerungssystem privat{errors.private && <small role="alert">{errors.private}</small>}</span></label>
          <ServerField {...{ server, setServerText }} error={errors.server} />
        </>}
      </Form>
      <button className="link" onClick={back}>Ich habe schon ein Konto</button>
    </>
  )
}

function Recover({ server, setServerText, back }: Props) {
  const [data, setData] = useState({ username: '', code: '', new: '' })
  const [code, setCode] = useState('')
  const set = (key: keyof typeof data) => (e: { target: { value: string } }) => setData({ ...data, [key]: e.target.value })
  if (code) return <><h1>Dein neuer Code</h1><p>Dein Passwort ist geändert, der zweite Faktor ist ausgeschaltet und alle Apps sind abgemeldet.</p><RecoveryNote code={code} onDone={back} /></>
  return (
    <>
      <h1>Passwort vergessen</h1>
      <p>Mit deinem Wiederherstellungscode vergibst du ein neues Passwort. Auf einem eigenen Server kann das auch der Betreiber.</p>
      <Form action="Passwort ändern" onSubmit={async () => { await applyServer(server); setCode((await api('POST', '/auth/recover/', data)).recovery) }}>
        {(errors) => <>
          <Field label="Benutzername"><input autoComplete="username" autoCapitalize="none" value={data.username} onChange={set('username')} /></Field>
          <Field label="Wiederherstellungscode" error={errors.code}><input className="mono" autoCapitalize="characters" autoComplete="off" value={data.code} onChange={set('code')} /></Field>
          <Field label="Neues Passwort" error={errors.new} hint="Mindestens 12 Zeichen"><input type="password" autoComplete="new-password" value={data.new} onChange={set('new')} /></Field>
          <ServerField {...{ server, setServerText }} error={errors.server} />
        </>}
      </Form>
      <button className="link" onClick={back}>Zurück zur Anmeldung</button>
    </>
  )
}

function SignIn({ server, setServerText, onDone, go }: Omit<Props, 'back'> & { go(to: 'pair' | 'register' | 'recover'): void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [step, setStep] = useState(false)
  const [otp, setOtp] = useState('')
  const submit = async () => {
    await applyServer(server)
    try {
      onDone((await api('POST', '/auth/login/', { username, password, otp, name: deviceName })).user)
    } catch (error) {
      if (error instanceof ApiError && error.data?.code === 'otp_required') {
        setStep(true); setOtp('')
        if (!error.data.detail) return
      }
      throw error
    }
  }
  if (step) return (
    <>
      <h1>Code eingeben</h1>
      <p>Die 6 Ziffern stehen in deiner Authenticator-App.</p>
      <Form key="otp" action="Bestätigen" onSubmit={submit} extra={<button type="button" onClick={() => { setStep(false); setPassword('') }}>Zurück</button>}>
        {() => <Field label="Code"><input className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus value={otp} onChange={(e) => setOtp(e.target.value)} /></Field>}
      </Form>
    </>
  )
  return (
    <>
      <h1>Anmelden</h1>
      <Form key="password" action="Anmelden" onSubmit={submit} extra={<button type="button" onClick={() => go('pair')}><Icon of={ScanLine} />Mit Code verbinden</button>}>
        {(errors) => <>
          <Field label="Benutzername"><input name="username" autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Passwort"><input name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <ServerField {...{ server, setServerText }} error={errors.server} />
        </>}
      </Form>
      <p className="links"><button className="link" onClick={() => go('register')}>Kostenloses Konto anlegen</button><button className="link" onClick={() => go('recover')}>Passwort vergessen</button></p>
    </>
  )
}

export function Login({ onDone }: { onDone(user: User): void }) {
  const [step, setStep] = useState<'signin' | 'pair' | 'register' | 'recover'>('signin')
  const [server, setServerText] = useState(DEFAULT_SERVER)
  useEffect(() => { getServer().then(setServerText) }, [])
  const props = { server, setServerText, onDone, back: () => setStep('signin') }
  return (
    <div className="login">
      <main>
        <div className="brand"><img src="/icon.svg" alt="" />Renoro Lager</div>
        {step === 'signin' && <SignIn {...props} go={setStep} />}
        {step === 'pair' && <Pair {...props} />}
        {step === 'register' && <Register {...props} />}
        {step === 'recover' && <Recover {...props} />}
      </main>
      <aside aria-hidden><Rack boards={SCENE} /></aside>
    </div>
  )
}
