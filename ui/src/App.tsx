import { onBackButtonPress } from '@tauri-apps/api/app'
import { ArrowLeftRight, Boxes, LayoutGrid, Laptop, LucideIcon, Menu, ScanLine, Search, Settings as Cog, UserCog, UserRound, Warehouse } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, Redirect, Route, Switch, useLocation } from 'wouter'
import { api, User } from './api'
import { isAndroid, isApp, quit, toggleFullscreen } from './platform'
import { ArticlePage, Articles } from './pages/Articles'
import { DevicePage, Devices } from './pages/Devices'
import { History } from './pages/History'
import { Labels } from './pages/Labels'
import { Login } from './pages/Login'
import { Overview } from './pages/Overview'
import { PlacePage, Places, RecipientPage, Recipients } from './pages/Places'
import { lookup, Scan } from './pages/Scan'
import { Settings, Users } from './pages/Settings'
import { Icon, Note, toast, Toasts } from './ui'
import { UpdateNotice } from './Update'

const NAV: [string, string, LucideIcon][] = [
  ['/', 'Übersicht', LayoutGrid], ['/geraete', 'Geräte', Laptop], ['/artikel', 'Artikel', Boxes],
  ['/lagerplaetze', 'Lagerplätze', Warehouse], ['/empfaenger', 'Empfänger', UserRound], ['/buchungen', 'Buchungen', ArrowLeftRight],
]
const MANAGE: [string, string, LucideIcon][] = [['/benutzer', 'Benutzer', UserCog], ['/einstellungen', 'Einstellungen', Cog]]
const active = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href))

function NavLinks({ items }: { items: typeof NAV }) {
  const [path] = useLocation()
  return items.map(([href, text, icon]) => (
    <Link key={href} href={href} aria-current={active(path, href) ? 'page' : undefined}><Icon of={icon} />{text}</Link>
  ))
}

function OpenNumber({ number }: { number: string }) {
  const [state, set] = useState<{ id?: number; error?: string }>({})
  useEffect(() => { lookup(number).then((d) => set({ id: d.id }), (e) => set({ error: e.message })) }, [number])
  if (state.id) return <Redirect to={`/geraete/${state.id}`} replace />
  return state.error ? <Note bad>{state.error}</Note> : null
}

function Shell({ user, onLogout }: { user: User; onLogout(): void }) {
  const [path, go] = useLocation()
  const [q, setQ] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const manage = user.role === 'admin' ? MANAGE : MANAGE.slice(1)

  const open = async (text: string) => {
    try { go(`/geraete/${(await lookup(text)).id}`) } catch { go(`/geraete?q=${encodeURIComponent(text)}`) }
    setQ('')
  }

  // USB-Scanner tippen sehr schnell und enden mit Enter. Das klappt auf jeder Seite, ohne ein Feld anzuklicken.
  useEffect(() => {
    let buffer = ''
    let last = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search.current?.focus(); return }
      const target = e.target as Element
      if (e.ctrlKey || e.altKey || e.metaKey || target.closest('input,select,textarea,dialog')) return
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
  }, [])

  useEffect(() => { window.scrollTo(0, 0) }, [path])

  return (
    <div className="shell">
      <aside className="side">
        <Link href="/" className="brand"><img src="/icon.svg" alt="" />Lagerverwaltung</Link>
        <form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) open(q) }}>
          <label className="searchbox">
            <Icon of={Search} />
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen" aria-label="Suchen oder scannen" />
            <kbd>Strg K</kbd>
          </label>
        </form>
        <nav aria-label="Lager"><NavLinks items={NAV} /></nav>
        <nav aria-label="Verwaltung"><NavLinks items={manage} /></nav>
      </aside>
      <main className="page">
        <Switch>
          <Route path="/" component={Overview} />
          <Route path="/geraete" component={Devices} />
          <Route path="/geraete/:id">{({ id }) => <DevicePage key={id} id={id} />}</Route>
          <Route path="/artikel" component={Articles} />
          <Route path="/artikel/:id">{({ id }) => <ArticlePage key={id} id={id} />}</Route>
          <Route path="/lagerplaetze" component={Places} />
          <Route path="/lagerplaetze/:id">{({ id }) => <PlacePage key={id} id={id} />}</Route>
          <Route path="/empfaenger" component={Recipients} />
          <Route path="/empfaenger/:id">{({ id }) => <RecipientPage key={id} id={id} />}</Route>
          <Route path="/buchungen" component={History} />
          <Route path="/etiketten" component={Labels} />
          <Route path="/scannen" component={Scan} />
          <Route path="/benutzer">{user.role === 'admin' ? <Users me={user} /> : <Redirect to="/" />}</Route>
          <Route path="/einstellungen"><Settings user={user} onLogout={onLogout} /></Route>
          <Route path="/mehr"><nav className="more-menu" aria-label="Mehr"><NavLinks items={[...NAV.slice(3), ...manage]} /></nav></Route>
          <Route path="/d/:number">{({ number }) => <OpenNumber number={decodeURIComponent(number)} />}</Route>
          <Route><Note>Diese Seite gibt es nicht.</Note></Route>
        </Switch>
      </main>
      <nav className="bottom" aria-label="Hauptmenü">
        <NavLinks items={NAV.slice(0, 2)} />
        <Link href="/scannen" className="scan-button" aria-label="Scannen"><ScanLine size={24} strokeWidth={1.5} /></Link>
        <NavLinks items={[NAV[2], ['/mehr', 'Mehr', Menu]]} />
      </nav>
    </div>
  )
}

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

  if (error) return <div className="offline"><UpdateNotice /><h1>Keine Verbindung</h1><p>{error}</p><div className="actions"><button className="primary" onClick={start}>Erneut versuchen</button><button onClick={() => { setError(''); setUser(null) }}>Zur Anmeldung</button></div></div>
  if (user === undefined) return null
  return <>{user ? <Shell user={user} onLogout={logout} /> : <Login onDone={setUser} />}<UpdateNotice /><Toasts /></>
}
