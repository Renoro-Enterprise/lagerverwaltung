import { LucideIcon, Search, X } from 'lucide-react'
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'wouter'
import { api, ApiError, Errors, Page, query, Status, STATUS, useApi } from './api'

export const Icon = ({ of: Of }: { of: LucideIcon }) => <Of size={18} strokeWidth={1.5} aria-hidden />

/** Das Etikett: so steht jede Inventarnummer überall in der App, wie auf dem Gerät selbst. */
export const Tape = ({ children, big }: { children: ReactNode; big?: boolean }) => (
  <span className={big ? 'tape big' : 'tape'}>{children}</span>
)

export const State = ({ of }: { of: Status }) => <span className={`state ${of}`}>{STATUS[of]}</span>

export function Head({ title, children, back }: { title: ReactNode; children?: ReactNode; back?: [string, string] }) {
  return (
    <div className="head">
      <div>
        {back && <Link href={back[0]} className="back">{back[1]}</Link>}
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

export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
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
    <dialog ref={ref} tabIndex={-1} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }}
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
  error?: string; params?: Record<string, string>; create?: (name: string) => object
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
        const made = await api('POST', path, create!(name))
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

export const placeText = (p: any) => p.label
/** "Lager / A / 1" wird zu Raum, Regal und Fach. */
export const newPlace = (name: string) => {
  const [room, shelf = '', ...rest] = name.split('/').map((s) => s.trim())
  return { room, shelf, compartment: rest.join(' / ') }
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
