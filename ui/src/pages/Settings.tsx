import { LogOut, Plus, QrCode, UserPlus, X } from 'lucide-react'
import QRCode from 'qrcode'
import { KeyboardEvent, useEffect, useState, useRef } from 'react'
import { Link } from 'wouter'
import { api, changed, CustomField, moment, useApi, User, Warehouse } from '../api'
import { navigation } from '../App'
import { getServer, VERSION } from '../platform'
import { Prefs, setPrefs, usePrefs, useWarehouse } from '../prefs'
import { Dialog, Field, Form, Head, Icon, Note, Switch, Tabs, Tape, toast } from '../ui'
import { RecoveryNote } from './Login'
import { InviteDialog, Member, People, useTeams } from './Teams'

type Token = { id: number; name: string; current: boolean; created_at: string; last_used_at: string }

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

function PairDialog({ onClose }: { onClose(): void }) {
  const [state, setState] = useState<{ code: string; qr: string } | null>(null)
  const [error, setError] = useState('')
  const start = async () => {
    try {
      const [{ code }, server] = await Promise.all([api('POST', '/auth/pair/'), getServer()])
      setState({ code, qr: await QRCode.toDataURL(`${server}/verbinden/#${code}`, { margin: 2, width: 480 }) }); setError('')
    } catch (e) { setError((e as Error).message) }
  }
  // Der Code gilt fünf Minuten. Kurz vorher kommt ein neuer.
  useEffect(() => { start(); const timer = setInterval(start, 4.5 * 60_000); return () => clearInterval(timer) }, [])
  return (
    <Dialog title="Weiteres Gerät verbinden" onClose={onClose}>
      <div className="setup">
        <p>Öffne die App auf dem anderen Gerät, tippe auf „Mit Code verbinden“ und scanne das hier. Das Gerät ist dann mit deinem Konto angemeldet.</p>
        {error && <Note bad>{error}</Note>}
        {state && <><img className="qr" src={state.qr} alt="QR-Code zum Verbinden" /><p>Ohne Kamera: <span className="recovery small">{state.code}</span></p></>}
        <p className="muted">Zeig den Code niemandem sonst. Er gilt fünf Minuten und nur einmal.</p>
      </div>
    </Dialog>
  )
}

function RecoveryForm({ onClose }: { onClose(): void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  return (
    <Dialog title="Wiederherstellungscode" onClose={onClose}>
      {code ? <div className="setup"><RecoveryNote code={code} onDone={onClose} /></div> : <Form action="Neuen Code anzeigen" onSubmit={async () => setCode((await api('POST', '/auth/recovery-code/', { password })).recovery)}>
        {(errors) => <Field label="Passwort" error={errors.password} hint="Ein früherer Code gilt danach nicht mehr"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
      </Form>}
    </Dialog>
  )
}

function DeleteAccount({ onClose, onGone }: { onClose(): void; onGone(): void }) {
  const [password, setPassword] = useState('')
  return (
    <Dialog title="Konto löschen" onClose={onClose}>
      <p className="setup">Dein Konto und alle Teams und Lager, in denen du allein bist, werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.</p>
      <Form action="Endgültig löschen" onSubmit={async () => { await api('DELETE', '/auth/me/', { password }); onGone() }}>
        {(errors) => <Field label="Passwort" error={errors.password}><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
      </Form>
    </Dialog>
  )
}

const ACCENTS: [Prefs['accent'], string][] = [['auto', 'Passend zum Lager'], ['yellow', 'Gelb'], ['blue', 'Blau'], ['green', 'Grün'], ['red', 'Rot'], ['grey', 'Grau']]

function Look() {
  const prefs = usePrefs()
  const warehouse = useWarehouse()
  return (
    <section className="narrow">
      <Field label="Farben"><Tabs label="Farben" value={prefs.theme} onChange={(theme) => setPrefs({ theme })} options={[['auto', 'Wie das Gerät'], ['light', 'Hell'], ['dark', 'Dunkel']]} /></Field>
      <div className="field"><span>Akzentfarbe</span><div className="swatches" role="group" aria-label="Akzentfarbe">
        {ACCENTS.map(([key, name]) => <button key={key} className={`swatch ${key}`} aria-label={name} title={name} aria-pressed={prefs.accent === key} onClick={() => setPrefs({ accent: key })}>{key === 'auto' && 'Auto'}</button>)}
      </div></div>
      <Field label="Abstände"><Tabs label="Abstände" value={prefs.density} onChange={(density) => setPrefs({ density })} options={[['roomy', 'Luftig'], ['compact', 'Dicht']]} /></Field>
      <Field label="Schrift"><Tabs label="Schrift" value={prefs.text} onChange={(text) => setPrefs({ text })} options={[['normal', 'Normal'], ['large', 'Groß']]} /></Field>
      <Field label="Startseite"><select value={prefs.start} onChange={(e) => setPrefs({ start: e.target.value })}>{navigation(warehouse).map(([href, text]) => <option key={href} value={href}>{text}</option>)}</select></Field>
      {warehouse.mode === 'home' && <Field label="Einträge zeigen als"><Tabs label="Ansicht" value={prefs.view} onChange={(view) => setPrefs({ view })} options={[['cards', 'Bilder'], ['list', 'Liste']]} /></Field>}
      {warehouse.use_places && <Switch label="Inhalt in Regalen zeichnen" hint="Aus ist schneller bei sehr großen Lagern" value={prefs.drawings} onChange={(drawings) => setPrefs({ drawings })} />}
      <p className="muted next">Das gilt nur für diese App auf diesem Gerät.</p>
    </section>
  )
}

/** "MAC-Adresse" wird zum Schlüssel "macadresse". Er bleibt gleich, wenn man das Feld umbenennt. */
const keyFor = (label: string, taken: string[]) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'feld'
  for (let i = 1; ; i++) { const key = i === 1 ? base : base + i; if (!taken.includes(key)) return key }
}

function WarehouseSettings() {
  const warehouse = useWarehouse()
  const [data, setData] = useState<Warehouse>(warehouse)
  const [category, setCategory] = useState('')
  const [field, setField] = useState<{ label: string; type: CustomField['type'] }>({ label: '', type: 'text' })
  const [gone, setGone] = useState<'delete' | null>(null)
  const [typed, setTyped] = useState('')
  const home = data.mode === 'home'
  const set = (part: Partial<Warehouse>) => setData({ ...data, ...part })
  const leave = async () => { await api('POST', '~/leave/').then(() => { toast(`Ausgetreten: ${warehouse.name}`); setPrefs({ warehouse: 0 }); changed() }, (e) => toast(e.message)) }
  if (!warehouse.canManage) return <section><p>Einstellen kann dieses Lager nur, wer es verwaltet.</p><div className="actions next"><button onClick={leave}>Lager verlassen</button></div></section>
  const addCategory = () => { const c = category.trim(); if (c && !data.categories.includes(c)) set({ categories: [...data.categories, c] }); setCategory('') }
  const addField = () => {
    const label = field.label.trim()
    if (label) set({ custom_fields: [...data.custom_fields, { ...field, label, key: keyFor(label, data.custom_fields.map((f) => f.key)) }] })
    setField({ label: '', type: 'text' })
  }
  const enter = (action: () => void) => (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); action() } }
  return (
    <div className="narrow">
      <Form action="Speichern" onSubmit={async () => { const { id, role, team, team_name, ...body } = data; await api('PATCH', `/warehouses/${id}/`, body); toast('Gespeichert'); changed() }}>
        {(errors) => <>
          <section>
            <Field label="Name" error={errors.name}><input value={data.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Modus" error={errors.mode} hint={home ? 'Nur das Nötigste, ohne Inventarnummern' : 'Mit Inventarnummern, Fächern und Buchungen'}><Tabs label="Modus" value={data.mode} onChange={(mode) => set({ mode })} options={[['company', 'Firma'], ['home', 'Zuhause']]} /></Field>
          </section>
          <section>
            <h2>Bereiche</h2>
            {home && <Switch label="Orte" hint="Räume, Regale und Kisten" value={data.use_places} onChange={(use_places) => set({ use_places })} />}
            <Switch label={home ? 'Verleihen' : 'Ausgeben an Empfänger'} value={data.use_recipients} onChange={(use_recipients) => set({ use_recipients })} />
            <Switch label={home ? 'Verlauf' : 'Buchungen'} hint="Aufgezeichnet wird immer, das hier blendet nur die Anzeige aus" value={data.use_history} onChange={(use_history) => set({ use_history })} />
            {!home && <Switch label="Etiketten drucken" value={data.use_labels} onChange={(use_labels) => set({ use_labels })} />}
          </section>
          {!home && <section>
            <h2>Inventarnummern</h2>
            <div className="pair">
              <Field label="Anfang" error={errors.number_prefix}><input className="mono" value={data.number_prefix} maxLength={12} onChange={(e) => set({ number_prefix: e.target.value })} /></Field>
              <Field label="Stellen" error={errors.number_digits}><input type="number" min="1" max="8" value={data.number_digits} onChange={(e) => set({ number_digits: Number(e.target.value) })} /></Field>
            </div>
            <p className="muted">So sieht die erste aus: <Tape>{data.number_prefix}{'1'.padStart(Math.min(data.number_digits || 1, 8), '0')}</Tape></p>
            <Field label="Hinweis vor Garantieende, in Tagen" error={errors.warranty_days} hint="0 schaltet den Hinweis aus"><input type="number" min="0" max="730" value={data.warranty_days} onChange={(e) => set({ warranty_days: Number(e.target.value) })} /></Field>
          </section>}
          <section>
            <h2>Kategorien</h2>
            {data.categories.length > 0 && <div className="chips">{data.categories.map((c) => <button type="button" key={c} onClick={() => set({ categories: data.categories.filter((x) => x !== c) })} aria-label={`${c} entfernen`}>{c}<Icon of={X} /></button>)}</div>}
            <div className="add-line"><input aria-label="Neue Kategorie" placeholder="Neue Kategorie" maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} onKeyDown={enter(addCategory)} /><button type="button" onClick={addCategory}>Hinzufügen</button></div>
          </section>
          <section>
            <h2>Eigene Felder</h2>
            {data.custom_fields.length > 0 && <ul className="plain">{data.custom_fields.map((f) => <li key={f.key}><span>{f.label} <span className="muted">{FIELD[f.type]}</span></span><button type="button" className="icon" aria-label={`${f.label} entfernen`} onClick={() => set({ custom_fields: data.custom_fields.filter((x) => x.key !== f.key) })}><Icon of={X} /></button></li>)}</ul>}
            <div className="add-line"><input aria-label="Neues Feld" placeholder="Zum Beispiel MAC-Adresse" maxLength={40} value={field.label} onChange={(e) => setField({ ...field, label: e.target.value })} onKeyDown={enter(addField)} />
              <select aria-label="Art des Felds" value={field.type} onChange={(e) => setField({ ...field, type: e.target.value as CustomField['type'] })}>{Object.entries(FIELD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button type="button" onClick={addField}>Hinzufügen</button></div>
            {errors.custom_fields && <Note bad>{errors.custom_fields}</Note>}
          </section>
        </>}
      </Form>
      <section className="danger">
        <h2>Lager verlassen oder löschen</h2>
        <div className="actions"><button onClick={leave}>Lager verlassen</button><button onClick={() => setGone('delete')}>Lager löschen</button></div>
      </section>
      {gone && <Dialog title={`${warehouse.name} löschen`} onClose={() => setGone(null)}>
        <p className="setup">Alle Einträge, Fotos und Buchungen darin werden endgültig gelöscht, auch für die anderen Mitglieder.</p>
        <Form action="Endgültig löschen" onSubmit={async () => { await api('DELETE', `/warehouses/${warehouse.id}/`, { name: typed }); toast(`Gelöscht: ${warehouse.name}`); setPrefs({ warehouse: 0 }); changed() }}>
          {(errors) => <Field label={`Zur Bestätigung den Namen eingeben: ${warehouse.name}`} error={errors.name}><input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></Field>}
        </Form>
      </Dialog>}
    </div>
  )
}
const FIELD = { text: 'Text', number: 'Zahl', date: 'Datum' }

function Access({ me }: { me: User }) {
  const warehouse = useWarehouse()
  const { data, error } = useApi<Member[]>('~/members/')
  const { data: teams } = useTeams()
  const [inviting, setInviting] = useState(false)
  const choices = teams?.filter((t) => t.role !== 'viewer' || t.id === warehouse.team) ?? []
  const share = (team: string) => api('PATCH', `/warehouses/${warehouse.id}/`, { team: Number(team) || null }).then(changed, (e) => { toast(e.message); changed() })
  return (
    <>
      <section>
        <h2>Team</h2>
        {teams && (choices.length || warehouse.team ? <>
          <Field label="Dieses Lager gehört zu" hint="Alle im Team kommen hinein, mit ihren Rechten aus dem Team"><select value={warehouse.team ?? ''} onChange={(e) => share(e.target.value)}>
            <option value="">Keinem Team</option>
            {warehouse.team && !choices.some((t) => t.id === warehouse.team) && <option value={warehouse.team}>{warehouse.team_name}</option>}
            {choices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          {choices.some((t) => t.id === warehouse.team) && <Link className="button" href={`/teams/${warehouse.team}`}>Team öffnen</Link>}
        </> : <><p>Mit einem Team teilst du mehrere Lager auf einmal.</p><div className="actions"><Link className="button" href="/teams">Zu den Teams</Link></div></>)}
      </section>
      <section>
        <header><h2>Nur in diesem Lager</h2><button onClick={() => setInviting(true)}><Icon of={UserPlus} />Einladen</button></header>
        {error && <Note bad>{error}</Note>}
        {data && <People members={data} me={me} path="~/members/" edit />}
      </section>
      {inviting && <InviteDialog to={warehouse.name} path="~/members/invite/" onClose={() => setInviting(false)} />}
    </>
  )
}

function Account({ user, onLogout }: { user: User; onLogout(): void }) {
  const { data: me } = useApi<User>('/auth/me/')
  const [dialog, setDialog] = useState<'password' | 'factor' | 'recovery' | 'delete' | null>(null)
  const on = (me ?? user).two_factor
  const close = () => setDialog(null)
  return (
    <>
      <section><h2>{user.username}</h2><div className="actions"><button onClick={() => setDialog('password')}>Passwort ändern</button><button onClick={onLogout}><Icon of={LogOut} />Abmelden</button></div></section>
      <section>
        <h2>Zweiter Faktor</h2>
        <p>{on ? 'Eingeschaltet. Bei der Anmeldung fragt der Server nach einem Code aus deiner Authenticator-App.' : 'Ausgeschaltet. Zur Anmeldung genügt dein Passwort.'}</p>
        <div className="actions"><button onClick={() => setDialog('factor')}>{on ? 'Ausschalten' : 'Einschalten'}</button></div>
      </section>
      <section>
        <h2>Wiederherstellungscode</h2>
        <p>Damit vergibst du ein neues Passwort, falls du deins vergisst.</p>
        <div className="actions"><button onClick={() => setDialog('recovery')}>Neuen Code anzeigen</button></div>
      </section>
      <section className="danger"><h2>Konto löschen</h2><div className="actions"><button onClick={() => setDialog('delete')}>Konto löschen</button></div></section>
      {dialog === 'password' && <PasswordForm onClose={close} />}
      {dialog === 'factor' && <TwoFactorForm on={on} onClose={close} />}
      {dialog === 'recovery' && <RecoveryForm onClose={close} />}
      {dialog === 'delete' && <DeleteAccount onClose={close} onGone={onLogout} />}
    </>
  )
}

function Apps() {
  const { data: tokens } = useApi<Token[]>('/tokens/')
  const [pairing, setPairing] = useState(false)
  const [server, setServer] = useState('')
  useEffect(() => { getServer().then(setServer) }, [])
  return (
    <section className="narrow">
      <p>Handy und PC greifen auf dasselbe Konto zu. Was du hier änderst, steht sofort auch dort.</p>
      <div className="actions"><button className="primary" onClick={() => setPairing(true)}><Icon of={QrCode} />Weiteres Gerät verbinden</button></div>
      <h2 className="next">Verbundene Geräte</h2>
      <ul className="plain">{tokens?.map((t) => (
        <li key={t.id}><span>{t.name} <span className="muted">{t.current ? 'dieses Gerät' : `zuletzt ${moment(t.last_used_at)}`}</span></span>
          {!t.current && <button onClick={async () => { await api('DELETE', `/tokens/${t.id}/`).catch((e) => toast(e.message)); changed() }}>Trennen</button>}</li>
      ))}</ul>
      <p className="muted next">Version {VERSION}, verbunden mit {server.replace('https://', '')}</p>
      {pairing && <PairDialog onClose={() => { setPairing(false); changed() }} />}
    </section>
  )
}

export function Settings({ user, tab = 'aussehen', onLogout }: { user: User; tab?: string; onLogout(): void }) {
  // Am Handy passen nicht alle Reiter nebeneinander, der offene soll zu sehen sein.
  const bar = useRef<HTMLElement>(null)
  useEffect(() => { bar.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [tab])
  const warehouse = useWarehouse()
  const tabs = [
    ['aussehen', 'Aussehen'], ['lager', 'Dieses Lager'], ...(warehouse.canManage ? [['mitglieder', 'Zugriff']] : []),
    ['geraete', 'Verbundene Geräte'], ['konto', 'Konto'], ...(user.role === 'admin' ? [['server', 'Server']] : []),
  ]
  return (
    <>
      <Head title="Einstellungen" />
      <div className="settings">
      <nav ref={bar} className="tabs links-tabs" aria-label="Einstellungen">{tabs.map(([key, text]) => <Link key={key} href={`/einstellungen/${key}`} replace aria-current={key === tab ? 'page' : undefined}>{text}</Link>)}</nav>
      <div>
      {tab === 'aussehen' && <Look />}
      {tab === 'lager' && <WarehouseSettings key={JSON.stringify(warehouse)} />}
      {tab === 'mitglieder' && warehouse.canManage && <Access me={user} />}
      {tab === 'geraete' && <Apps />}
      {tab === 'konto' && <Account user={user} onLogout={onLogout} />}
      {tab === 'server' && user.role === 'admin' && <Users me={user} />}
      </div>
      </div>
    </>
  )
}

function UserForm({ user, self, onClose }: { user?: User; self: boolean; onClose(): void }) {
  const [data, setData] = useState({ username: user?.username ?? '', role: user?.role ?? 'technician' as User['role'], is_active: user?.is_active ?? true })
  const [password, setPassword] = useState('')
  return (
    <Dialog title={user ? user.username : 'Konto anlegen'} onClose={onClose}>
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
              <Field label="Rolle" error={errors.role}><Tabs label="Rolle" value={data.role} options={[['technician', 'Benutzer'], ['admin', 'Server-Admin']]} onChange={(role) => setData({ ...data, role })} /></Field>
              {user && <Field label="Konto"><Tabs label="Konto" value={data.is_active ? 'on' : 'off'} options={[['on', 'Aktiv'], ['off', 'Gesperrt']]} onChange={(v) => setData({ ...data, is_active: v === 'on' })} /></Field>}
            </>}
          </>
        )}
      </Form>
    </Dialog>
  )
}

function Users({ me }: { me: User }) {
  const { data, error } = useApi<User[]>('/users/')
  const [open, setOpen] = useState<User | 'new' | null>(null)
  return (
    <>
      <div className="server-users"><p>Alle Konten auf diesem Server. In fremde Lager siehst du damit nicht hinein.</p><button className="primary" onClick={() => setOpen('new')}><Icon of={Plus} />Konto anlegen</button></div>
      {error && <Note bad>{error}</Note>}
      {data && <table className="list">
        <thead><tr><th>Name</th><th>Rolle</th><th>Zweiter Faktor</th><th>Konto</th></tr></thead>
        <tbody>{data.map((u) => (
          <tr key={u.id} onClick={() => setOpen(u)}>
            <td className="main"><button className="link">{u.username}</button></td><td>{u.role === 'admin' ? 'Server-Admin' : 'Benutzer'}</td>
            <td className="muted">{u.two_factor ? 'an' : 'aus'}</td><td className={u.is_active ? 'muted' : 'short'}>{u.is_active ? 'aktiv' : 'gesperrt'}</td>
          </tr>
        ))}</tbody>
      </table>}
      {open && <UserForm user={open === 'new' ? undefined : open} self={open !== 'new' && open.id === me.id} onClose={() => setOpen(null)} />}
    </>
  )
}
