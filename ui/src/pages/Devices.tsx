import { ArrowRightLeft, Pencil, Plus, Printer, SlidersHorizontal, Undo2, UserRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { api, changed, day, Device, Kind, Page, query, Status, STATUS, useApi } from '../api'
import { DeviceBooking } from '../booking'
import { Gallery } from '../Gallery'
import { isAndroid } from '../platform'
import { useWarehouse } from '../prefs'
import { Choice, Dialog, ExtraFields, Field, Form, Head, Icon, Note, Pick, PlacePick, SearchBox, SpecList, State, Tabs, Tape, toast } from '../ui'
import { BookingList } from './History'

export function DeviceForm({ device, onClose }: { device?: Device; onClose(): void }) {
  const [, go] = useLocation()
  const warehouse = useWarehouse()
  const [extra, setExtra] = useState(device?.extra ?? {})
  const [article, setArticle] = useState<Choice | null>(device ? { id: device.article, label: device.article_name } : null)
  const [place, setPlace] = useState<Choice | null>(null)
  const [data, setData] = useState({
    inventory_number: device?.inventory_number ?? '', serial_number: device?.serial_number ?? '',
    purchased_on: device?.purchased_on ?? '', warranty_until: device?.warranty_until ?? '', note: device?.note ?? '',
  })
  // Bei neuen Geräten schlägt der Server die nächste freie Nummer vor.
  useEffect(() => {
    if (!device) api('GET', '~/devices/next_number/').then(({ number }) => setData((old) => (old.inventory_number ? old : { ...old, inventory_number: number })), () => {})
  }, [])
  const set = (key: keyof typeof data) => (e: { target: { value: string } }) => setData({ ...data, [key]: e.target.value })
  return (
    <Dialog title={device ? 'Gerät bearbeiten' : 'Gerät anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const body = {
          ...data, extra, purchased_on: data.purchased_on || null, warranty_until: data.warranty_until || null,
          article: article?.id, ...(!device && { location: place?.id }),
        }
        const saved = await api(device ? 'PATCH' : 'POST', device ? `~/devices/${device.id}/` : '~/devices/', body)
        toast(`Gespeichert: ${saved.inventory_number}`); changed(); onClose()
        if (!device) go(`/geraete/${saved.id}`)
      }}>
        {(errors) => (
          <>
            <Pick label="Artikel" path="~/articles/" params={{ kind: 'device' }} text={(a) => a.name} create={(name) => api('POST', '~/articles/', { name, kind: 'device' })}
              value={article} onChange={setArticle} error={errors.article} />
            <Field label="Inventarnummer" error={errors.inventory_number}><input className="mono" value={data.inventory_number} onChange={set('inventory_number')} /></Field>
            <Field label="Seriennummer" error={errors.serial_number}><input className="mono" value={data.serial_number} onChange={set('serial_number')} /></Field>
            {!device && <PlacePick label="Ort" value={place} onChange={setPlace} error={errors.location} />}
            <div className="pair">
              <Field label="Kaufdatum" error={errors.purchased_on}><input type="date" value={data.purchased_on} onChange={set('purchased_on')} /></Field>
              <Field label="Garantie bis" error={errors.warranty_until}><input type="date" value={data.warranty_until} onChange={set('warranty_until')} /></Field>
            </div>
            <ExtraFields fields={warehouse.custom_fields} value={extra} onChange={setExtra} />
            <Field label="Notiz" error={errors.note}><textarea rows={2} maxLength={2000} value={data.note} onChange={set('note')} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function DeviceTable({ params, pick }: { params: Record<string, string | number>; pick?: { ids: number[]; set(ids: number[]): void } }) {
  const [size, setSize] = useState(50)
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Device>>(`~/devices/${query({ ...params, size })}`)
  if (!data) return error ? <Note bad>{error}</Note> : null
  if (!data.count) return <Note>Keine Geräte gefunden</Note>
  return (
    <>
      <table className="list">
        <thead><tr>{pick && <th className="check" />}<th>Inventarnr.</th><th>Artikel</th><th>Seriennummer</th><th>Status</th><th>Wo</th><th>Garantie bis</th></tr></thead>
        <tbody>
          {data.results.map((d) => (
            <tr key={d.id} onClick={(e) => !(e.target as Element).closest('a,input') && go(`/geraete/${d.id}`)}>
              {pick && <td className="check"><input type="checkbox" aria-label={`${d.inventory_number} auswählen`} checked={pick.ids.includes(d.id)}
                onChange={(e) => pick.set(e.target.checked ? [...pick.ids, d.id] : pick.ids.filter((i) => i !== d.id))} /></td>}
              <td><Link href={`/geraete/${d.id}`}><Tape>{d.inventory_number}</Tape></Link></td>
              <td className="main">{d.article_name}</td>
              <td className="mono wide">{d.serial_number}</td>
              <td><State of={d.status} /></td>
              <td className="muted">{d.recipient_name || d.location_label}</td>
              <td className="wide">{day(d.warranty_until)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted count">{data.results.length} von {data.count}</p>
      {data.next && size < 500 && <button onClick={() => setSize(Math.min(size * 3, 500))}>Mehr laden</button>}
    </>
  )
}

export function Devices() {
  const { canEdit, use_labels } = useWarehouse()
  const [search, setSearch] = useSearchParams()
  const status = (search.get('status') ?? '') as Status | ''
  const [q, setQ] = useState(search.get('q') ?? '')
  const [ids, setIds] = useState<number[]>([])
  const adding = search.has('neu')
  const change = (key: string, value: string) => setSearch((old) => {
    const next = new URLSearchParams(old)
    if (value) next.set(key, value); else next.delete(key)
    return next
  }, { replace: true })
  useEffect(() => {
    const timer = setTimeout(() => { if (q !== (search.get('q') ?? '')) change('q', q) }, 200)
    return () => clearTimeout(timer)
  }, [q])
  useEffect(() => { setQ(search.get('q') ?? '') }, [search.get('q')])
  return (
    <>
      <Head title="Geräte">
        {ids.length > 0 && <Link className="button" href={`/etiketten?ids=${ids.join(',')}`}><Icon of={Printer} />{ids.length} {ids.length === 1 ? 'Etikett' : 'Etiketten'}</Link>}
        {canEdit && <button className="primary" onClick={() => change('neu', '1')}><Icon of={Plus} />Gerät anlegen</button>}
      </Head>
      <div className="tools">
        <SearchBox value={q} onChange={setQ} label="Nummer, Artikel, Ort oder Person" />
        <Tabs label="Status" value={status} onChange={(v) => change('status', v)} options={[['', 'Alle'], ...(Object.entries(STATUS) as [Status, string][])]} />
      </div>
      <DeviceTable params={{ q: search.get('q') ?? '', status }} pick={isAndroid || !use_labels ? undefined : { ids, set: setIds }} />
      {adding && <DeviceForm onClose={() => change('neu', '')} />}
    </>
  )
}

export function DevicePage({ id }: { id: string }) {
  const { data: device, error } = useApi<Device>(`~/devices/${id}/`)
  const warehouse = useWarehouse()
  const { canEdit } = warehouse
  const [dialog, setDialog] = useState<Kind | 'edit' | null>(null)
  if (!device) return error ? <Note bad>{error}</Note> : null
  const { status } = device
  return (
    <>
      <Head back={['/geraete', 'Geräte']} title={device.article_name}>
        {!isAndroid && warehouse.use_labels && <Link className="button" href={`/etiketten?ids=${device.id}`}><Icon of={Printer} />Etikett</Link>}
        {canEdit && <button onClick={() => setDialog('edit')}><Icon of={Pencil} />Bearbeiten</button>}
      </Head>
      <Gallery owner={`devices/${device.id}`} />
      <div className="passport">
        <Tape big>{device.inventory_number}</Tape>
        <div>
          <State of={status} />
          <p className="where">{device.recipient_name ? `bei ${device.recipient_name}` : device.location_label || 'nicht mehr im Bestand'}</p>
        </div>
        {canEdit && <div className="actions">
          {status === 'in_stock' && warehouse.use_recipients && <button className="primary" onClick={() => setDialog('issue')}><Icon of={UserRound} />Ausgeben</button>}
          {status === 'issued' && <button className="primary" onClick={() => setDialog('return')}><Icon of={Undo2} />Zurücknehmen</button>}
          {device.location && <button onClick={() => setDialog('move')}><Icon of={ArrowRightLeft} />Umlagern</button>}
          {status !== 'issued' && <button onClick={() => setDialog('correction')}><Icon of={SlidersHorizontal} />Status ändern</button>}
        </div>}
      </div>
      <SpecList specs={device.specs} />
      <div className="split">
        {warehouse.use_history && <section><h2>Verlauf</h2><BookingList params={{ device: device.id }} /></section>}
        <section>
          <h2>Angaben</h2>
          <dl>
            <dt>Seriennummer</dt><dd className="mono">{device.serial_number || '–'}</dd>
            <dt>Kategorie</dt><dd>{device.category || '–'}</dd>
            <dt>Gekauft am</dt><dd>{day(device.purchased_on) || '–'}</dd>
            <dt>Garantie bis</dt><dd>{day(device.warranty_until) || '–'}</dd>
            {warehouse.custom_fields.map((f) => [<dt key={f.key}>{f.label}</dt>, <dd key={`${f.key}-`}>{(f.type === 'date' ? day(device.extra[f.key] ?? null) : device.extra[f.key]) || '–'}</dd>])}
            {device.note && <><dt>Notiz</dt><dd className="prose">{device.note}</dd></>}
          </dl>
        </section>
      </div>
      {dialog === 'edit' && <DeviceForm device={device} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'edit' && <DeviceBooking device={device} kind={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
