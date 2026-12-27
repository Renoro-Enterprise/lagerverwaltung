import { Pencil, Plus } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { api, changed, Page, Place, query, Recipient, RECIPIENT, useApi } from '../api'
import { RackPlace } from '../Rack'
import { Dialog, Field, Form, Head, Icon, Note, SearchBox, Tabs, toast } from '../ui'
import { DeviceTable } from './Devices'
import { BookingList } from './History'

function PlaceForm({ place, onClose }: { place?: Place; onClose(): void }) {
  const [data, setData] = useState({ room: place?.room ?? '', shelf: place?.shelf ?? '', compartment: place?.compartment ?? '' })
  return (
    <Dialog title={place ? 'Lagerplatz bearbeiten' : 'Lagerplatz anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const saved = await api(place ? 'PATCH' : 'POST', place ? `/locations/${place.id}/` : '/locations/', data)
        toast(`Gespeichert: ${saved.label}`); changed(); onClose()
      }}>
        {(errors) => (['room', 'shelf', 'compartment'] as const).map((key) => (
          <Field key={key} label={{ room: 'Raum', shelf: 'Regal', compartment: 'Fach' }[key]} error={errors[key]}>
            <input value={data[key]} onChange={(e) => setData({ ...data, [key]: e.target.value })} />
          </Field>
        ))}
      </Form>
    </Dialog>
  )
}

export function Places() {
  const [search, setSearch] = useSearchParams()
  const [q, setQ] = useState('')
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Place>>(`/locations/${query({ q: useDeferredValue(q), size: 500 })}`)
  return (
    <>
      <Head title="Lagerplätze"><button className="primary" onClick={() => setSearch({ neu: '1' }, { replace: true })}><Icon of={Plus} />Lagerplatz anlegen</button></Head>
      <div className="tools"><SearchBox value={q} onChange={setQ} label="Raum, Regal oder Fach" /></div>
      {error && <Note bad>{error}</Note>}
      {data && (data.count ? (
        <table className="list">
          <thead><tr><th>Raum</th><th>Regal</th><th>Fach</th></tr></thead>
          <tbody>{data.results.map((p) => (
            <tr key={p.id} onClick={(e) => !(e.target as Element).closest('a') && go(`/lagerplaetze/${p.id}`)}>
              <td className="main"><Link href={`/lagerplaetze/${p.id}`}>{p.room}</Link></td><td>{p.shelf}</td><td>{p.compartment}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Note>Keine Lagerplätze gefunden</Note>)}
      {search.has('neu') && <PlaceForm onClose={() => setSearch({}, { replace: true })} />}
    </>
  )
}

export function PlacePage({ id }: { id: string }) {
  const { data: place, error } = useApi<Place>(`/locations/${id}/`)
  const { data: overview } = useApi<{ places: RackPlace[] }>('/overview/')
  const [editing, setEditing] = useState(false)
  if (!place) return error ? <Note bad>{error}</Note> : null
  const materials = overview?.places.find((p) => p.id === place.id)?.materials ?? []
  return (
    <>
      <Head back={['/lagerplaetze', 'Lagerplätze']} title={place.label}><button onClick={() => setEditing(true)}><Icon of={Pencil} />Bearbeiten</button></Head>
      <section><h2>Geräte</h2><DeviceTable params={{ location: place.id }} /></section>
      <section>
        <h2>Material</h2>
        {materials.length ? <ul className="plain narrow">{materials.map((m) => (
          <li key={m.id}><Link href={`/artikel/${m.id}`}>{m.name}</Link><span className="num">{m.quantity}</span></li>
        ))}</ul> : <Note>Kein Material in diesem Fach</Note>}
      </section>
      {editing && <PlaceForm place={place} onClose={() => setEditing(false)} />}
    </>
  )
}

function RecipientForm({ recipient, onClose }: { recipient?: Recipient; onClose(): void }) {
  const [name, setName] = useState(recipient?.name ?? '')
  const [kind, setKind] = useState<Recipient['kind']>(recipient?.kind ?? 'employee')
  return (
    <Dialog title={recipient ? 'Empfänger bearbeiten' : 'Empfänger anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        await api(recipient ? 'PATCH' : 'POST', recipient ? `/recipients/${recipient.id}/` : '/recipients/', { name, kind })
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
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Recipient>>(`/recipients/${query({ q: useDeferredValue(q), size: 500 })}`)
  return (
    <>
      <Head title="Empfänger"><button className="primary" onClick={() => setAdding(true)}><Icon of={Plus} />Empfänger anlegen</button></Head>
      <div className="tools"><SearchBox value={q} onChange={setQ} label="Name" /></div>
      {error && <Note bad>{error}</Note>}
      {data && (data.count ? (
        <table className="list">
          <thead><tr><th>Name</th><th>Typ</th><th className="num">Geräte</th></tr></thead>
          <tbody>{data.results.map((r) => (
            <tr key={r.id} onClick={(e) => !(e.target as Element).closest('a') && go(`/empfaenger/${r.id}`)}>
              <td className="main"><Link href={`/empfaenger/${r.id}`}>{r.name}</Link></td>
              <td className="muted">{RECIPIENT[r.kind]}</td><td className="num">{r.devices || ''}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Note>Keine Empfänger gefunden</Note>)}
      {adding && <RecipientForm onClose={() => setAdding(false)} />}
    </>
  )
}

export function RecipientPage({ id }: { id: string }) {
  const { data: recipient, error } = useApi<Recipient>(`/recipients/${id}/`)
  const [editing, setEditing] = useState(false)
  if (!recipient) return error ? <Note bad>{error}</Note> : null
  return (
    <>
      <Head back={['/empfaenger', 'Empfänger']} title={recipient.name}><button onClick={() => setEditing(true)}><Icon of={Pencil} />Bearbeiten</button></Head>
      <section><h2>Hat gerade</h2><DeviceTable params={{ recipient: recipient.id }} /></section>
      <section><h2>Buchungen</h2><BookingList params={{ recipient: recipient.id }} /></section>
      {editing && <RecipientForm recipient={recipient} onClose={() => setEditing(false)} />}
    </>
  )
}
