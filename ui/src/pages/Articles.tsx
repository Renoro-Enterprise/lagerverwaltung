import { Pencil, Plus } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { api, Article, changed, Kind, KIND, Page, query, useApi } from '../api'
import { MaterialBooking } from '../booking'
import { Dialog, Field, Form, Head, Icon, Note, SearchBox, Tabs, toast } from '../ui'
import { DeviceTable } from './Devices'
import { BookingList } from './History'

const KINDS = { device: 'Gerät', material: 'Verbrauchsmaterial' } as const

function ArticleForm({ article, onClose }: { article?: Article; onClose(): void }) {
  const [, go] = useLocation()
  const [data, setData] = useState({
    name: article?.name ?? '', category: article?.category ?? '', kind: article?.kind ?? 'material' as Article['kind'],
    min_stock: String(article?.min_stock ?? 0),
  })
  return (
    <Dialog title={article ? 'Artikel bearbeiten' : 'Artikel anlegen'} onClose={onClose}>
      <Form action="Speichern" onSubmit={async () => {
        const saved = await api(article ? 'PATCH' : 'POST', article ? `/articles/${article.id}/` : '/articles/', { ...data, min_stock: Number(data.min_stock) || 0 })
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
            <Field label="Kategorie" error={errors.category} hint="Zum Beispiel Laptop, Server, Switch, Monitor oder Kabel"><input value={data.category} onChange={(e) => setData({ ...data, category: e.target.value })} /></Field>
            <Field label="Mindestbestand" error={errors.min_stock}><input type="number" inputMode="numeric" min="0" value={data.min_stock} onChange={(e) => setData({ ...data, min_stock: e.target.value })} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function Articles() {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Article['kind'] | ''>('')
  const [adding, setAdding] = useState(false)
  const [size, setSize] = useState(100)
  const [, go] = useLocation()
  const { data, error } = useApi<Page<Article>>(`/articles/${query({ q: useDeferredValue(q), kind, size })}`)
  return (
    <>
      <Head title="Artikel"><button className="primary" onClick={() => setAdding(true)}><Icon of={Plus} />Artikel anlegen</button></Head>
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
  const { data: article, error } = useApi<Article>(`/articles/${id}/`)
  const [dialog, setDialog] = useState<Kind | 'edit' | null>(null)
  if (!article) return error ? <Note bad>{error}</Note> : null
  const material = article.kind === 'material'
  return (
    <>
      <Head back={['/artikel', 'Artikel']} title={article.name}>
        <button onClick={() => setDialog('edit')}><Icon of={Pencil} />Bearbeiten</button>
      </Head>
      <div className="passport">
        <p className="figure"><b className={article.stock < article.min_stock ? 'short' : ''}>{article.stock}</b> auf Lager{article.min_stock > 0 && <span className="muted">, mindestens {article.min_stock}</span>}</p>
        <div className="actions">
          {material ? (['receipt', 'issue', 'return', 'move', 'correction'] as Kind[]).map((kind) => (
            <button key={kind} className={kind === 'issue' ? 'primary' : ''} disabled={!article.stock && (kind === 'issue' || kind === 'move')} onClick={() => setDialog(kind)}>{KIND[kind]}</button>
          )) : <Link className="button primary" href="/geraete?neu=1"><Icon of={Plus} />Gerät anlegen</Link>}
        </div>
      </div>
      {material ? (
        <div className="split">
          <section><h2>Verlauf</h2><BookingList params={{ article: article.id }} /></section>
          <section>
            <h2>Wo es liegt</h2>
            {article.places?.length ? <ul className="plain">{article.places.map((p) => (
              <li key={p.location}><Link href={`/lagerplaetze/${p.location}`}>{p.label}</Link><span className="num">{p.quantity}</span></li>
            ))}</ul> : <Note>Kein Bestand</Note>}
          </section>
        </div>
      ) : <DeviceTable params={{ article: article.id }} />}
      {dialog === 'edit' && <ArticleForm article={article} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'edit' && <MaterialBooking article={article} kind={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
