import { Pencil, Plus } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { api, Article, changed, Kind, KIND, Page, query, useApi } from '../api'
import { MaterialBooking } from '../booking'
import { Gallery } from '../Gallery'
import { useWarehouse } from '../prefs'
import { Choice, Dialog, ExtraFields, Field, filled, Form, Head, Icon, Note, PlacePick, SearchBox, SpecFields, SpecList, Tabs, toast } from '../ui'
import { DeviceTable } from './Devices'
import { BookingList } from './History'
import { ItemPage } from './Items'

const KINDS = { device: 'Gerät', material: 'Verbrauchsmaterial' } as const

function ArticleForm({ article, onClose }: { article?: Article; onClose(): void }) {
  const [, go] = useLocation()
  const warehouse = useWarehouse()
  const [extra, setExtra] = useState(article?.extra ?? {})
  const [specs, setSpecs] = useState(article?.specs ?? [])
  const [quantity, setQuantity] = useState('0')
  const [place, setPlace] = useState<Choice | null>(null)
  const { data: categories } = useApi<string[]>('~/articles/categories/')
  const [data, setData] = useState({
    name: article?.name ?? '', category: article?.category ?? '', kind: article?.kind ?? 'material' as Article['kind'],
    min_stock: String(article?.min_stock ?? 0), note: article?.note ?? '',
  })
  return (
    <Dialog title={article ? 'Artikel bearbeiten' : 'Artikel anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const saved = await api(article ? 'PATCH' : 'POST', article ? `~/articles/${article.id}/` : '~/articles/', {
          ...data, extra, specs: filled(specs), min_stock: Number(data.min_stock) || 0,
          ...(!article && data.kind === 'material' && { quantity: Number(quantity) || 0, ...(place && { location: place.id }) }),
        })
        toast(`Gespeichert: ${saved.name}`); changed(); onClose()
        if (!article) go(`/artikel/${saved.id}`)
      }}>
        {(errors) => (
          <>
            <Field label="Art" error={errors.kind}
              hint={data.kind === 'device' ? 'Jedes Stück bekommt eine eigene Inventarnummer.' : 'Es zählt nur die Menge.'}>
              <Tabs label="Art" value={data.kind} options={[['material', 'Verbrauchsmaterial'], ['device', 'Gerät']]} onChange={(kind) => setData({ ...data, kind })} />
            </Field>
            <Field label="Name" error={errors.name}><input value={data.name} onChange={(e) => setData({ ...data, name: e.target.value })} /></Field>
            <Field label="Kategorie" error={errors.category} hint="Zum Beispiel Laptop, Server, Switch, Monitor oder Kabel"><input list="categories" value={data.category} onChange={(e) => setData({ ...data, category: e.target.value })} /></Field>
            <datalist id="categories">{categories?.map((c) => <option key={c} value={c} />)}</datalist>
            {!article && data.kind === 'material' && <>
              <Field label="Schon vorhanden" error={errors.quantity}><input type="number" inputMode="numeric" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
              {Number(quantity) > 0 && <PlacePick label="Ort" value={place} onChange={setPlace} error={errors.location} />}
            </>}
            <Field label="Mindestbestand" error={errors.min_stock}><input type="number" inputMode="numeric" min="0" value={data.min_stock} onChange={(e) => setData({ ...data, min_stock: e.target.value })} /></Field>
            <SpecFields value={specs} onChange={setSpecs} />
            <ExtraFields fields={warehouse.custom_fields} value={extra} onChange={setExtra} />
            <Field label="Notiz" error={errors.note}><textarea rows={2} maxLength={2000} value={data.note} onChange={(e) => setData({ ...data, note: e.target.value })} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function Articles() {
  const { canEdit } = useWarehouse()
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Article['kind'] | ''>('')
  const [adding, setAdding] = useState(false)
  const [size, setSize] = useState(100)
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Article>>(`~/articles/${query({ q: useDeferredValue(q), kind, size })}`)
  return (
    <>
      <Head title="Artikel">{canEdit && <button className="primary" onClick={() => setAdding(true)}><Icon of={Plus} />Artikel anlegen</button>}</Head>
      <div className="tools">
        <SearchBox value={q} onChange={setQ} label="Name oder Kategorie" />
        <Tabs label="Art" value={kind} onChange={setKind} options={[['', 'Alle'], ['material', 'Material'], ['device', 'Geräte']]} />
      </div>
      {error && <Note bad>{error}</Note>}
      {data && (data.count ? (
        <table className="list">
          <thead><tr><th>Name</th><th>Kategorie</th><th>Art</th><th className="num">Auf Lager</th><th className="num">Mindestens</th></tr></thead>
          <tbody>{data.results.map((a) => (
            <tr key={a.id} onClick={(e) => !(e.target as Element).closest('a') && go(`/artikel/${a.id}`)}>
              <td className="main"><Link href={`/artikel/${a.id}`}>{a.name}</Link></td>
              <td className="muted">{a.category}</td><td className="muted wide">{KINDS[a.kind]}</td>
              <td className={a.stock < a.min_stock ? 'num short' : 'num'}>{a.stock}</td>
              <td className="num muted wide">{a.min_stock || ''}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Note>Keine Artikel gefunden</Note>)}
      {data?.next && size < 500 && <button onClick={() => setSize(500)}>Mehr laden</button>}
      {adding && <ArticleForm onClose={() => setAdding(false)} />}
    </>
  )
}

export function ArticlePage({ id }: { id: string }) {
  const { data: article, error } = useApi<Article>(`~/articles/${id}/`)
  const [dialog, setDialog] = useState<Kind | 'edit' | null>(null)
  const warehouse = useWarehouse()
  if (!article) return error ? <Note bad>{error}</Note> : null
  if (warehouse.mode === 'home') return <ItemPage item={article} />
  const material = article.kind === 'material'
  return (
    <>
      <Head back={['/artikel', 'Artikel']} title={article.name}>
        {warehouse.canEdit && <button onClick={() => setDialog('edit')}><Icon of={Pencil} />Bearbeiten</button>}
      </Head>
      <Gallery owner={`articles/${article.id}`} />
      <div className="passport">
        <p className="figure"><b className={article.stock < article.min_stock ? 'short' : ''}>{article.stock}</b> auf Lager{article.min_stock > 0 && <span className="muted">, mindestens {article.min_stock}</span>}</p>
        {warehouse.canEdit && <div className="actions">
          {material ? (['receipt', 'issue', 'return', 'move', 'correction'] as Kind[]).filter((k) => warehouse.use_recipients || (k !== 'issue' && k !== 'return')).map((kind) => (
            <button key={kind} className={kind === 'issue' ? 'primary' : ''} disabled={!article.stock && (kind === 'issue' || kind === 'move')} onClick={() => setDialog(kind)}>{KIND[kind]}</button>
          )) : <Link className="button primary" href="/geraete?neu=1"><Icon of={Plus} />Gerät anlegen</Link>}
        </div>}
      </div>
      {material ? (
        <div className="split">
          {warehouse.use_history && <section><h2>Verlauf</h2><BookingList params={{ article: article.id }} /></section>}
          <section>
            <h2>Wo es liegt</h2>
            {article.places.length ? <ul className="plain">{article.places.map((p) => (
              <li key={p.location}><Link href={`/orte/${p.location}`}>{p.label}</Link><span className="num">{p.quantity}</span></li>
            ))}</ul> : <Note>Kein Bestand</Note>}
            {article.lent.length > 0 && <><h2 className="next">Ausgegeben an</h2><ul className="plain">{article.lent.map((l) => (
              <li key={l.recipient}><Link href={`/empfaenger/${l.recipient}`}>{l.name}</Link><span className="num">{l.quantity}</span></li>
            ))}</ul></>}
          </section>
        </div>
      ) : <DeviceTable params={{ article: article.id }} />}
      <SpecList specs={article.specs} />
      {(article.note || warehouse.custom_fields.some((f) => article.extra[f.key])) && <section className="narrow"><h2>Angaben</h2><dl>
        {warehouse.custom_fields.filter((f) => article.extra[f.key]).map((f) => [<dt key={f.key}>{f.label}</dt>, <dd key={`${f.key}-`}>{article.extra[f.key]}</dd>])}
        {article.note && <><dt>Notiz</dt><dd className="prose">{article.note}</dd></>}
      </dl></section>}
      {dialog === 'edit' && <ArticleForm article={article} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'edit' && <MaterialBooking article={article} kind={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
