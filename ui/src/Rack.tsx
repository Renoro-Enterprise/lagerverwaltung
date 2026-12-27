import { Link } from 'wouter'

export type RackDevice = { id: number; number: string; name: string; category: string; status: string }
export type RackMaterial = { id: number; name: string; quantity: number }
export type RackPlace = {
  id: number; room: string; shelf: string; compartment: string; devices: RackDevice[]; materials: RackMaterial[]
}

const natural = new Intl.Collator('de', { numeric: true }).compare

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

const Carton = ({ quantity }: { quantity: number }) => (
  <svg width="52" height="41" viewBox="0 0 52 41" className="thing" aria-hidden>
    <rect className="carton" width="52" height="40" rx="1" /><path className="strip" d="M0 9h52v5H0z" />
    <text x="26" y="31" textAnchor="middle">{quantity > 9999 ? '9999+' : quantity}</text>
  </svg>
)

const FLAT = ['server', 'switch']

/** Füllt das Fach bis zur Breite. Flache Geräte stapeln sich zu dritt, der Rest wird gezählt. */
function fill(place: RackPlace, width: number) {
  const materials = place.materials.slice(0, 3)
  let room = width - materials.length * 57
  const piles: RackDevice[][] = []
  let shown = 0
  const sorted = [...place.devices].sort((a, b) => shape(a.category, a.name).localeCompare(shape(b.category, b.name)))
  for (const device of sorted) {
    const kind = shape(device.category, device.name) as keyof typeof SIZE
    const pile = piles.at(-1)
    if (pile && pile.length < 3 && FLAT.includes(kind) && shape(pile[0].category, pile[0].name) === kind) pile.push(device)
    else {
      if (room < SIZE[kind][0]) break
      room -= SIZE[kind][0] + 5
      piles.push([device])
    }
    shown++
  }
  return { piles, materials, more: place.devices.length - shown + place.materials.length - materials.length }
}

function Board({ place, link }: { place: RackPlace; link: boolean }) {
  const { piles, materials, more } = fill(place, link ? 210 : 360)
  const summary = [
    place.devices.length && `${place.devices.length} ${place.devices.length === 1 ? 'Gerät' : 'Geräte'}`,
    ...place.materials.map((m) => `${m.quantity} × ${m.name}`),
  ].filter(Boolean).join(', ') || 'leer'
  const name = place.compartment || place.shelf || place.room
  const inner = (
    <>
      <span className="things">
        {piles.map((pile) => (
          <span key={pile[0].id} className="pile">
            {pile.map((d) => <span key={d.id} title={`${d.number} · ${d.name}`}><Thing {...d} broken={d.status === 'defect'} /></span>)}
          </span>
        ))}
        {materials.map((m) => <span key={`m${m.id}`} title={`${m.quantity} × ${m.name}`}><Carton quantity={m.quantity} /></span>)}
        {more > 0 && <span className="more">+{more}</span>}
      </span>
      <span className="beam"><b>{name}</b></span>
    </>
  )
  return link
    ? <Link href={`/lagerplaetze/${place.id}`} className="board" aria-label={`Fach ${name}: ${summary}`}>{inner}</Link>
    : <div className="board">{inner}</div>
}

/** Zeichnet die echten Regale: ein Gestell je Regal, ein Boden je Fach. */
export function Racks({ places, link = true }: { places: RackPlace[]; link?: boolean }) {
  const racks = new Map<string, RackPlace[]>()
  for (const place of places) {
    const key = JSON.stringify([place.room, place.shelf])
    racks.set(key, [...(racks.get(key) ?? []), place])
  }
  return (
    <div className="racks">
      {[...racks].sort(([, a], [, b]) => natural(a[0].room, b[0].room) || natural(a[0].shelf, b[0].shelf)).map(([key, boards]) => (
        <figure key={key} className="rack">
          <div className="frame">
            {boards.sort((a, b) => natural(a.compartment, b.compartment)).map((p) => <Board key={p.id} place={p} link={link} />)}
          </div>
          {link && <figcaption>{boards[0].room}{boards[0].shelf && <> · Regal {boards[0].shelf}</>}</figcaption>}
        </figure>
      ))}
    </div>
  )
}
