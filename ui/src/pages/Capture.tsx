import { ImagePlus, Trash2 } from 'lucide-react'
import { ChangeEvent, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { api, ApiError, Article, changed, Page, Place, query, shrink, useApi } from '../api'
import { Finder, useCamera } from '../camera'
import { useWarehouse } from '../prefs'
import { Choice, Field, Head, Icon, Note, PlacePick, Tabs, toast } from '../ui'

type Draft = { key: number; photo: string; name: string; quantity: string; error?: string; owner?: string }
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

/** Viele Fotos hintereinander: Jedes wird ein Eintrag, man tippt nur noch den Namen. */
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

  const add = (photo: string) => setDrafts((old) => [...old, { key: ++keys, photo, name: '', quantity: '1' }])
  const change = (key: number, part: Partial<Draft>) => setDrafts((old) => old.map((d) => (d.key === key ? { ...d, ...part } : d)))
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])]
    e.target.value = ''
    for (const file of list) await shrink(file).then(add, () => toast(`${file.name} lässt sich nicht lesen`))
  }

  const save = async (draft: Draft) => {
    const name = draft.name.trim()
    let owner = draft.owner
    if (owner) { /* schon angelegt, nur das Foto kam nicht an */ }
    else if (what === 'device') {
      const found = await api<Page<Article>>('GET', `~/articles/${query({ q: name, kind: 'device', size: 500 })}`)
      const article: Article = found.results.find((a) => a.name.toLowerCase() === name.toLowerCase()) ?? await api<Article>('POST', '~/articles/', { name, kind: 'device' })
      const { number } = await api('GET', '~/devices/next_number/')
      owner = `devices/${(await api('POST', '~/devices/', { article: article.id, inventory_number: number, location: place!.id })).id}`
    } else {
      owner = `articles/${(await api('POST', '~/articles/', {
        name, kind: 'material', quantity: Number(draft.quantity) || 0, ...(place && { location: place.id }),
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
                    <Field label="Name" error={d.error}><input value={d.name} maxLength={120} onChange={(e) => change(d.key, { name: e.target.value, error: undefined })} /></Field>
                    {what === 'material' && <Field label="Anzahl"><input type="number" inputMode="numeric" min="0" value={d.quantity} onChange={(e) => change(d.key, { quantity: e.target.value })} /></Field>}
                    <button className="icon" aria-label="Foto verwerfen" onClick={() => setDrafts(drafts.filter((x) => x.key !== d.key))}><Icon of={Trash2} /></button>
                  </li>
                ))}
              </ul>
              <button className="primary wide-button" disabled={busy} onClick={saveAll}>{busy ? 'Wird gespeichert' : drafts.length === 1 ? 'Eintrag speichern' : `Alle ${drafts.length} speichern`}</button>
            </>
          ) : <Note>Mach ein Foto nach dem anderen. Hier gibst du danach die Namen ein und speicherst alles auf einmal.</Note>}
        </div>
      </div>
    </>
  )
}
