import { LucideIcon, Plus, Search, X } from 'lucide-react'
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'wouter'
import { ApiError, Errors, loadPhoto, makePlace, Page, query, Spec, Status, STATUS, useApi } from './api'

export const Icon = ({ of: Of }: { of: LucideIcon }) => <Of size={18} strokeWidth={1.5} aria-hidden />

/** Ein Stück Klebeband: So stehen Nummern und Orte überall in der App, wie im echten Lager. */
export const Tape = ({ children, big }: { children: ReactNode; big?: boolean }) => (
  <span className={big ? 'tape big' : 'tape'}>{children}</span>
)

export const State = ({ of }: { of: Status }) => <span className={`state ${of}`}>{STATUS[of]}</span>

export function Head({ title, children, back, chain }: { title: ReactNode; children?: ReactNode; back?: [string, string]; chain?: ReactNode }) {
  return (
    <div className="head">
      <div>
        {back && <Link href={back[0]} className="back">{back[1]}</Link>}
        {chain}
        <h1>{title}</h1>
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  )
}

export const Note = ({ children, bad }: { children: ReactNode; bad?: boolean }) => (
  <p className={bad ? 'note bad' : 'note'} role={bad ? 'alert' : undefined}>{children}</p>
)

export function SearchBox({ value, onChange, label = 'Suchen' }: { value: string; onChange(v: string): void; label?: string }) {
  return (
    <label className="searchbox">
      <Icon of={Search} />
      <input type="search" value={value} placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export function Tabs<T extends string>({ value, options, onChange, label }: {
  value: T; options: [NoInfer<T>, string][]; onChange(v: NoInfer<T>): void; label: string
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  )
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Am PC gleich ins erste Feld, am Handy soll nicht sofort die Tastatur aufgehen.
    if (matchMedia('(pointer: fine)').matches) dialog.querySelector<HTMLElement>('form input, form select')?.focus()
    else dialog.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : undefined} tabIndex={-1} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }}
      onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Schließen" onClick={onClose}><Icon of={X} /></button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  // Um eine Knopfgruppe darf kein label stehen, sonst löst ein Klick daneben den ersten Knopf aus.
  const Box = (children as { type?: unknown })?.type === Tabs ? 'div' : 'label'
  return (
    <Box className={error ? 'field wrong' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && !error && <small>{hint}</small>}
      {error && <small role="alert">{error}</small>}
    </Box>
  )
}

/** Formular mit Fehlern vom Server an den passenden Feldern. */
export function Form({ onSubmit, action, children, extra }: {
  onSubmit(): Promise<unknown>; action: string; children(errors: Errors): ReactNode; extra?: ReactNode
}) {
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setErrors({}); setMessage('')
    try {
      await onSubmit()
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      setErrors(error.fields); setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} noValidate>
      {children(errors)}
      {message && <Note bad>{message}</Note>}
      <div className="submit">
        <button className="primary" disabled={busy}>{action}</button>
        {extra}
      </div>
    </form>
  )
}

export type Choice = { id: number; label: string }

/** Auswahl mit Suche. Mit "create" kann man Fehlendes gleich anlegen. */
export function Pick({ label, path, text, value, onChange, error, params = {}, create }: {
  label: string; path: string; text(item: any): string; value: Choice | null; onChange(v: Choice | null): void
  error?: string; params?: Record<string, string>; create?: (name: string) => Promise<any>
}) {
  const [typed, setTyped] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [failed, setFailed] = useState('')
  const id = useId()
  const { data } = useApi<Page<any>>(open ? `${path}${query({ ...params, q: typed, size: 30 })}` : null)
  const items: Choice[] = (data?.results ?? []).map((item) => ({ id: item.id, label: text(item) }))
  const name = typed.trim()
  const canCreate = !!create && !!name && !items.some((i) => i.label.toLowerCase() === name.toLowerCase())
  const count = items.length + (canCreate ? 1 : 0)

  const choose = async (index: number) => {
    setFailed('')
    if (index < items.length) onChange(items[index])
    else if (canCreate) {
      try {
        const made = await create!(name)
        onChange({ id: made.id, label: text(made) })
      } catch (e) { setFailed((e as Error).message); return }
    } else return
    setOpen(false); setTyped('')
  }

  return (
    <Field label={label} error={error || failed}>
      <div className="pick">
        <input role="combobox" aria-expanded={open} aria-controls={id} autoComplete="off"
          aria-activedescendant={open && count ? `${id}-${at}` : undefined}
          value={open ? typed : value?.label ?? ''} placeholder={value?.label ?? 'Suchen oder auswählen'}
          onFocus={() => { setOpen(true); setTyped(''); setAt(0) }} onClick={() => setOpen(true)} onBlur={() => setOpen(false)}
          onChange={(e) => { setTyped(e.target.value); setAt(0); setOpen(true) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setAt((i) => Math.min(i + 1, count - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)) }
            if (e.key === 'Enter' && open) { e.preventDefault(); choose(at) }
            if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false) }
          }} />
        {open && data && (
          <ul id={id} role="listbox">
            {items.map((item, i) => (
              <li key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === at}
                onMouseDown={(e) => { e.preventDefault(); choose(i) }}>{item.label}</li>
            ))}
            {canCreate && (
              <li id={`${id}-${items.length}`} role="option" aria-selected={at === items.length}
                onMouseDown={(e) => { e.preventDefault(); choose(items.length) }}>„{name}“ neu anlegen</li>
            )}
            {!count && <li className="none">Nichts gefunden</li>}
          </ul>
        )}
      </div>
    </Field>
  )
}

/** Ort auswählen oder neu anlegen. Mit Schrägstrichen entstehen mehrere Ebenen auf einmal. */
export const PlacePick = (props: { label: string; value: Choice | null; onChange(v: Choice | null): void; error?: string }) => (
  <Pick {...props} path="~/locations/" text={(p) => p.label} create={makePlace} />
)

export function Photo({ id, size = 'thumb', alt = '' }: { id: number; size?: 'thumb' | 'full'; alt?: string }) {
  const [url, setUrl] = useState('')
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let alive = true
    setUrl('')
    // Erst laden, wenn das Bild fast zu sehen ist.
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      watch.disconnect()
      loadPhoto(id, size).then((u) => alive && setUrl(u), () => {})
    }, { rootMargin: '300px' })
    watch.observe(box.current!)
    return () => { alive = false; watch.disconnect() }
  }, [id, size])
  return <span ref={box} className="photo">{url && <img src={url} alt={alt} />}</span>
}

export function Switch({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <label className="switch">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** Eigene Felder, die der Verwalter des Lagers angelegt hat. */
export function ExtraFields({ fields, value, onChange }: { fields: { key: string; label: string; type: string }[]; value: Record<string, string>; onChange(v: Record<string, string>): void }) {
  return fields.map((f) => (
    <Field key={f.key} label={f.label}>
      <input type={f.type} value={value[f.key] ?? ''} maxLength={500} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })} />
    </Field>
  ))
}

/** Technische Daten wie Speicher und Takt. Leere Zeilen fallen beim Speichern weg. */
export function SpecFields({ value, onChange }: { value: Spec[]; onChange(v: Spec[]): void }) {
  const set = (at: number, part: Partial<Spec>) => onChange(value.map((s, i) => (i === at ? { ...s, ...part } : s)))
  return (
    <fieldset className="specs">
      <legend>Technische Daten</legend>
      {value.map((s, i) => (
        <div key={i}>
          <input aria-label="Bezeichnung" placeholder="Bezeichnung" value={s.label} maxLength={40} onChange={(e) => set(i, { label: e.target.value })} />
          <input aria-label={s.label || 'Wert'} placeholder="Wert" value={s.value} maxLength={120} onChange={(e) => set(i, { value: e.target.value })} />
          <button type="button" className="icon" aria-label="Angabe entfernen" onClick={() => onChange(value.filter((_, x) => x !== i))}><Icon of={X} /></button>
        </div>
      ))}
      {value.length < 20 && <button type="button" onClick={() => onChange([...value, { label: '', value: '' }])}><Icon of={Plus} />Angabe hinzufügen</button>}
    </fieldset>
  )
}
export const filled = (specs: Spec[]) => specs.filter((s) => s.label.trim() && s.value.trim())

export function SpecList({ specs }: { specs?: Spec[] }) {
  if (!specs?.length) return null
  return <section className="narrow data"><h2>Technische Daten</h2><dl>{specs.map((s, i) => [<dt key={i}>{s.label}</dt>, <dd key={`${i}-`}>{s.value}</dd>])}</dl></section>
}

let show: (text: string) => void = () => {}
export const toast = (text: string) => show(text)
export function Toasts() {
  const [text, setText] = useState('')
  useEffect(() => { show = setText }, [])
  useEffect(() => {
    if (!text) return
    const timer = setTimeout(() => setText(''), 4000)
    return () => clearTimeout(timer)
  }, [text])
  return <div className="toasts" role="status">{text && <div key={text}>{text}</div>}</div>
}
