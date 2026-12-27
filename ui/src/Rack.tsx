import { ReactNode } from 'react'
import { Link } from 'wouter'
import { TreePlace } from './api'
import { usePrefs } from './prefs'
import { Photo } from './ui'

export const natural = new Intl.Collator('de', { numeric: true }).compare

function shape(category: string, name: string) {
  const text = `${category} ${name}`.toLowerCase()
  if (/laptop|notebook|thinkpad|macbook/.test(text)) return 'laptop'
  if (/server|nas|usv/.test(text)) return 'server'
  if (/switch|router|firewall|netzwerk|patch/.test(text)) return 'switch'
  if (/monitor|display|bildschirm/.test(text)) return 'monitor'
  if (/handy|phone|tablet|ipad|telefon/.test(text)) return 'phone'
  return 'box'
}

const SIZE = { laptop: [12, 52], server: [92, 22], switch: [80, 14], monitor: [62, 50], phone: [16, 32], box: [40, 34] }

function Thing({ category, name, broken }: { category: string; name: string; broken?: boolean }) {
  const kind = shape(category, name) as keyof typeof SIZE
  const [w, h] = SIZE[kind]
  return (
    <svg width={w} height={h + 1} viewBox={`0 0 ${w} ${h + 1}`} className="thing" aria-hidden>
      {kind === 'laptop' && <><rect className="body" width="12" height="52" rx="2" /><path className="edge" d="M6.5 3v46" /><path className="light" d="M3 6h1.5" /></>}
      {kind === 'server' && <><rect className="body" width="92" height="22" rx="2" />{[0, 1, 2, 3].map((i) => <rect key={i} className="bay" x={6 + i * 16} y="5" width="13" height="12" rx="1" />)}<path className="light" d="M76 8h3M76 14h3" /><path className="edge" d="M84 5v12M87 5v12" /></>}
      {kind === 'switch' && <><rect className="body" width="80" height="14" rx="2" />{[...Array(8)].map((_, i) => <rect key={i} className="bay" x={6 + i * 7} y="4" width="5" height="6" />)}<path className="light" d="M68 7h2M73 7h2" /></>}
      {kind === 'monitor' && <><rect className="body" width="62" height="40" rx="2" /><rect className="bay" x="3" y="3" width="56" height="33" /><path className="stand" d="M31 40v8M20 49h22" /></>}
      {kind === 'phone' && <><rect className="body" width="16" height="32" rx="3" /><rect className="bay" x="2" y="4" width="12" height="23" /></>}
      {kind === 'box' && <><rect className="carton" width="40" height="34" rx="1" /><path className="strip" d="M17 0h6v34h-6z" /></>}
      {broken && <path className="tag" d={`M${w - 9} 0h9v11l-4.500-3-4.500 3z`} />}
    </svg>
  )
}

/** Ersatz für ein fehlendes Foto. */
export const Drawing = ({ category, name, quantity }: { category: string; name: string; quantity?: number }) => (
  <span className="photo none drawing">{quantity === undefined ? <Thing category={category} name={name} /> : <Carton quantity={quantity} />}</span>
)

const Carton = ({ quantity }: { quantity: number }) => (
  <svg width="52" height="41" viewBox="0 0 52 41" className="thing" aria-hidden>
    <rect className="carton" width="52" height="40" rx="1" /><path className="strip" d="M0 9h52v5H0z" />
    <text x="26" y="31" textAnchor="middle">{quantity > 9999 ? '9999+' : quantity}</text>
  </svg>
)

const FLAT = ['server', 'switch']

type Content = { key: string; title: string; width: number; draw: ReactNode; pile?: string }

/** Was im Fach zu sehen ist: das echte Foto, wenn es eins gibt, sonst eine Zeichnung. */
function contents(place: TreePlace, drawings: boolean): Content[] {
  const picture = (key: string, title: string, id: number): Content => ({ key, title, width: 56, draw: <Photo id={id} /> })
  const devices = [...place.devices].sort((a, b) => shape(a.category, a.name).localeCompare(shape(b.category, b.name))).map((d): Content => {
    const title = `${d.number} · ${d.name}`
    if (d.photo) return picture(`d${d.id}`, title, d.photo)
    const kind = shape(d.category, d.name) as keyof typeof SIZE
    return {
      key: `d${d.id}`, title, width: SIZE[kind][0], pile: FLAT.includes(kind) ? kind : undefined,
      draw: <Thing {...d} broken={d.status === 'defect'} />,
    }
  })
  const materials = place.materials.map((m): Content => {
    const title = `${m.quantity} × ${m.name}`
    return m.photo ? picture(`m${m.id}`, title, m.photo) : { key: `m${m.id}`, title, width: 52, draw: <Carton quantity={m.quantity} /> }
  })
  return drawings ? [...materials.slice(0, 3), ...devices, ...materials.slice(3)] : []
}

/** Füllt das Fach bis zur Breite. Flache Geräte stapeln sich zu dritt, der Rest wird gezählt. */
function fill(items: Content[], width: number) {
  const piles: Content[][] = []
  let shown = 0
  for (const item of items) {
    const pile = piles.at(-1)
    if (pile && item.pile && pile.length < 3 && pile[0].pile === item.pile) pile.push(item)
    else {
      if (width < item.width) break
      width -= item.width + 6
      piles.push([item])
    }
    shown++
  }
  return { piles, more: items.length - shown }
}

export function summary(place: TreePlace) {
  const pieces = place.materials.reduce((sum, m) => sum + m.quantity, 0)
  return [
    place.devices.length && `${place.devices.length} ${place.devices.length === 1 ? 'Gerät' : 'Geräte'}`, pieces && `${pieces} Stück`,
  ].filter(Boolean).join(', ') || 'leer'
}

function Board({ place, link }: { place: TreePlace; link: boolean }) {
  const { drawings } = usePrefs()
  const { piles, more } = fill(contents(place, drawings || !link), link ? 216 : 360)
  const inner = (
    <>
      <span className="things">
        {piles.map((pile) => (
          <span key={pile[0].key} className="pile">{pile.map((c) => <span key={c.key} title={c.title}>{c.draw}</span>)}</span>
        ))}
        {more > 0 && <span className="more">+{more}</span>}
        {link && !drawings && <span className="more">{summary(place)}</span>}
      </span>
      <span className="beam"><b>{place.name}</b></span>
    </>
  )
  return link
    ? <Link href={`/orte/${place.id}`} className="board" aria-label={`${place.label}: ${summary(place)}`}>{inner}</Link>
    : <div className="board">{inner}</div>
}

/** Ein Blick in einen Raum ohne Fotos: was darin liegt, auf dem Boden aufgereiht. */
export function Floor({ place }: { place: TreePlace }) {
  // Erst von jeder Art eins, dann der Rest, sonst stehen da nur Kartons.
  const all = contents(place, true)
  const first = all.filter((c, i) => all.findIndex((o) => o.width === c.width) === i).sort((a, b) => b.width - a.width).filter((c) => c.width < 80)
  const { piles, more } = fill([...first, ...all.filter((c) => !first.includes(c))], 228)
  return (
    <span className="things" aria-hidden>
      {piles.map((pile) => <span key={pile[0].key} className="pile">{pile.map((c) => <span key={c.key}>{c.draw}</span>)}</span>)}
      {more > 0 && <span className="more">+{more}</span>}
    </span>
  )
}

/** Ein Regal, gezeichnet mit einem Boden je Fach. */
export function Rack({ title, boards, href }: { title?: string; boards: TreePlace[]; href?: string }) {
  return (
    <figure className="rack">
      <div className="frame">{[...boards].sort((a, b) => natural(a.name, b.name)).map((p) => <Board key={p.id} place={p} link={!!href} />)}</div>
      {href && <figcaption><Link href={href}>{title}</Link></figcaption>}
    </figure>
  )
}
