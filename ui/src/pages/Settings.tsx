import { LogOut, Plus } from 'lucide-react'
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

export function Settings({ user, onLogout }: { user: User; onLogout(): void }) {
  const { data: tokens } = useApi<Token[]>('/tokens/')
  const [changing, setChanging] = useState(false)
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
            <td className="muted">{u.two_factor ? 'eingerichtet' : 'fehlt'}</td><td className={u.is_active ? 'muted' : 'short'}>{u.is_active ? 'aktiv' : 'gesperrt'}</td>
          </tr>
        ))}</tbody>
      </table>}
      {open && <UserForm user={open === 'new' ? undefined : open} self={open !== 'new' && open.id === me.id} onClose={() => setOpen(null)} />}
    </>
  )
}
