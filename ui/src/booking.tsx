import { useState } from 'react'
import { api, Article, changed, Device, Kind, KIND, Status, useApi } from './api'
import { Choice, Dialog, Field, Form, newPlace, Pick, placeText, Tabs, toast } from './ui'

const newPerson = (name: string) => ({ name, kind: 'employee' })
const personText = (r: any) => r.name

export function DeviceBooking({ device, kind, onClose }: { device: Device; kind: Kind; onClose(): void }) {
  const [target, setTarget] = useState<Choice | null>(null)
  const [recipient, setRecipient] = useState<Choice | null>(null)
  const [status, setStatus] = useState<Status>(kind === 'correction' && device.status === 'in_stock' ? 'defect' : 'in_stock')
  const [note, setNote] = useState('')
  const states: [Status, string][] = kind === 'return'
    ? [['in_stock', 'In Ordnung'], ['defect', 'Defekt']]
    : [['in_stock', 'Auf Lager'], ['defect', 'Defekt'], ['retired', 'Ausgemustert']]
  const asksStatus = kind === 'return' || kind === 'correction'
  const asksPlace = kind === 'return' || kind === 'move' || (kind === 'correction' && status !== 'retired')
  return (
    <Dialog title={`${KIND[kind]}: ${device.inventory_number}`} onClose={onClose}>
      <Form action={`${KIND[kind]} buchen`} onSubmit={async () => {
        await api('POST', '/bookings/', {
          kind, device: device.id, note, ...(asksStatus && { status }),
          ...(asksPlace && target && { target: target.id }), ...(kind === 'issue' && { recipient: recipient?.id }),
        })
        toast(`${KIND[kind]} gebucht: ${device.inventory_number}`); changed(); onClose()
      }}>
        {(errors) => (
          <>
            {errors.device && <p className="note bad">{errors.device}</p>}
            {kind === 'issue' && <Pick label="Empfänger" path="/recipients/" text={personText} create={newPerson}
              value={recipient} onChange={setRecipient} error={errors.recipient} />}
            {asksStatus && <Field label="Zustand" error={errors.status}><Tabs label="Zustand" value={status} options={states} onChange={setStatus} /></Field>}
            {asksPlace && <Pick label={kind === 'correction' ? 'Lagerplatz (leer lassen, wenn unverändert)' : 'Lagerplatz'}
              path="/locations/" text={placeText} create={newPlace} value={target} onChange={setTarget} error={errors.target} />}
            <Field label="Notiz" error={errors.note}><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}

export function MaterialBooking({ article, kind, onClose }: { article: Article; kind: Kind; onClose(): void }) {
  const { data } = useApi<Article>(`/articles/${article.id}/`)
  const places = data?.places ?? []
  const [quantity, setQuantity] = useState('1')
  const [source, setSource] = useState('')
  const [target, setTarget] = useState<Choice | null>(null)
  const [recipient, setRecipient] = useState<Choice | null>(null)
  const [less, setLess] = useState<'less' | 'more'>('less')
  const [note, setNote] = useState('')
  const takes = kind === 'issue' || kind === 'move' || (kind === 'correction' && less === 'less')
  const puts = kind === 'receipt' || kind === 'return' || kind === 'move' || (kind === 'correction' && less === 'more')
  const from = source || (places.length === 1 ? String(places[0].location) : '')
  return (
    <Dialog title={`${KIND[kind]}: ${article.name}`} onClose={onClose}>
      <Form action={`${KIND[kind]} buchen`} onSubmit={async () => {
        await api('POST', '/bookings/', {
          kind, article: article.id, quantity: Number(quantity) || 0, note,
          ...(takes && from && { source: Number(from) }), ...(puts && target && { target: target.id }),
          ...((kind === 'issue' || kind === 'return') && recipient && { recipient: recipient.id }),
        })
        toast(`${KIND[kind]} gebucht: ${quantity} × ${article.name}`); changed(); onClose()
      }}>
        {(errors) => (
          <>
            {kind === 'correction' && <Field label="Gezählt wurde"><Tabs label="Richtung" value={less}
              options={[['less', 'Weniger als gebucht'], ['more', 'Mehr als gebucht']]} onChange={setLess} /></Field>}
            <Field label={kind === 'correction' ? 'Unterschied' : 'Menge'} error={errors.quantity}>
              <input type="number" inputMode="numeric" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
            {takes && <Field label="Von" error={errors.source || (kind === 'correction' ? errors.target : '')}>
              <select value={from} onChange={(e) => setSource(e.target.value)}>
                <option value="">{places.length ? 'Lagerplatz wählen' : 'Kein Bestand vorhanden'}</option>
                {places.map((p) => <option key={p.location} value={p.location}>{p.label} ({p.quantity} Stück)</option>)}
              </select>
            </Field>}
            {puts && <Pick label={kind === 'move' ? 'Nach' : 'Lagerplatz'} path="/locations/" text={placeText} create={newPlace}
              value={target} onChange={setTarget} error={errors.target} />}
            {(kind === 'issue' || kind === 'return') && <Pick label={kind === 'issue' ? 'Empfänger' : 'Zurück von'} path="/recipients/"
              text={personText} create={newPerson} value={recipient} onChange={setRecipient} error={errors.recipient} />}
            <Field label="Notiz" error={errors.note}><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
          </>
        )}
      </Form>
    </Dialog>
  )
}
