import { Camera, LayoutGrid, Minus, Package, Pencil, Plus, Rows3, Trash2 } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { api, Article, changed, Page, query, useApi } from '../api'
import { LendDialog } from '../booking'
import { Gallery } from '../Gallery'
import { setPrefs, usePrefs, useWarehouse } from '../prefs'
import { Choice, Dialog, ExtraFields, Field, filled, Form, Head, Icon, Note, Photo, PlacePick, SearchBox, SpecFields, SpecList, Tape, toast } from '../ui'
import { BookingList } from './History'

/** Zuhause: ein Eintrag ist ein Ding mit Foto, Anzahl und vielleicht einem Ort. */
export function ItemForm({ item, onClose }: { item?: Article; onClose(): void }) {
  const warehouse = useWarehouse()
  const [, go] = useLocation()
  const at = item?.places[0]
  const [place, setPlace] = useState<Choice | null>(at ? { id: at.location, label: at.label } : null)
  const [data, setData] = useState({ name: item?.name ?? '', category: item?.category ?? '', note: item?.note ?? '', quantity: String(item?.stock ?? 1) })
  const [extra, setExtra] = useState(item?.extra ?? {})
  const [specs, setSpecs] = useState(item?.specs ?? [])
  const { data: categories } = useApi<string[]>('~/articles/categories/')
  const set = (key: keyof typeof data) => (e: { target: { value: string } }) => setData({ ...data, [key]: e.target.value })
  return (
    <Dialog title={item ? 'Bearbeiten' : 'Neuer Eintrag'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const saved = await api(item ? 'PATCH' : 'POST', item ? `~/articles/${item.id}/` : '~/articles/', {
          ...data, extra, specs: filled(specs), quantity: Number(data.quantity) || 0, ...(place && { location: place.id }),
        })
        toast(`Gespeichert: ${saved.name}`); changed(); onClose()
        if (!item) go(`/artikel/${saved.id}`)
      }} extra={item && <button type="button" onClick={async () => {
        await api('DELETE', `~/articles/${item.id}/`); toast(`Gelöscht: ${item.name}`); changed(); go('/', { replace: true })
      }}><Icon of={Trash2} />Eintrag löschen</button>}>
        {(errors) => (
          <>
            <Field label="Was ist es?" error={errors.name}><input value={data.name} maxLength={120} onChange={set('name')} /></Field>
            <Field label="Anzahl" error={errors.quantity}><input type="number" inputMode="numeric" min="0" value={data.quantity} onChange={set('quantity')} /></Field>
            {warehouse.use_places && <PlacePick label="Wo liegt es?" value={place} onChange={setPlace} error={errors.location} />}
            <Field label="Kategorie" error={errors.category}><input list="categories" value={data.category} maxLength={60} onChange={set('category')} /></Field>
            <datalist id="categories">{categories?.map((c) => <option key={c} value={c} />)}</datalist>
            <SpecFields value={specs} onChange={setSpecs} />
            <ExtraFields fields={warehouse.custom_fields} value={extra} onChange={setExtra} />
            <Field label="Notiz" error={errors.note}><textarea rows={3} maxLength={2000} value={data.note} onChange={set('note')} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function Picture({ id }: { id: number | null }) {
  return id ? <Photo id={id} /> : <span className="photo none"><Package size={32} strokeWidth={1.25} aria-hidden /></span>
}

export function ItemCards({ items, places }: { items: Article[]; places: boolean }) {
  const { view } = usePrefs()
  const lent = (a: Article) => a.lent.map((l) => l.name).join(', ')
  return (
    <ul className={view === 'cards' ? 'cards' : 'rows'}>
      {items.map((a) => (
        <li key={a.id}><Link href={`/artikel/${a.id}`}>
          <Picture id={a.photo} />
          <span className="what"><b>{a.name}</b>
            <span className="muted">{a.stock} Stück{places && a.places[0] && ` · ${a.places.map((p) => p.label).join(', ')}`}</span>
            {a.lent.length > 0 && <span className="out">verliehen an {lent(a)}</span>}
          </span>
        </Link></li>
      ))}
    </ul>
  )
}

export function Items({ lent }: { lent?: boolean }) {
  const warehouse = useWarehouse()
  const { view } = usePrefs()
  const [search, setSearch] = useSearchParams()
  const [q, setQ] = useState(search.get('q') ?? '')
  const [category, setCategory] = useState('')
  const [size, setSize] = useState(100)
  const { data: categories } = useApi<string[]>('~/articles/categories/')
  const { data, error } = useApi<Page<Article>>(`~/articles/${query({ q: useDeferredValue(q), category, size, lent: lent ? 1 : '' })}`)
  const adding = search.has('neu')
  const nothing = data && !data.count && !q && !category
  return (
    <>
      <Head title={lent ? 'Verliehen' : 'Alles'}>
        {warehouse.canEdit && !lent && <>
          <button onClick={() => setSearch({ neu: '1' }, { replace: true })}><Icon of={Plus} />Eintippen</button>
          <Link href="/aufnehmen" className="button primary"><Icon of={Camera} />Fotografieren</Link>
        </>}
      </Head>
      {!nothing && <div className="tools">
        <SearchBox value={q} onChange={setQ} label="Name, Kategorie oder Notiz" />
        <div className="tabs" role="group" aria-label="Ansicht">
          <button aria-label="Bilder" aria-pressed={view === 'cards'} onClick={() => setPrefs({ view: 'cards' })}><Icon of={LayoutGrid} /></button>
          <button aria-label="Liste" aria-pressed={view === 'list'} onClick={() => setPrefs({ view: 'list' })}><Icon of={Rows3} /></button>
        </div>
      </div>}
      {!lent && !nothing && !!categories?.length && <div className="chips" role="group" aria-label="Kategorie">
        {['', ...categories].map((c) => <button key={c} aria-pressed={c === category} onClick={() => setCategory(c)}>{c || 'Alles'}</button>)}
      </div>}
      {error && <Note bad>{error}</Note>}
      {data && data.count > 0 && <ItemCards items={data.results} places={warehouse.use_places} />}
      {data?.next && size < 500 && <button onClick={() => setSize(500)}>Mehr laden</button>}
      {data && !data.count && (nothing && !lent ? (
        <div className="empty">
          <h2>Noch ist hier nichts eingetragen</h2>
          <p>Geh mit dem Handy durch den Raum und fotografiere ein Ding nach dem anderen. Steht eine Modellnummer drauf, füllt sich der Rest von selbst.</p>
          {warehouse.canEdit && <Link href="/aufnehmen" className="button primary"><Icon of={Camera} />Fotografieren</Link>}
        </div>
      ) : <Note>{nothing ? 'Gerade ist nichts verliehen' : 'Nichts gefunden'}</Note>)}
      {adding && <ItemForm onClose={() => setSearch({}, { replace: true })} />}
    </>
  )
}

export function ItemPage({ item }: { item: Article }) {
  const warehouse = useWarehouse()
  const [dialog, setDialog] = useState<'edit' | 'lend' | Article['lent'][number] | null>(null)
  const [busy, setBusy] = useState(false)
  const count = async (quantity: number) => {
    setBusy(true)
    await api('PATCH', `~/articles/${item.id}/`, { quantity }).then(changed, (e) => toast(e.message))
    setBusy(false)
  }
  const facts = [['Kategorie', item.category], ...warehouse.custom_fields.map((f) => [f.label, item.extra[f.key]])].filter(([, value]) => value)
  return (
    <>
      <Head back={['/', 'Alles']} title={item.name}>
        {warehouse.canEdit && <button onClick={() => setDialog('edit')}><Icon of={Pencil} />Bearbeiten</button>}
        {warehouse.canEdit && warehouse.use_recipients && item.stock > 0 && <button className="primary" onClick={() => setDialog('lend')}>Verleihen</button>}
      </Head>
      <Gallery owner={`articles/${item.id}`} />
      <div className="passport">
        <div className="stepper">
          {warehouse.canEdit && <button className="icon" aria-label="Eins weniger" disabled={busy || !item.stock} onClick={() => count(item.stock - 1)}><Icon of={Minus} /></button>}
          <p className="figure"><b>{item.stock}</b> da</p>
          {warehouse.canEdit && <button className="icon" aria-label="Eins mehr" disabled={busy} onClick={() => count(item.stock + 1)}><Icon of={Plus} /></button>}
        </div>
        {warehouse.use_places && item.places.map((p) => <Link key={p.location} href={`/orte/${p.location}`}><Tape big>{p.label}</Tape></Link>)}
      </div>
      {item.lent.length > 0 && <section>
        <h2>Verliehen</h2>
        <ul className="plain narrow">{item.lent.map((l) => (
          <li key={l.recipient}><span>{l.quantity > 1 && `${l.quantity} × `}{l.name}</span>{warehouse.canEdit && <button onClick={() => setDialog(l)}>Ist wieder da</button>}</li>
        ))}</ul>
      </section>}
      <SpecList specs={item.specs} />
      {item.note && <section><h2>Notiz</h2><p className="prose">{item.note}</p></section>}
      {facts.length > 0 && <section className="narrow"><dl>{facts.map(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-`}>{value}</dd>])}</dl></section>}
      {warehouse.use_history && <section><h2>Verlauf</h2><BookingList params={{ article: item.id }} /></section>}
      {dialog === 'edit' && <ItemForm item={item} onClose={() => setDialog(null)} />}
      {dialog === 'lend' && <LendDialog article={item} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <LendDialog article={item} back={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
