import { Bell } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { attention, checkNews, installUpdate, isAndroid, VERSION } from './platform'
import { Icon, Note } from './ui'

type Item = { id: string; title: string; text: string; date: string; version?: string }
type State = { items: Item[]; seen: string[]; busy: boolean; error: string; checked: number; offline: string }

/** Im Hintergrund reicht es seltener. */
const pause = () => (document.hidden ? 30_000 : 10_000)
const saved = localStorage.getItem('news-seen')
let first = saved === null
let state: State = { items: [], seen: JSON.parse(saved ?? '[]'), busy: false, error: '', checked: 0, offline: '' }
const listeners = new Set<() => void>()
const set = (change: Partial<State>) => { state = { ...state, ...change }; listeners.forEach((l) => l()) }
const useNews = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)

function markSeen(ids: string[]) {
  const seen = [...new Set([...state.seen, ...ids])].slice(-50)
  localStorage.setItem('news-seen', JSON.stringify(seen))
  set({ seen })
}

async function check() {
  const { version, changes, notices } = await checkNews()
  const items: Item[] = [...notices].sort((a, b) => b.date.localeCompare(a.date))
  // Wer die App neu installiert, soll keine alten Mitteilungen aufgedrängt bekommen.
  if (first) { first = false; markSeen(items.map((i) => i.id)) }
  if (version) items.unshift({ id: `v${version}`, title: `Version ${version} ist da`, text: changes, date: '', version })
  const fresh = items.some((i) => !state.seen.includes(i.id) && !state.items.some((old) => old.id === i.id))
  if (JSON.stringify(items) !== JSON.stringify(state.items)) set({ items })
  if (fresh && !document.hasFocus()) attention().catch(() => {})
}

let running = false
let last = 0
async function look() {
  if (running) return
  running = true
  last = Date.now()
  await check().then(() => set({ checked: Date.now(), offline: '' }), (e) => set({ offline: String(e?.message ?? e) }))
  running = false
}

/** Fragt alle 10 Sekunden und sofort, wenn das Fenster nach vorn kommt. Fehler stehen nur in der Glocke. */
function useWatch() {
  useEffect(() => {
    let timer = 0
    let over = false
    const run = async () => {
      clearTimeout(timer)
      await look()
      clearTimeout(timer)
      if (!over) timer = window.setTimeout(run, pause())
    }
    const now = () => { if (!document.hidden && Date.now() - last > 3000) run() }
    run()
    window.addEventListener('focus', now); document.addEventListener('visibilitychange', now)
    return () => { clearTimeout(timer); over = true; window.removeEventListener('focus', now); document.removeEventListener('visibilitychange', now) }
  }, [])
}

async function install(id: string) {
  set({ busy: true, error: '' })
  try {
    await installUpdate()
    if (isAndroid) markSeen([id])
  } catch (e) { set({ error: String(e) }) }
  set({ busy: false })
}

function Entry({ item, onClose }: { item: Item; onClose?(): void }) {
  const { busy, error } = useNews()
  const lines = item.text.split('\n').map((l) => l.replace(/^- /, '').trim()).filter(Boolean)
  return (
    <>
      <h2>{item.title}</h2>
      {item.date && <p className="muted">{new Date(item.date).toLocaleString('de-DE', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p>}
      {lines.length > 1 ? <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul> : lines[0] && <p>{lines[0]}</p>}
      {item.version && <p className="muted">Du nutzt {VERSION}. {isAndroid ? 'Der Browser lädt die neue App. Öffne danach die Datei' : 'Die App installiert das Update und startet neu'}</p>}
      {item.version && error && <Note bad>{error}</Note>}
      {(item.version || onClose) && <div className="actions">
        {item.version && <button className="primary" disabled={busy} onClick={() => install(item.id)}>{busy ? 'Wird geladen' : 'Jetzt aktualisieren'}</button>}
        {onClose && <button disabled={busy} onClick={onClose}>{item.version ? 'Später' : 'Verstanden'}</button>}
      </div>}
    </>
  )
}

/** Glocke oben rechts. Was dort steht, bleibt, auch wenn die Karte schon zu ist. */
export function NewsBell() {
  const { items, seen, checked, offline } = useNews()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const count = items.filter((i) => !seen.includes(i.id)).length
  useEffect(() => {
    if (!open) return
    markSeen(items.map((i) => i.id))
    const close = (e: Event) => { if (!(e instanceof KeyboardEvent) ? !box.current?.contains(e.target as Node) : e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', close); window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [open, items])
  return (
    <div className="bell" ref={box}>
      <button aria-expanded={open} aria-label={count ? `Benachrichtigungen, ${count} neu` : 'Benachrichtigungen'} onClick={() => setOpen(!open)}>
        <Icon of={Bell} />{count > 0 && <span>{count}</span>}
      </button>
      {open && <section aria-label="Benachrichtigungen">
        {items.map((i) => <article key={i.id}><Entry item={i} /></article>)}
        {!items.length && <p className="muted">Keine Benachrichtigungen</p>}
        <footer>
          <p className={offline ? 'bad' : 'muted'}>{offline ? 'Der Update-Server ist nicht erreichbar' : `Version ${VERSION}${checked ? `, geprüft um ${new Date(checked).toLocaleTimeString('de-DE')}` : ''}`}</p>
          {offline && <p className="muted">{offline}</p>}
          <button onClick={look}>Jetzt prüfen</button>
        </footer>
      </section>}
    </div>
  )
}

/** Zeigt die neueste ungelesene Meldung sofort, egal auf welcher Seite. */
export function NewsCard() {
  useWatch()
  const { items, seen } = useNews()
  const item = items.find((i) => !seen.includes(i.id))
  return <div className="news" role="status">{item && <article key={item.id}><Entry item={item} onClose={() => markSeen([item.id])} /></article>}</div>
}
