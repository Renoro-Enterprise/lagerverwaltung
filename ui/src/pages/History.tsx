import { useState } from 'react'
import { Link } from 'wouter'
import { Booking, HOME_KIND, Kind, KIND, moment, Page, query, STATUS, useApi } from '../api'
import { useWarehouse } from '../prefs'
import { Head, Note, Tabs, Tape } from '../ui'

function where(b: Booking) {
  const from = b.source_label || (b.kind === 'return' ? b.recipient_name : '')
  const to = b.kind === 'issue' ? b.recipient_name : b.target_label
  if (b.kind === 'correction') {
    if (b.device) return `${b.status ? STATUS[b.status] : ''}${to ? `, ${to}` : ''}`
    return to ? `mehr in ${to}` : `weniger in ${from}`
  }
  return from && to ? `${from} → ${to}` : to || from
}

type Line = Booking & { warehouse?: number; warehouse_name?: string }

/** open: Die Liste mischt mehrere Lager, ein Klick wechselt dann erst dorthin. */
export function Bookings({ items, single, open }: { items: Line[]; single?: boolean; open?(warehouse: number, path: string): void }) {
  const kinds = useWarehouse().mode === 'home' ? HOME_KIND : KIND
  const jump = (b: Line, path: string) => (e: { preventDefault(): void }) => { if (open && b.warehouse) { e.preventDefault(); open(b.warehouse, path) } }
  return (
    <ol className="bookings">
      {items.map((b) => (
        <li key={b.id}>
          <time dateTime={b.created_at}>{moment(b.created_at)}</time>
          <div>
            <p>
              <b>{kinds[b.kind]}</b>{' '}
              {!single && (b.device
                ? <Link href={`/geraete/${b.device}`} onClick={jump(b, `/geraete/${b.device}`)}><Tape>{b.inventory_number}</Tape> {b.article_name}</Link>
                : <Link href={`/artikel/${b.article}`} onClick={jump(b, `/artikel/${b.article}`)}>{b.quantity} × {b.article_name}</Link>)}
              {single && !b.device && `${b.quantity} Stück`}
            </p>
            <p className="muted">{where(b)}{b.note && <> · {b.note}</>} · {b.username}{b.warehouse_name && ` · ${b.warehouse_name}`}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

export function BookingList({ params }: { params: Record<string, string | number> }) {
  const [size, setSize] = useState(20)
  const { data, error } = useApi<Page<Booking>>(`~/bookings/${query({ ...params, size })}`)
  if (!data) return error ? <Note bad>{error}</Note> : null
  if (!data.count) return <Note>Noch keine Buchungen</Note>
  return (
    <>
      <Bookings items={data.results} single={'device' in params || 'article' in params} />
      {data.next && size < 500 && <button onClick={() => setSize(Math.min(size + 60, 500))}>Mehr laden</button>}
    </>
  )
}

export function History() {
  const home = useWarehouse().mode === 'home'
  const [kind, setKind] = useState<Kind | ''>('')
  return (
    <>
      <Head title={home ? 'Verlauf' : 'Buchungen'} />
      <div className="tools"><Tabs label="Art" value={kind} onChange={setKind} options={[['', 'Alle'], ...(Object.entries(home ? HOME_KIND : KIND) as [Kind, string][])]} /></div>
      <BookingList key={kind} params={{ kind }} />
    </>
  )
}
