import { Copy, House, LogOut, Pencil, Plus, Trash2, UserPlus, Warehouse as Hall } from 'lucide-react'
import { ReactNode, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { api, Booking, changed, Mode, Role, ROLE, useApi, User, Warehouse } from '../api'
import { getServer, DEFAULT_SERVER } from '../platform'
import { setPrefs } from '../prefs'
import { Dialog, Field, Form, Head, Icon, Note, Tabs, Tape, toast } from '../ui'
import { Bookings } from './History'

export type Member = { id: number; username: string; role: Role; user: number }
export type Team = { id: number; name: string; role: Role; members: Member[]; warehouses: { id: number; name: string; mode: Mode }[] }

export const useTeams = () => useApi<Team[]>('/teams/')
const act = (call: Promise<unknown>) => call.then(changed, (e) => { toast(e.message); changed() })

export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden>{name.slice(0, 2)}</span>

/** Leute mit ihren Rechten. Wer verwaltet, kann beides ändern. */
export function People({ members, me, path, edit }: { members: Member[]; me: User; path: string; edit: boolean }) {
  return (
    <ul className="plain">{members.map((m) => (
      <li key={m.id}><span className="person"><Avatar name={m.username} />{m.username}{m.user === me.id && <span className="muted">du</span>}</span>
        {edit ? <span className="actions"><select aria-label={`Rechte von ${m.username}`} value={m.role} onChange={(e) => act(api('PATCH', `${path}${m.id}/`, { role: e.target.value }))}>
          {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {m.user !== me.id && <button className="icon" aria-label={`${m.username} entfernen`} onClick={() => act(api('DELETE', `${path}${m.id}/`))}><Icon of={Trash2} /></button>}</span>
          : <span className="muted">{ROLE[m.role]}</span>}</li>
    ))}</ul>
  )
}

const MAY: Record<Role, string> = {
  admin: 'Alles, auch einladen, einstellen und löschen', member: 'Eintragen, buchen und ändern', viewer: 'Ansehen, aber nichts ändern',
}

export function InviteDialog({ to, path, onClose }: { to: string; path: string; onClose(): void }) {
  const [role, setRole] = useState<Role>('member')
  const [code, setCode] = useState('')
  const copy = async () => {
    const server = await getServer()
    const own = server === DEFAULT_SERVER ? '' : ` Server: ${server}.`
    await navigator.clipboard.writeText(`Einladung zu „${to}“ in Renoro Lager: App öffnen, bei Teams auf „Code eingeben“ tippen, Code ${code}.${own} Er gilt sieben Tage.`)
      .then(() => toast('Einladung kopiert'), () => toast('Kopieren geht hier nicht, schreib den Code ab'))
  }
  return (
    <Dialog title={`Zu ${to} einladen`} onClose={onClose}>
      {code ? <div className="setup">
        <p className="recovery">{code}</p>
        <p>Schick den Code einer Person. Sie braucht ein Konto und gibt ihn unter Teams bei „Code eingeben“ ein. Er gilt einmal und sieben Tage lang.</p>
        <div className="actions"><button className="primary" onClick={copy}><Icon of={Copy} />Einladung kopieren</button><button onClick={() => setCode('')}>Noch jemanden einladen</button></div>
      </div> : <Form action="Code erzeugen" onSubmit={async () => setCode((await api('POST', path, { role })).code)}>
        {() => <Field label="Rechte" hint={MAY[role]}><Tabs label="Rechte" value={role} onChange={setRole} options={Object.entries(ROLE) as [Role, string][]} /></Field>}
      </Form>}
    </Dialog>
  )
}

/** Ein Code führt in ein Team oder in ein einzelnes Lager. */
export function JoinForm({ onDone }: { onDone?(): void }) {
  const [code, setCode] = useState('')
  const [, go] = useLocation()
  return (
    <Form action="Beitreten" onSubmit={async () => {
      const w: { id: number | null; name: string; team?: number } = await api('POST', '/warehouses/join/', { code })
      toast(`Du bist jetzt in ${w.name}`); onDone?.()
      go(w.team ? `/teams/${w.team}` : '/')
      if (w.id) setPrefs({ warehouse: w.id })
      changed()
    }}>
      {(errors) => <Field label="Einladungscode" error={errors.code}><input className="mono" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
    </Form>
  )
}

function TeamForm({ team, onClose }: { team?: Team; onClose(): void }) {
  const [name, setName] = useState(team?.name ?? '')
  const [, go] = useLocation()
  return (
    <Dialog title={team ? 'Team umbenennen' : 'Team anlegen'} onClose={onClose}>
      <Form action={team ? 'Speichern' : 'Team anlegen'} onSubmit={async () => {
        const saved = await api<Team>(team ? 'PATCH' : 'POST', team ? `/teams/${team.id}/` : '/teams/', { name })
        changed(); onClose(); go(`/teams/${saved.id}`)
      }}>
        {(errors) => <Field label="Name" error={errors.name}><input value={name} maxLength={60} placeholder="IT, Werkstatt, Familie" onChange={(e) => setName(e.target.value)} /></Field>}
      </Form>
    </Dialog>
  )
}

const sign = (mode: Mode) => <Icon of={mode === 'home' ? House : Hall} />
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function Teams() {
  const { data: teams, error } = useTeams()
  const [dialog, setDialog] = useState<'new' | 'join' | null>(null)
  const buttons: ReactNode = <>
    <button onClick={() => setDialog('join')}>Code eingeben</button>
    <button className="primary" onClick={() => setDialog('new')}><Icon of={Plus} />Team anlegen</button>
  </>
  return (
    <>
      <Head title="Teams">{!!teams?.length && buttons}</Head>
      {error && <Note bad>{error}</Note>}
      {teams && (teams.length ? <ul className="teams">{teams.map((t) => (
        <li key={t.id}><Link href={`/teams/${t.id}`}>
          <Tape big>{t.name}</Tape>
          <span className="faces">{t.members.slice(0, 6).map((m) => <Avatar key={m.id} name={m.username} />)}<span className="muted">{count(t.members.length, 'Person', 'Personen')}</span></span>
          <span className="lines">{t.warehouses.length ? t.warehouses.map((w) => <span key={w.id}>{sign(w.mode)}{w.name}</span>) : <span className="muted">Noch kein Lager</span>}</span>
        </Link></li>
      ))}</ul> : <div className="empty">
        <h2>Ein Lager, mehrere Leute</h2>
        <p>Leg ein Team an, lade Kollegen oder Familie ein und gib dem Team eure Lager. Alle sehen denselben Stand, und bei jeder Buchung steht, wer sie gemacht hat.</p>
        <div className="actions">{buttons}</div>
      </div>)}
      {dialog === 'new' && <TeamForm onClose={() => setDialog(null)} />}
      {dialog === 'join' && <Dialog title="Code eingeben" onClose={() => setDialog(null)}><JoinForm onDone={() => setDialog(null)} /></Dialog>}
    </>
  )
}

function ShareDialog({ team, all, onClose }: { team: Team; all: Warehouse[]; onClose(): void }) {
  const free = all.filter((w) => w.role === 'admin' && w.team !== team.id)
  return (
    <Dialog title={`Lager für ${team.name}`} onClose={onClose}>
      <div className="setup">
        {free.length > 0 && <><p>Alle im Team kommen dann hinein, mit den Rechten, die sie im Team haben.</p>
          <ul className="plain">{free.map((w) => <li key={w.id}><span className="person">{sign(w.mode)}<span>{w.name}{w.team_name && <small className="muted">jetzt bei {w.team_name}</small>}</span></span>
            <button onClick={() => act(api('PATCH', `/warehouses/${w.id}/`, { team: team.id })).then(onClose)}>Teilen</button></li>)}</ul></>}
        <div className="actions"><Link className="button" href={`/lager-neu?team=${team.id}`}><Icon of={Plus} />Neues Lager für das Team</Link></div>
      </div>
    </Dialog>
  )
}

export function TeamPage({ id, me, all }: { id: string; me: User; all: Warehouse[] }) {
  const { data: teams, error } = useTeams()
  const { data: activity } = useApi<(Booking & { warehouse: number; warehouse_name: string })[]>(`/teams/${id}/activity/`)
  const [dialog, setDialog] = useState<'name' | 'invite' | 'share' | 'delete' | null>(null)
  const [, go] = useLocation()
  const team = teams?.find((t) => t.id === Number(id))
  if (!teams) return error ? <Note bad>{error}</Note> : null
  if (!team) return <Note bad>Dieses Team gibt es nicht.</Note>
  const manage = team.role === 'admin'
  const close = () => setDialog(null)
  const open = (warehouse: number, path = '/') => { go(path); setPrefs({ warehouse }) }
  const gone = (text: string) => { toast(text); go('/teams', { replace: true }); setTimeout(changed) }
  return (
    <>
      <Head back={['/teams', 'Teams']} title={team.name}>
        {manage && <><button onClick={() => setDialog('name')}><Icon of={Pencil} />Umbenennen</button>
          <button className="primary" onClick={() => setDialog('invite')}><Icon of={UserPlus} />Einladen</button></>}
      </Head>
      <div className="dash">
        <div>
          <section>
            <header><h2>Lager</h2>{team.role !== 'viewer' && <button onClick={() => setDialog('share')}><Icon of={Plus} />Lager hinzufügen</button>}</header>
            {team.warehouses.length ? <ul className="plain">{team.warehouses.map((w) => (
              <li key={w.id}><button className="link person" onClick={() => open(w.id)}>{sign(w.mode)}{w.name}</button>
                {all.find((a) => a.id === w.id)?.role === 'admin' && <button onClick={() => act(api('PATCH', `/warehouses/${w.id}/`, { team: null }))}>Nicht mehr teilen</button>}</li>
            ))}</ul> : <Note>Das Team hat noch kein Lager</Note>}
          </section>
          {!!activity?.length && <section><h2>Zuletzt im Team</h2><Bookings items={activity} open={open} /></section>}
        </div>
        <div>
          <section>
            <header><h2>{count(team.members.length, 'Person', 'Personen')}</h2></header>
            <People members={team.members} me={me} path={`/teams/${id}/members/`} edit={manage} />
          </section>
          <section><div className="actions">
            <button onClick={() => api('POST', `/teams/${id}/leave/`).then(() => gone(`Ausgetreten: ${team.name}`), (e) => toast(e.message))}><Icon of={LogOut} />Team verlassen</button>
            {manage && <button onClick={() => setDialog('delete')}><Icon of={Trash2} />Team löschen</button>}
          </div></section>
        </div>
      </div>
      {dialog === 'name' && <TeamForm team={team} onClose={close} />}
      {dialog === 'invite' && <InviteDialog to={team.name} path={`/teams/${id}/invite/`} onClose={close} />}
      {dialog === 'share' && <ShareDialog team={team} all={all} onClose={close} />}
      {dialog === 'delete' && <Dialog title={`${team.name} löschen`} onClose={close}>
        <p className="setup">Die Lager bleiben erhalten. Wer nur über das Team hineinkam, sieht sie danach nicht mehr.</p>
        <Form action="Team löschen" onSubmit={async () => { await api('DELETE', `/teams/${id}/`); gone(`Gelöscht: ${team.name}`) }}>{() => null}</Form>
      </Dialog>}
    </>
  )
}
