import { Link } from 'wouter'
import { Booking, day, Status, STATUS, useApi } from '../api'
import { useWarehouse } from '../prefs'
import { Head, Note, Tape } from '../ui'
import { Bookings } from './History'
import { Inside, useTree } from './Places'

type Data = {
  counts: Record<Status, number>
  low: { id: number; name: string; stock: number; min_stock: number }[]
  warranty: { id: number; number: string; name: string; until: string }[]
  recent: Booking[]
}

export function Overview() {
  const warehouse = useWarehouse()
  const { data, error } = useApi<Data>('~/overview/')
  const { data: tree } = useTree()
  if (!data || !tree) return error ? <Note bad>{error}</Note> : null
  const { counts, low, warranty, recent } = data
  // Bei nur einem Raum gleich hineinschauen.
  const roots = tree.filter((p) => p.parent === null && p.kind !== 'none')
  const start = roots.length === 1 && tree.some((p) => p.parent === roots[0].id) ? roots[0] : null
  return (
    <>
      <Head title="Übersicht" />
      <ul className="counts">
        {(Object.keys(STATUS) as Status[]).map((status) => (
          <li key={status}><Link href={`/geraete?status=${status}`}><b>{counts[status]}</b> <span>{STATUS[status]}</span></Link></li>
        ))}
      </ul>
      <section aria-label="Orte">
        {start && <h2><Link href={`/orte/${start.id}`}>{start.name}</Link></h2>}
        {tree.length ? <Inside parent={start?.id ?? null} tree={tree} /> : (
          <div className="empty">
            <h2>Noch keine Orte</h2>
            <p>Lege zuerst einen Raum an, darin Regale und Fächer. Danach stehen sie hier mit allem, was darin liegt.</p>
            {warehouse.canEdit && <Link href="/orte?neu=1" className="button primary">Raum anlegen</Link>}
          </div>
        )}
      </section>
      <div className="dash">
        <div>{warehouse.use_history && <section>
          <h2>Zuletzt gebucht</h2>
          {recent.length ? <Bookings items={recent} /> : <Note>Noch keine Buchungen</Note>}
        </section>}</div>
        <div>
          <section>
            <h2>Nachbestellen</h2>
            {low.length ? (
              <ul className="plain">{low.map((a) => (
                <li key={a.id}><Link href={`/artikel/${a.id}`}>{a.name}</Link><span className="short">{a.stock} von mind. {a.min_stock}</span></li>
              ))}</ul>
            ) : <Note>Alles über dem Mindestbestand</Note>}
          </section>
          {warehouse.warranty_days > 0 && <section>
            <h2>Garantie endet bald</h2>
            {warranty.length ? (
              <ul className="plain">{warranty.map((w) => (
                <li key={w.id}><Link href={`/geraete/${w.id}`}><Tape>{w.number}</Tape> {w.name}</Link><span>{day(w.until)}</span></li>
              ))}</ul>
            ) : <Note>Nichts in den nächsten {warehouse.warranty_days} Tagen</Note>}
          </section>}
        </div>
      </div>
    </>
  )
}
