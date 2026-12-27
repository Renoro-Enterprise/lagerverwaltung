import { ImagePlus, Trash2 } from 'lucide-react'
import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { api, ApiError, Article, changed, Identified, Page, Place, query, shrink, Spec, useApi } from '../api'
import { Finder, useCamera } from '../camera'
import { useWarehouse } from '../prefs'
import { Choice, Field, Head, Icon, Note, PlacePick, Tabs, toast } from '../ui'

type Draft = {
  key: number; photo: string; name: string; quantity: string; error?: string; owner?: string
  category: string; specs: Spec[]; reading: 'next' | 'wait' | 'done'; note?: string
  auto?: string // der Name, den der Server vorgeschlagen hat
}
type What = 'device' | 'material'
let keys = 0

function Viewfinder({ onShot }: { onShot(photo: string): void }) {
  const camera = useCamera()
  const [flash, setFlash] = useState(0)
  return (
    <Finder camera={camera}>
      {flash > 0 && <span key={flash} className="flash" />}
      <button type="button" className="shutter" aria-label="Foto aufnehmen" disabled={camera.state !== 'on'}
        onClick={async () => { const photo = await shrink(camera.video.current!); setFlash((n) => n + 1); onShot(photo) }} />
    </Finder>
  )
}

/** Liest ein Foto nach dem anderen. So bleibt der Server frei für alle anderen. */
function useReader(drafts: Draft[], change: (key: number, part: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => void) {
  const [off, setOff] = useState(false)
  const next = off ? undefined : drafts.find((d) => d.reading === 'next')
  const { key, photo } = next ?? {}
  useEffect(() => {
    if (key === undefined) return
    let gone = false
    api<Identified>('POST', '~/identify/', { photo }).then((r) => {
      if (gone) return
      const again = !r.found && r.wait > 0
      change(key, (d) => ({
        name: d.name && d.name !== d.auto ? d.name : r.name, auto: r.name, category: r.category, specs: r.specs, reading: again ? 'wait' : 'done',
        note: r.found ? undefined : again ? 'Wird gleich nachgeschlagen'
          : !r.name ? 'Keine Modellnummer erkannt. Tippe den Namen ein oder fotografiere das Etikett näher.'
          : r.limited ? 'Nachschlagen geht gerade nicht. Bitte die Nummer prüfen.' : 'Nummer im Internet nicht gefunden. Bitte prüfen.',
      }))
      if (again) setTimeout(() => change(key, (d) => (d.reading === 'wait' ? { reading: 'next' } : {})), r.wait * 1000)
    }, (e) => {
      if (gone) return
      // Ältere Server und solche ohne Texterkennung: Dann tippt man die Namen wie bisher.
      if (e instanceof ApiError && e.status === 404) setOff(true)
      else change(key, { reading: 'done', note: 'Das Foto ließ sich nicht lesen. Tippe den Namen ein.' })
    })
    return () => { gone = true }
  }, [key, photo, change])
  return off
}

/** Viele Fotos hintereinander: Jedes wird ein Eintrag. Die Modellnummer auf dem Foto füllt ihn aus. */
export function Capture() {
  const warehouse = useWarehouse()
  const home = warehouse.mode === 'home'
  const [, go] = useLocation()
  const [search] = useSearchParams()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [what, setWhat] = useState<What>(home ? 'material' : 'device')
  const [place, setPlace] = useState<Choice | null>(null)
  const [placeError, setPlaceError] = useState('')
  const [busy, setBusy] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const { data: given } = useApi<Place>(search.get('ort') ? `~/locations/${search.get('ort')}/` : null)
  useEffect(() => { if (given) setPlace({ id: given.id, label: given.label }) }, [given])

  const add = (photo: string) => setDrafts((old) => [...old, { key: ++keys, photo, name: '', quantity: '1', category: '', specs: [], reading: 'next' }])
  const change = useCallback((key: number, part: Partial<Draft> | ((d: Draft) => Partial<Draft>)) =>
    setDrafts((old) => old.map((d) => (d.key === key ? { ...d, ...(typeof part === 'function' ? part(d) : part) } : d))), [])
  const off = useReader(drafts, change)
  const waiting = !off && drafts.some((d) => d.reading !== 'done' && (!d.name.trim() || d.name === d.auto))
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])]
    e.target.value = ''
    for (const file of list) await shrink(file).then(add, () => toast(`${file.name} lässt sich nicht lesen`))
  }

  const save = async (draft: Draft) => {
    const name = draft.name.trim()
    let owner = draft.owner
    const about = { name, category: draft.category, ...(draft.specs.length && { specs: draft.specs }) }
    const known = owner ? undefined : (await api<Page<Article>>('GET', `~/articles/${query({ q: name, kind: what, size: 500 })}`))
      .results.find((a) => a.name.toLowerCase() === name.toLowerCase())
    if (owner) { /* schon angelegt, nur das Foto kam nicht an */ }
    else if (what === 'device') {
      const article = known ?? await api<Article>('POST', '~/articles/', { ...about, kind: 'device' })
      const { number } = await api('GET', '~/devices/next_number/')
      owner = `devices/${(await api('POST', '~/devices/', { article: article.id, inventory_number: number, location: place!.id })).id}`
    } else if (known) {
      // Noch einmal dasselbe: Dann wächst die Menge, statt dass ein zweiter Eintrag entsteht.
      const quantity = Number(draft.quantity) || 0
      if (quantity && place) await api('POST', '~/bookings/', { kind: 'receipt', article: known.id, quantity, target: place.id })
      else if (quantity) await api('PATCH', `~/articles/${known.id}/`, { quantity: known.stock + quantity })
      owner = `articles/${known.id}`
    } else {
      owner = `articles/${(await api('POST', '~/articles/', {
        ...about, kind: 'material', quantity: Number(draft.quantity) || 0, ...(place && { location: place.id }),
      })).id}`
    }
    change(draft.key, { owner })
    await api('POST', `~/${owner}/photos/`, { photo: draft.photo })
  }

  const saveAll = async () => {
    if (!home && !place) { setPlaceError('Bitte einen Ort wählen.'); return }
    setBusy(true)
    let saved = 0
    for (const draft of drafts) {
      if (!draft.name.trim()) { change(draft.key, { error: 'Bitte einen Namen eingeben.' }); continue }
      try {
        await save(draft); saved++
        setDrafts((old) => old.filter((d) => d.key !== draft.key))
      } catch (e) {
        if (!(e instanceof ApiError)) throw e
        change(draft.key, { error: e.message })
      }
    }
    setBusy(false); changed()
    if (saved) toast(saved === 1 ? '1 Eintrag gespeichert' : `${saved} Einträge gespeichert`)
    if (saved === drafts.length) go('/', { replace: true })
  }

  return (
    <>
      <Head title="Fotografieren">
        <button onClick={() => files.current!.click()}><Icon of={ImagePlus} />Bilder auswählen</button>
        <input ref={files} type="file" accept="image/*" multiple hidden onChange={choose} />
      </Head>
      <div className="capture">
        <Viewfinder onShot={add} />
        <div>
          <div className="capture-options">
            {!home && <Field label="Das sind"><Tabs label="Art" value={what} onChange={setWhat} options={[['device', 'Geräte'], ['material', 'Material']]} /></Field>}
            {warehouse.use_places && <PlacePick label="Ort für alle" value={place} onChange={(p) => { setPlace(p); setPlaceError('') }} error={placeError} />}
          </div>
          {drafts.length ? (
            <>
              <ul className="drafts">
                {drafts.map((d) => (
                  <li key={d.key}>
                    <img src={d.photo} alt="" />
                    <div className="field">
                      <Field label="Name" error={d.error}><input value={d.name} maxLength={120} placeholder={!off && d.reading !== 'done' ? 'Wird gelesen' : ''} onChange={(e) => change(d.key, { name: e.target.value, error: undefined })} /></Field>
                      {(d.category || d.specs.length > 0) && <p className="read">{[d.category, ...d.specs.map((s) => s.value)].filter(Boolean).join(' · ')}</p>}
                      {!off && d.note && <p className="read bad">{d.note}</p>}
                    </div>
                    {what === 'material' && <Field label="Anzahl"><input type="number" inputMode="numeric" min="0" value={d.quantity} onChange={(e) => change(d.key, { quantity: e.target.value })} /></Field>}
                    <button className="icon" aria-label="Foto verwerfen" onClick={() => setDrafts(drafts.filter((x) => x.key !== d.key))}><Icon of={Trash2} /></button>
                  </li>
                ))}
              </ul>
              <button className="primary wide-button" disabled={busy || waiting} onClick={saveAll}>{busy ? 'Wird gespeichert' : waiting ? 'Fotos werden gelesen' : drafts.length === 1 ? 'Eintrag speichern' : `Alle ${drafts.length} speichern`}</button>
            </>
          ) : <Note>Fotografiere das Etikett mit der Modellnummer möglichst nah. Name und technische Daten füllen sich dann von selbst, und du speicherst alles auf einmal.</Note>}
        </div>
      </div>
    </>
  )
}
