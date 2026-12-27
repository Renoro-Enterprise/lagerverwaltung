import { Box, Camera, DoorOpen, LucideIcon, MapPin, Pencil, Plus, Rows3, Trash2, Warehouse as Site } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { api, changed, Page, PLACE, Place, PlaceKind, query, Recipient, RECIPIENT, STATUS, TreePlace, useApi } from '../api'
import { useWarehouse } from '../prefs'
import { Drawing, Floor, natural, Rack, summary } from '../Rack'
import { Choice, Dialog, Field, Form, Head, Icon, Note, Photo, PlacePick, SearchBox, Tabs, Tape, toast } from '../ui'
import { DeviceTable } from './Devices'
import { BookingList } from './History'
import { Picture } from './Items'

const SIGN: Record<PlaceKind, LucideIcon> = { site: Site, room: DoorOpen, shelf: Rows3, compartment: Rows3, box: Box, none: MapPin }
/** Was man an einem Ort am ehesten als Nächstes anlegt. */
const INSIDE: Record<PlaceKind, PlaceKind> = { site: 'room', room: 'shelf', shelf: 'compartment', compartment: 'box', box: 'box', none: 'room' }

function PlaceForm({ place, parent, onClose }: { place?: Place; parent?: Place; onClose(): void }) {
  const { mode } = useWarehouse()
  const [name, setName] = useState(place?.name ?? '')
  const [kind, setKind] = useState<PlaceKind>(place?.kind ?? (parent ? (mode === 'home' ? 'shelf' : INSIDE[parent.kind]) : 'room'))
  const above = parent ?? (place?.parent ? { id: place.parent, label: place.label.split(' / ').slice(0, -1).join(' / ') } : null)
  const [inside, setInside] = useState<Choice | null>(above ? { id: above.id, label: above.label } : null)
  const [count, setCount] = useState('1')
  const many = !place && Number(count) > 1
  const [, go] = useLocation()
  return (
    <Dialog title={place ? 'Ort bearbeiten' : parent ? `Neu in ${parent.name}` : 'Ort anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const body = { kind, parent: inside?.id ?? null }
        if (many) {
          for (let i = 1; i <= Math.min(Number(count), 50); i++) await api('POST', '~/locations/', { ...body, name: `${name.trim()} ${i}`.trim() })
          toast(`${Math.min(Number(count), 50)} Orte angelegt`)
        } else {
          const saved = await api(place ? 'PATCH' : 'POST', place ? `~/locations/${place.id}/` : '~/locations/', { ...body, name })
          toast(`Gespeichert: ${saved.label}`)
        }
        changed(); onClose()
      }} extra={place && <button type="button" onClick={async () => {
        await api('DELETE', `~/locations/${place.id}/`).then(() => { toast(`Gelöscht: ${place.name}`); changed(); go(place.parent ? `/orte/${place.parent}` : '/orte', { replace: true }) }, (e) => toast(e.message))
      }}><Icon of={Trash2} />Löschen</button>}>
        {(errors) => (
          <>
            <Field label="Art" error={errors.kind}><Tabs label="Art" value={kind} onChange={setKind} options={Object.entries(PLACE) as [PlaceKind, string][]} /></Field>
            <Field label={many ? 'Name davor, wird durchnummeriert' : 'Name'} error={errors.name}><input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></Field>
            {!place && <Field label="Wie viele davon" hint="Zum Beispiel 5 Fächer auf einmal"><input type="number" inputMode="numeric" min="1" max="50" value={count} onChange={(e) => setCount(e.target.value)} /></Field>}
            <PlacePick label="Liegt in" value={inside} onChange={setInside} error={errors.parent} />
            {inside && <button type="button" className="link" onClick={() => setInside(null)}>Liegt in keinem anderen Ort</button>}
          </>
        )}
      </Form>
    </Dialog>
  )
}

/** „Fach 2“ statt nur „2“. */
const spoken = (p: Place) => (p.name.length < 4 && p.kind !== 'none' ? `${PLACE[p.kind]} ${p.name}` : p.name)

export const useTree = () => useApi<TreePlace[]>('~/places/')

/** Alles darunter, der Ort selbst eingeschlossen. */
function below(place: TreePlace, tree: TreePlace[]): TreePlace[] {
  return [place, ...tree.filter((p) => p.parent === place.id).flatMap((p) => below(p, tree))]
}

function total(places: TreePlace[]): TreePlace {
  return { ...places[0], devices: places.flatMap((p) => p.devices), materials: places.flatMap((p) => p.materials) }
}

/** Unterorte: Regale als Zeichnung, alles andere als Karte mit einem Blick hinein. */
export function Inside({ parent, tree }: { parent: number | null; tree: TreePlace[] }) {
  const places = tree.filter((p) => p.parent === parent).sort((a, b) => natural(a.name, b.name))
  const racks = places.filter((p) => p.kind === 'shelf')
  const others = places.filter((p) => p.kind !== 'shelf' && !(p.kind === 'none' && !p.devices.length && !p.materials.length))
  return (
    <>
      {others.length > 0 && <ul className="rooms">
        {others.map((p) => {
          const all = total(below(p, tree))
          const photos = [...all.materials, ...all.devices].flatMap((t) => (t.photo ? [t.photo] : [])).slice(0, 4)
          return (
            <li key={p.id}><Link href={`/orte/${p.id}`}>
              <span className={`mosaic n${photos.length}`}>{photos.length ? photos.map((id, i) => <Photo key={i} id={id} />) : all.devices.length || all.materials.length ? <Floor place={all} /> : <Icon of={SIGN[p.kind]} />}</span>
              <span className="what"><Tape>{p.name}</Tape><span className="muted">{summary(all)}</span></span>
            </Link></li>
          )
        })}
      </ul>}
      {racks.length > 0 && <div className="racks">
        {racks.map((p) => {
          const boards = tree.filter((c) => c.parent === p.id).map((c) => total(below(c, tree)))
          const loose = p.devices.length || p.materials.length || !boards.length
          return <Rack key={p.id} title={spoken(p)} href={`/orte/${p.id}`} boards={loose ? [...boards, { ...p, name: boards.length ? 'ohne Fach' : p.name }] : boards} />
        })}
      </div>}
    </>
  )
}

export function Places() {
  const { canEdit } = useWarehouse()
  const [search, setSearch] = useSearchParams()
  const [q, setQ] = useState('')
  const { data: tree, error } = useTree()
  const found = tree?.filter((p) => q.trim().toLowerCase().split(/\s+/).every((word) => p.label.toLowerCase().includes(word)))
  return (
    <>
      <Head title="Orte">{canEdit && <button className="primary" onClick={() => setSearch({ neu: '1' }, { replace: true })}><Icon of={Plus} />Ort anlegen</button>}</Head>
      {error && <Note bad>{error}</Note>}
      {!!tree?.length && <div className="tools"><SearchBox value={q} onChange={setQ} label="Ort suchen" /></div>}
      {tree && (q.trim() ? (
        found!.length ? <ul className="plain narrow">{found!.map((p) => <li key={p.id}><Link href={`/orte/${p.id}`}>{p.label}</Link><span className="muted">{summary(p)}</span></li>)}</ul> : <Note>Nichts gefunden</Note>
      ) : tree.length ? <Inside parent={null} tree={tree} /> : (
        <div className="empty"><h2>Noch keine Orte</h2><p>Fang mit einem Raum an. Darin legst du Regale an und in den Regalen die Fächer.</p>
          {canEdit && <button className="primary" onClick={() => setSearch({ neu: '1' }, { replace: true })}><Icon of={Plus} />Ort anlegen</button>}</div>
      ))}
      {search.has('neu') && <PlaceForm onClose={() => setSearch({}, { replace: true })} />}
    </>
  )
}

export function PlacePage({ id }: { id: string }) {
  const { canEdit } = useWarehouse()
  const { data: tree, error } = useTree()
  const [dialog, setDialog] = useState<'edit' | 'add' | null>(null)
  if (!tree) return error ? <Note bad>{error}</Note> : null
  const place = tree.find((p) => p.id === Number(id))
  if (!place) return <Note bad>Diesen Ort gibt es nicht.</Note>
  const chain: TreePlace[] = []
  for (let p = tree.find((t) => t.id === place.parent); p; p = tree.find((t) => t.id === p!.parent)) chain.unshift(p)
  const empty = !place.devices.length && !place.materials.length
  return (
    <>
      <nav className="chain" aria-label="Weg"><Link href="/orte">Orte</Link>{chain.map((p) => <Link key={p.id} href={`/orte/${p.id}`}>{p.name}</Link>)}</nav>
      <Head title={spoken(place)}>
        {canEdit && place.kind !== 'none' && <>
          <button onClick={() => setDialog('edit')}><Icon of={Pencil} />Bearbeiten</button>
          <button onClick={() => setDialog('add')}><Icon of={Plus} />Ort darin</button>
        </>}
        {canEdit && <Link href={`/aufnehmen?ort=${place.id}`} className="button primary"><Icon of={Camera} />Hier einräumen</Link>}
      </Head>
      <Inside parent={place.id} tree={tree} />
      {!empty && <section>
        {tree.some((p) => p.parent === place.id) && <h2>Direkt hier</h2>}
        <ul className="cards">
          {place.devices.map((d) => <li key={`d${d.id}`}><Link href={`/geraete/${d.id}`}>{d.photo ? <Picture id={d.photo} /> : <Drawing {...d} />}
            <span className="what"><Tape>{d.number}</Tape><b>{d.name}</b>{d.status !== 'in_stock' && <span className="out">{STATUS[d.status]}</span>}</span></Link></li>)}
          {place.materials.map((m) => <li key={`m${m.id}`}><Link href={`/artikel/${m.id}`}>{m.photo ? <Picture id={m.photo} /> : <Drawing {...m} />}
            <span className="what"><b>{m.name}</b><span className="muted">{m.quantity} Stück</span></span></Link></li>)}
        </ul>
      </section>}
      {empty && !tree.some((p) => p.parent === place.id) && <Note>Hier liegt noch nichts</Note>}
      {dialog === 'edit' && <PlaceForm place={place} onClose={() => setDialog(null)} />}
      {dialog === 'add' && <PlaceForm parent={place} onClose={() => setDialog(null)} />}
    </>
  )
}

function RecipientForm({ recipient, onClose }: { recipient?: Recipient; onClose(): void }) {
  const [name, setName] = useState(recipient?.name ?? '')
  const [kind, setKind] = useState<Recipient['kind']>(recipient?.kind ?? 'employee')
  return (
    <Dialog title={recipient ? 'Empfänger bearbeiten' : 'Empfänger anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        await api(recipient ? 'PATCH' : 'POST', recipient ? `~/recipients/${recipient.id}/` : '~/recipients/', { name, kind })
        toast(`Gespeichert: ${name}`); changed(); onClose()
      }}>
        {(errors) => (
          <>
            <Field label="Typ" error={errors.kind}><Tabs label="Typ" value={kind} onChange={setKind} options={Object.entries(RECIPIENT) as [Recipient['kind'], string][]} /></Field>
            <Field label="Name" error={errors.name}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function Recipients() {
  const { canEdit } = useWarehouse()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Recipient>>(`~/recipients/${query({ q, size: 500 })}`)
  return (
    <>
      <Head title="Empfänger">{canEdit && <button className="primary" onClick={() => setAdding(true)}><Icon of={Plus} />Empfänger anlegen</button>}</Head>
      <div className="tools"><SearchBox value={q} onChange={setQ} label="Name" /></div>
      {error && <Note bad>{error}</Note>}
      {data && (data.count ? (
        <table className="list">
          <thead><tr><th>Name</th><th>Typ</th><th className="num">Geräte</th></tr></thead>
          <tbody>{data.results.map((r) => (
            <tr key={r.id} onClick={(e) => !(e.target as Element).closest('a') && go(`/empfaenger/${r.id}`)}>
              <td className="main"><Link href={`/empfaenger/${r.id}`}>{r.name}</Link></td>
              <td className="muted">{r.kind === 'person' ? 'Person' : RECIPIENT[r.kind]}</td><td className="num">{r.devices || ''}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Note>Keine Empfänger gefunden</Note>)}
      {adding && <RecipientForm onClose={() => setAdding(false)} />}
    </>
  )
}

export function RecipientPage({ id }: { id: string }) {
  const { canEdit, use_history } = useWarehouse()
  const { data: recipient, error } = useApi<Recipient>(`~/recipients/${id}/`)
  const [editing, setEditing] = useState(false)
  if (!recipient) return error ? <Note bad>{error}</Note> : null
  return (
    <>
      <Head back={['/empfaenger', 'Empfänger']} title={recipient.name}>{canEdit && <button onClick={() => setEditing(true)}><Icon of={Pencil} />Bearbeiten</button>}</Head>
      <section><h2>Geräte</h2><DeviceTable params={{ recipient: recipient.id }} /></section>
      {!!recipient.materials?.length && <section><h2>Material</h2><ul className="plain narrow">{recipient.materials.map((m) => (
        <li key={m.id}><Link href={`/artikel/${m.id}`}>{m.name}</Link><span className="num">{m.quantity}</span></li>))}</ul></section>}
      {use_history && <section><h2>Buchungen</h2><BookingList params={{ recipient: recipient.id }} /></section>}
      {editing && <RecipientForm recipient={recipient} onClose={() => setEditing(false)} />}
    </>
  )
}
