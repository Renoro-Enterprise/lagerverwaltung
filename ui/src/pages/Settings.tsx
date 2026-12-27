import { LogOut, Plus } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { api, changed, moment, useApi, User } from '../api'
import { getServer, isApp, RELEASES, VERSION } from '../platform'
import { Dialog, Field, Form, Head, Icon, Note, Tabs, toast } from '../ui'

type Token = { id: number; name: string; username: string; created_at: string; last_used_at: string }

function PasswordForm({ onClose }: { onClose(): void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  return (
    <Dialog title="Passwort ändern" onClose={onClose}>
      <Form action="Passwort ändern" onSubmit={async () => { await api('POST', '/auth/password/', { current, new: next }); toast('Passwort geändert'); changed(); onClose() }}>
        {(errors) => (
          <>
            <Field label="Aktuelles Passwort" error={errors.current}><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
            <Field label="Neues Passwort" error={errors.new} hint="Mindestens 12 Zeichen"><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

function TwoFactorForm({ on, onClose }: { on: boolean; onClose(): void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null)
  const done = (text: string) => { toast(text); changed(); onClose() }
  const submit = async () => {
    if (on) {
      await api('DELETE', '/auth/two-factor/', { password })
      done('Zweiter Faktor ausgeschaltet')
    } else if (!setup) {
      const { uri, secret } = await api('POST', '/auth/two-factor/', { password })
      setSetup({ qr: await QRCode.toDataURL(uri, { margin: 2, width: 360 }), secret })
    } else {
      await api('POST', '/auth/two-factor/', { password, code })
      done('Zweiter Faktor eingeschaltet')
    }
  }
  return (
    <Dialog title={on ? 'Zweiten Faktor ausschalten' : 'Zweiten Faktor einschalten'} onClose={onClose}>
      {setup && <div className="setup">
        <p>Scanne den Code mit einer Authenticator-App und gib die 6 Ziffern daraus ein.</p>
        <img className="qr" src={setup.qr} alt="QR-Code für die Authenticator-App" />
        <p className="muted">Ohne Kamera: <code>{setup.secret}</code></p>
      </div>}
      <Form key={setup ? 'code' : 'password'} action={on ? 'Ausschalten' : setup ? 'Einschalten' : 'Weiter'} onSubmit={submit}>
        {(errors) => setup
          ? <Field label="Code" error={errors.code}><input className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus required value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          : <Field label="Passwort" error={errors.password}><input type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
      </Form>
    </Dialog>
  )
}

export function Settings({ user, onLogout }: { user: User; onLogout(): void }) {
  const { data: tokens } = useApi<Token[]>('/tokens/')
  const { data: me } = useApi<User>('/auth/me/')
  const [changing, setChanging] = useState(false)
  const [twoFactor, setTwoFactor] = useState(false)
  const on = (me ?? user).two_factor
  const [server, setServer] = useState('')
  useEffect(() => { getServer().then(setServer) }, [])
  return (
    <>
      <Head title="Einstellungen" />
      <section>
        <h2>Konto</h2>
        <p>{user.username}, {user.role === 'admin' ? 'Admin' : 'Techniker'}</p>
        <div className="actions">
          <button onClick={() => setChanging(true)}>Passwort ändern</button>
          <button onClick={onLogout}><Icon of={LogOut} />Abmelden</button>
        </div>
      </section>
      <section>
        <h2>Zweiter Faktor</h2>
        <p>{on ? 'Eingeschaltet. Bei der Anmeldung fragt der Server nach einem Code aus deiner Authenticator-App.' : 'Ausgeschaltet. Zur Anmeldung genügt dein Passwort.'}</p>
        <div className="actions"><button onClick={() => setTwoFactor(true)}>{on ? 'Ausschalten' : 'Einschalten'}</button></div>
      </section>
      <section>
        <h2>Angemeldete Apps</h2>
        {tokens?.length ? <ul className="plain narrow">{tokens.map((t) => (
          <li key={t.id}><span>{t.name} <span className="muted">· {t.username} · zuletzt {moment(t.last_used_at)}</span></span>
            <button onClick={async () => { await api('DELETE', `/tokens/${t.id}/`).catch((e) => toast(e.message)); changed() }}>Abmelden</button></li>
        ))}</ul> : <Note>Keine App angemeldet</Note>}
      </section>
      {!isApp && (
        <section>
          <h2>Apps laden</h2>
          <div className="actions">
            <a className="button" href={`${RELEASES}/Lagerverwaltung-Setup.exe`}>Windows-App</a>
            <a className="button" href={`${RELEASES}/Lagerverwaltung.apk`}>Android-App</a>
          </div>
        </section>
      )}
      <p className="muted">Version {VERSION}{isApp && `, verbunden mit ${server.replace('https://', '')}`}</p>
      {twoFactor && <TwoFactorForm on={on} onClose={() => setTwoFactor(false)} />}
      {changing && <PasswordForm onClose={() => setChanging(false)} />}
    </>
  )
}

function UserForm({ user, self, onClose }: { user?: User; self: boolean; onClose(): void }) {
  const [data, setData] = useState({ username: user?.username ?? '', role: user?.role ?? 'technician' as User['role'], is_active: user?.is_active ?? true })
  const [password, setPassword] = useState('')
  return (
    <Dialog title={user ? user.username : 'Benutzer anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        await api(user ? 'PATCH' : 'POST', user ? `/users/${user.id}/` : '/users/', { ...data, ...(password && { password }) })
        toast(`Gespeichert: ${data.username}`); changed(); onClose()
      }} extra={user && !self && user.two_factor && (
        <button type="button" onClick={async () => {
          await api('POST', `/users/${user.id}/reset_two_factor/`).then(() => toast('Zweiter Faktor zurückgesetzt'), (e) => toast(e.message)); changed(); onClose()
        }}>Zweiten Faktor zurücksetzen</button>
      )}>
        {(errors) => (
          <>
            <Field label="Benutzername" error={errors.username}><input autoCapitalize="none" autoComplete="off" value={data.username} onChange={(e) => setData({ ...data, username: e.target.value })} /></Field>
            <Field label={user ? 'Neues Passwort (leer lassen, wenn unverändert)' : 'Passwort'} error={errors.password} hint="Mindestens 12 Zeichen">
              <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {!self && <>
              <Field label="Rolle" error={errors.role}><Tabs label="Rolle" value={data.role} options={[['technician', 'Techniker'], ['admin', 'Admin']]} onChange={(role) => setData({ ...data, role })} /></Field>
              {user && <Field label="Konto"><Tabs label="Konto" value={data.is_active ? 'on' : 'off'} options={[['on', 'Aktiv'], ['off', 'Gesperrt']]} onChange={(v) => setData({ ...data, is_active: v === 'on' })} /></Field>}
            </>}
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function Users({ me }: { me: User }) {
  const { data, error } = useApi<User[]>('/users/')
  const [open, setOpen] = useState<User | 'new' | null>(null)
  return (
    <>
      <Head title="Benutzer"><button className="primary" onClick={() => setOpen('new')}><Icon of={Plus} />Benutzer anlegen</button></Head>
      {error && <Note bad>{error}</Note>}
      {data && <table className="list">
        <thead><tr><th>Name</th><th>Rolle</th><th>Zweiter Faktor</th><th>Konto</th></tr></thead>
        <tbody>{data.map((u) => (
          <tr key={u.id} onClick={() => setOpen(u)}>
            <td className="main"><button className="link">{u.username}</button></td><td>{u.role === 'admin' ? 'Admin' : 'Techniker'}</td>
            <td className="muted">{u.two_factor ? 'an' : 'aus'}</td><td className={u.is_active ? 'muted' : 'short'}>{u.is_active ? 'aktiv' : 'gesperrt'}</td>
          </tr>
        ))}</tbody>
      </table>}
      {open && <UserForm user={open === 'new' ? undefined : open} self={open !== 'new' && open.id === me.id} onClose={() => setOpen(null)} />}
    </>
  )
}
