import { Link } from 'wouter'
import { Booking, day, Status, STATUS, useApi } from '../api'
import { RackPlace, Racks } from '../Rack'
import { Head, Note, Tape } from '../ui'
import { Bookings } from './History'

type Data = {
  counts: Record<Status, number>
  low: { id: number; name: string; stock: number; min_stock: number }[]
  warranty: { id: number; number: string; name: string; until: string }[]
  places: RackPlace[]; recent: Booking[]
}

export function Overview() {
  const { data, error } = useApi<Data>('/overview/')
  if (!data) return error ? <Note bad>{error}</Note> : null
  const { counts, low, warranty, places, recent } = data
  return (
    <>
      <Head title="Übersicht" />
      <ul className="counts">
        {(Object.keys(STATUS) as Status[]).map((status) => (
          <li key={status}><Link href={`/geraete?status=${status}`}><b>{counts[status]}</b> <span>{STATUS[status]}</span></Link></li>
        ))}
      </ul>
      <section aria-label="Regale">
        {places.length ? <Racks places={places} /> : (
          <div className="empty">
            <h2>Noch keine Regale</h2>
            <p>Lege zuerst die Lagerplätze an, zum Beispiel Lager, Regal A, Fach 1. Danach stehen sie hier mit allem, was darin liegt.</p>
            <Link href="/lagerplaetze?neu=1" className="button primary">Lagerplatz anlegen</Link>
          </div>
        )}
      </section>
      <div className="split">
        <section>
          <h2>Zuletzt gebucht</h2>
          {recent.length ? <Bookings items={recent} /> : <Note>Noch keine Buchungen</Note>}
        </section>
        <div>
          <section>
            <h2>Nachbestellen</h2>
            {low.length ? (
              <ul className="plain">{low.map((a) => (
                <li key={a.id}><Link href={`/artikel/${a.id}`}>{a.name}</Link><span className="short">{a.stock} von mind. {a.min_stock}</span></li>
              ))}</ul>
            ) : <Note>Alles über dem Mindestbestand</Note>}
          </section>
          <section>
            <h2>Garantie endet bald</h2>
            {warranty.length ? (
              <ul className="plain">{warranty.map((w) => (
                <li key={w.id}><Link href={`/geraete/${w.id}`}><Tape>{w.number}</Tape> {w.name}</Link><span>{day(w.until)}</span></li>
              ))}</ul>
            ) : <Note>Nichts in den nächsten 60 Tagen</Note>}
          </section>
        </div>
      </div>
    </>
  )
}
