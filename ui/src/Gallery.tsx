import { Camera, Trash2 } from 'lucide-react'
import { ChangeEvent, useRef, useState } from 'react'
import { api, changed, shrink, useApi } from './api'
import { useWarehouse } from './prefs'
import { Dialog, Icon, Photo, toast } from './ui'

/** Fotos eines Artikels oder Geräts. owner ist zum Beispiel "devices/5". */
export function Gallery({ owner }: { owner: string }) {
  const { canEdit } = useWarehouse()
  const { data } = useApi<number[]>(`~/${owner}/photos/`)
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    setBusy(true)
    for (const file of files) {
      try { await api('POST', `~/${owner}/photos/`, { photo: await shrink(file) }) } catch (error) { toast((error as Error).message) }
    }
    setBusy(false); changed()
  }
  if (!data || (!data.length && !canEdit)) return null
  return (
    <div className="gallery">
      {[...data].reverse().map((id) => <button key={id} className="shot" onClick={() => setOpen(id)} aria-label="Foto vergrößern"><Photo id={id} /></button>)}
      {canEdit && <button className={data.length ? 'shot add' : 'first'} disabled={busy} onClick={() => input.current!.click()}><Icon of={Camera} />{busy ? 'Lädt' : 'Foto hinzufügen'}</button>}
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={add} />
      {open !== null && (
        <Dialog title="Foto" wide onClose={() => setOpen(null)}>
          <Photo id={open} size="full" />
          {canEdit && <div className="submit"><button onClick={async () => { await api('DELETE', `~/photos/${open}/`); setOpen(null); changed() }}><Icon of={Trash2} />Foto löschen</button></div>}
        </Dialog>
      )}
    </div>
  )
}
