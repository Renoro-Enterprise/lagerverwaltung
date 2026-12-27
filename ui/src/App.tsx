import { onBackButtonPress } from '@tauri-apps/api/app'
import { ArrowLeftRight, Boxes, Camera, Check, ChevronsUpDown, Handshake, House, LayoutGrid, Laptop, LucideIcon, Menu, Plus, ScanLine, Search, Settings as Cog, UserRound, UsersRound, Warehouse as Hall } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Redirect, Route, Switch, useLocation } from 'wouter'
import { api, openWarehouse, User, useApi, Warehouse } from './api'
import { isAndroid, isApp, quit, toggleFullscreen } from './platform'
import { NewsBell, NewsCard } from './News'
import { applyPrefs, setPrefs, usePrefs, WarehouseContext } from './prefs'
import { ArticlePage, Articles } from './pages/Articles'
import { Capture } from './pages/Capture'
import { DevicePage, Devices } from './pages/Devices'
import { History } from './pages/History'
import { Items } from './pages/Items'
import { Labels } from './pages/Labels'
import { Login } from './pages/Login'
import { Overview } from './pages/Overview'
import { PlacePage, Places, RecipientPage, Recipients } from './pages/Places'
import { lookup, Scan } from './pages/Scan'
import { Settings } from './pages/Settings'
import { TeamPage, Teams } from './pages/Teams'
import { NewWarehouse, Welcome } from './pages/Welcome'
import { Icon, Note, toast, Toasts } from './ui'

type Entry = [string, string, LucideIcon]

/** Welche Bereiche es gibt, bestimmen Modus und Einstellungen des Lagers. */
export function navigation(w: Warehouse): Entry[] {
  const all: (Entry | false)[] = w.mode === 'home' ? [
    ['/', 'Alles', LayoutGrid], w.use_places && ['/orte', 'Orte', Hall],
    w.use_recipients && ['/verliehen', 'Verliehen', Handshake], w.use_history && ['/buchungen', 'Verlauf', ArrowLeftRight],
  ] : [
    ['/', 'Übersicht', LayoutGrid], ['/geraete', 'Geräte', Laptop], ['/orte', 'Orte', Hall], ['/artikel', 'Artikel', Boxes],
    w.use_recipients && ['/empfaenger', 'Empfänger', UserRound], w.use_history && ['/buchungen', 'Buchungen', ArrowLeftRight],
  ]
  return all.filter((e): e is Entry => !!e)
}
const TEAMS: Entry = ['/teams', 'Teams', UsersRound]
const SETTINGS: Entry = ['/einstellungen', 'Einstellungen', Cog]
const active = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href))

function NavLinks({ items }: { items: Entry[] }) {
  const [path] = useLocation()
  return items.map(([href, text, icon]) => (
    <Link key={href} href={href} aria-current={active(path, href) ? 'page' : undefined}><Icon of={icon} />{text}</Link>
  ))
}

function Switcher({ all, current }: { all: Warehouse[]; current: Warehouse }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [, go] = useLocation()
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => { if (!(e instanceof KeyboardEvent) ? !box.current?.contains(e.target as Node) : e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', close); window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [open])
  const icon = (w: Warehouse) => <Icon of={w.mode === 'home' ? House : Hall} />
  return (
    <div className="switcher" ref={box}>
      <button aria-expanded={open} onClick={() => setOpen(!open)}><span className="badge">{icon(current)}</span><span>{current.name}<small>{current.team_name ? `Team ${current.team_name}` : current.mode === 'home' ? 'Zuhause' : 'Firma'}</small></span><Icon of={ChevronsUpDown} /></button>
      {open && <ul>
        {[...all].sort((a, b) => a.team_name.localeCompare(b.team_name)).map((w, i, list) => <li key={w.id}>
          {w.team_name && w.team !== list[i - 1]?.team && <p className="muted">{w.team_name}</p>}
          <button onClick={() => { setOpen(false); go('/'); setPrefs({ warehouse: w.id }) }}>{icon(w)}<span>{w.name}</span>{w.id === current.id && <Icon of={Check} />}</button></li>)}
        <li><button onClick={() => { setOpen(false); go('/lager-neu') }}><Icon of={Plus} /><span>Neues Lager</span></button></li>
      </ul>}
    </div>
  )
}

function OpenNumber({ number }: { number: string }) {
  const [state, set] = useState<{ id?: number; error?: string }>({})
  useEffect(() => { lookup(number).then((d) => set({ id: d.id }), (e) => set({ error: e.message })) }, [number])
  if (state.id) return <Redirect to={`/geraete/${state.id}`} replace />
  return state.error ? <Note bad>{state.error}</Note> : null
}

function Shell({ user, all, warehouse, onLogout }: { user: User; all: Warehouse[]; warehouse: Warehouse; onLogout(): void }) {
  const [path, go] = useLocation()
  const [q, setQ] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const home = warehouse.mode === 'home'
  const nav = navigation(warehouse)
  const edit = warehouse.role !== 'viewer'

  const open = async (text: string) => {
    if (home) go(`/?q=${encodeURIComponent(text)}`)
    else try { go(`/geraete/${(await lookup(text)).id}`) } catch { go(`/geraete?q=${encodeURIComponent(text)}`) }
    setQ('')
  }

  // USB-Scanner tippen sehr schnell und enden mit Enter. Das klappt auf jeder Seite, ohne ein Feld anzuklicken.
  useEffect(() => {
    let buffer = ''
    let last = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search.current?.focus(); return }
      const target = e.target as Element
      if (home || e.ctrlKey || e.altKey || e.metaKey || target.closest('input,select,textarea,dialog')) return
      if (e.timeStamp - last > 60) buffer = ''
      last = e.timeStamp
      if (e.key === 'Enter' && buffer.length >= 4) {
        e.preventDefault()
        lookup(buffer).then((d) => go(`/geraete/${d.id}`), (error) => toast(error.message))
        buffer = ''
      } else if (e.key.length === 1) buffer += e.key
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [home])

  useEffect(() => { window.scrollTo(0, 0) }, [path])

  const middle: Entry = home ? ['/aufnehmen', 'Fotografieren', Camera] : ['/scannen', 'Scannen', ScanLine]
  const short = nav.slice(0, nav.length > 2 ? 3 : 2)
  return (
    <div className="shell">
      <aside className="side">
        <Switcher all={all} current={warehouse} />
        <form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) open(q.trim()) }}>
          <label className="searchbox">
            <Icon of={Search} />
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen" aria-label={home ? 'Suchen' : 'Suchen oder scannen'} />
            <kbd>Strg K</kbd>
          </label>
        </form>
        <nav aria-label="Lager"><NavLinks items={nav} /></nav>
        <nav className="apart" aria-label="Zusammenarbeit"><NavLinks items={[TEAMS]} /></nav>
        <nav className="last" aria-label="Verwaltung"><NavLinks items={[...(edit && !home ? [['/aufnehmen', 'Fotografieren', Camera] as Entry] : []), SETTINGS]} /></nav>
      </aside>
      <main className="page">
        <NewsBell />
        <div className="mobile-switcher"><Switcher all={all} current={warehouse} /></div>
        <Switch>
          <Route path="/">{home ? <Items /> : <Overview />}</Route>
          <Route path="/geraete" component={Devices} />
          <Route path="/geraete/:id">{({ id }) => <DevicePage key={id} id={id} />}</Route>
          <Route path="/artikel" component={Articles} />
          <Route path="/artikel/:id">{({ id }) => <ArticlePage key={id} id={id} />}</Route>
          <Route path="/verliehen"><Items lent /></Route>
          <Route path="/orte" component={Places} />
          <Route path="/orte/:id">{({ id }) => <PlacePage key={id} id={id} />}</Route>
          <Route path="/empfaenger" component={Recipients} />
          <Route path="/empfaenger/:id">{({ id }) => <RecipientPage key={id} id={id} />}</Route>
          <Route path="/buchungen" component={History} />
          <Route path="/etiketten" component={Labels} />
          <Route path="/scannen" component={Scan} />
          <Route path="/aufnehmen">{edit ? <Capture /> : <Redirect to="/" />}</Route>
          <Route path="/teams" component={Teams} />
          <Route path="/teams/:id">{({ id }) => <TeamPage key={id} id={id} me={user} all={all} />}</Route>
          <Route path="/lager-neu"><NewWarehouse /></Route>
          <Route path="/einstellungen/:tab?">{({ tab }) => <Settings user={user} tab={tab} onLogout={onLogout} />}</Route>
          <Route path="/mehr"><nav className="more-menu" aria-label="Mehr"><NavLinks items={[...nav.slice(short.length), TEAMS, SETTINGS]} /></nav></Route>
          <Route path="/d/:number">{({ number }) => <OpenNumber number={decodeURIComponent(number)} />}</Route>
          <Route><Note>Diese Seite gibt es nicht.</Note></Route>
        </Switch>
      </main>
      <nav className="bottom" aria-label="Hauptmenü">
        <NavLinks items={short.slice(0, short.length > 2 ? 2 : 1)} />
        <Link href={middle[0]} className="scan-button" aria-label={middle[1]}><Icon of={middle[2]} /></Link>
        <NavLinks items={[...short.slice(short.length > 2 ? 2 : 1), ['/mehr', 'Mehr', Menu]]} />
      </nav>
    </div>
  )
}

function Home({ user, onLogout, onLogin }: { user: User; onLogout(): void; onLogin(): void }) {
  const { data: all, error, reload } = useApi<Warehouse[]>('/warehouses/')
  const prefs = usePrefs()
  const [path, go] = useLocation()
  const started = useRef(false)
  const warehouse = all?.find((w) => w.id === prefs.warehouse) ?? all?.[0]
  if (warehouse) openWarehouse(warehouse.id)
  useEffect(() => { if (warehouse) applyPrefs(warehouse.mode) }, [warehouse?.mode])
  useEffect(() => {
    if (!warehouse || started.current) return
    started.current = true
    if (path === '/' && prefs.start !== '/' && navigation(warehouse).some(([href]) => href === prefs.start)) go(prefs.start, { replace: true })
  }, [warehouse])
  if (!all) return error ? <Problem text={error} retry={reload} login={onLogin} /> : null
  if (!warehouse) return <Welcome user={user} onLogout={onLogout} />
  return <WarehouseContext.Provider value={warehouse}><Shell key={warehouse.id} user={user} all={all} warehouse={warehouse} onLogout={onLogout} /></WarehouseContext.Provider>
}

const Problem = ({ text, retry, login }: { text: string; retry(): void; login(): void }) => (
  <div className="offline"><h1>Dein Lager lässt sich nicht öffnen</h1><p>{text}</p><div className="actions"><button className="primary" onClick={retry}>Erneut versuchen</button><button onClick={login}>Zur Anmeldung</button></div></div>
)

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [error, setError] = useState('')
  const start = () => {
    setError('')
    api<User>('GET', '/auth/me/').then(setUser, (e) => (e.status === 0 || e.status >= 500 ? setError(e.message) : setUser(null)))
  }
  useEffect(() => {
    start()
    const out = () => setUser(null)
    window.addEventListener('signedout', out)
    const onKey = (e: KeyboardEvent) => { if (isApp && !isAndroid && e.key === 'F11') { e.preventDefault(); toggleFullscreen() } }
    window.addEventListener('keydown', onKey)
    const back = isAndroid ? onBackButtonPress(({ canGoBack }) => {
      const dialog = document.querySelector('dialog[open]')
      if (dialog) dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      else if (canGoBack && location.pathname !== '/') history.back()
      else quit()
    }) : null
    return () => {
      window.removeEventListener('signedout', out)
      window.removeEventListener('keydown', onKey)
      back?.then((listener) => listener.unregister())
    }
  }, [])
  const logout = async () => { await api('POST', '/auth/logout/').catch(() => {}); setUser(null) }

  if (error) return <><NewsCard /><Problem text={error} retry={start} login={() => { setError(''); setUser(null) }} /></>
  if (user === undefined) return null
  return <>{user ? <Home user={user} onLogout={logout} onLogin={() => setUser(null)} /> : <Login onDone={setUser} />}<NewsCard /><Toasts /></>
}
