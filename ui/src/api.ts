import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './platform'

export type Status = 'in_stock' | 'issued' | 'defect' | 'retired'
export type Kind = 'receipt' | 'issue' | 'return' | 'move' | 'correction'
export type Mode = 'company' | 'home'
export type Role = 'admin' | 'member' | 'viewer'
export type User = {
  id: number; username: string; first_name: string; last_name: string
  role: 'admin' | 'technician'; is_active: boolean; two_factor: boolean
}
export type CustomField = { key: string; label: string; type: 'text' | 'number' | 'date' }
export type Warehouse = {
  id: number; name: string; mode: Mode; role: Role; team: number | null; team_name: string
  use_places: boolean; use_labels: boolean; use_recipients: boolean; use_history: boolean
  number_prefix: string; number_digits: number; warranty_days: number
  categories: string[]; custom_fields: CustomField[]
}
export type Extra = Record<string, string>
export type Spec = { label: string; value: string }
export type Identified = { found: boolean; name: string; category: string; specs: Spec[]; wait: number; limited: boolean }
export type Device = {
  id: number; article: number; article_name: string; category: string; inventory_number: string
  serial_number: string; status: Status; location: number | null; location_label: string
  recipient: number | null; recipient_name: string; purchased_on: string | null; warranty_until: string | null
  note: string; extra: Extra; specs?: Spec[]; photo: number | null
}
export type Article = {
  id: number; name: string; category: string; kind: 'device' | 'material'; min_stock: number; stock: number
  note: string; extra: Extra; specs?: Spec[]; photo: number | null
  places: { location: number; label: string; quantity: number }[]
  lent: { recipient: number; name: string; quantity: number }[]
}
export type PlaceKind = 'site' | 'room' | 'shelf' | 'compartment' | 'box' | 'none'
export type Place = { id: number; parent: number | null; kind: PlaceKind; name: string; label: string }
export type TreePlace = Place & {
  devices: { id: number; number: string; name: string; category: string; status: Status; photo: number | null }[]
  materials: { id: number; name: string; category: string; quantity: number; photo: number | null }[]
}
export type Recipient = {
  id: number; kind: 'employee' | 'customer' | 'project' | 'person'; name: string; devices: number
  materials?: { id: number; name: string; quantity: number }[]
}
export type Booking = {
  id: number; created_at: string; username: string; kind: Kind; article: number; article_name: string
  device: number | null; inventory_number: string; quantity: number; source_label: string; target_label: string
  recipient_name: string; status: Status | ''; note: string
}
export type Page<T> = { count: number; next: string | null; results: T[] }

export const STATUS: Record<Status, string> = {
  in_stock: 'auf Lager', issued: 'ausgegeben', defect: 'defekt', retired: 'ausgemustert',
}
export const KIND: Record<Kind, string> = {
  receipt: 'Wareneingang', issue: 'Ausgabe', return: 'Rückgabe', move: 'Umlagerung', correction: 'Korrektur',
}
export const HOME_KIND: Record<Kind, string> = {
  receipt: 'Eingetragen', issue: 'Verliehen', return: 'Zurück', move: 'Umgeräumt', correction: 'Anzahl geändert',
}
export const RECIPIENT = { employee: 'Mitarbeiter', customer: 'Kunde', project: 'Projekt' }
export const PLACE: Record<Exclude<PlaceKind, 'none'>, string> = {
  site: 'Standort', room: 'Raum', shelf: 'Regal', compartment: 'Fach', box: 'Kiste',
}
export const ROLE: Record<Role, string> = { admin: 'Verwalten', member: 'Buchen', viewer: 'Nur ansehen' }

/** Pfade mit ~ gehören zum gerade geöffneten Lager. */
let current = 0
export const openWarehouse = (id: number) => { current = id }
const full = (path: string) => (path.startsWith('~') ? `/w/${current}${path.slice(1)}` : path)

export type Errors = Record<string, string>

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Errors = {}, public data: any = null) {
    super(message)
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let reply
  try {
    reply = await send(method, full(path), body)
  } catch {
    throw new ApiError(0, 'Der Server ist nicht erreichbar. Prüfe die Verbindung.')
  }
  const { status, data } = reply
  if (status >= 200 && status < 300) return data
  if (status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('signedout'))
  const fields: Errors = {}
  if (status === 400 && data && typeof data === 'object')
    for (const [key, value] of Object.entries(data)) fields[key] = [value].flat(2).join(' ')
  const message = (status !== 404 || path.startsWith('~/lookup')) && data?.detail || fields.__all__ || fields[0]
    || (status === 404 && path === '/warehouses/' ? 'Der Server läuft noch mit einer älteren Version. Sobald er aktualisiert ist, geht es hier weiter.'
      : status === 404 ? 'Diesen Eintrag gibt es nicht.' : status === 400 ? 'Bitte die markierten Felder prüfen.' : `Der Server meldet einen Fehler (${status}).`)
  throw new ApiError(status, message, fields, data)
}

/** Lädt Daten und lädt sie nach jeder Buchung oder Änderung neu. */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ path?: string | null; data?: T; error?: string }>({})
  const latest = useRef(path)
  latest.current = path
  const load = useCallback(() => {
    if (path === null) return
    api<T>('GET', path).then(
      (data) => latest.current === path && set({ path, data }),
      (error) => latest.current === path && set((old) => ({ path, data: old.path === path ? old.data : undefined, error: error.message })),
    )
  }, [path])
  useEffect(() => {
    load()
    window.addEventListener('changed', load)
    return () => window.removeEventListener('changed', load)
  }, [load])
  // Beim Suchen bleiben die alten Zeilen stehen, bis die neuen da sind.
  return { data: state.data, error: state.error, reload: load, fresh: state.path === path }
}

export const changed = () => window.dispatchEvent(new Event('changed'))

export const query = (params: Record<string, string | number | null | undefined>) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, String(value))
  return search.size ? `?${search}` : ''
}

export const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
export const moment = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })

const photos = new Map<string, Promise<string>>()
/** Fotos ändern sich nie, deshalb reicht einmal laden. Fehlschläge werden später noch einmal versucht. */
export function loadPhoto(id: number, size: 'thumb' | 'full' = 'thumb') {
  const path = full(`~/photos/${id}/?size=${size}`)
  let photo = photos.get(path)
  if (!photo) {
    if (photos.size > 400) photos.delete(photos.keys().next().value!)
    photo = api<{ url: string }>('GET', path).then((r) => r.url)
    photo.catch(() => photos.delete(path))
    photos.set(path, photo)
  }
  return photo
}

/** Verkleinert schon in der App. Für kleine Schrift auf Etiketten bleiben 2400 Pixel übrig. */
export async function shrink(source: Blob | HTMLVideoElement): Promise<string> {
  const image = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source
  const [w, h] = image instanceof HTMLVideoElement ? [image.videoWidth, image.videoHeight] : [image.width, image.height]
  const scale = Math.min(1, 2400 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** "Lager / Regal A / 1" legt an, was davon noch fehlt, und gibt den letzten Ort zurück. */
export async function makePlace(text: string): Promise<Place> {
  const kinds: PlaceKind[] = ['room', 'shelf', 'compartment', 'box']
  const names = text.split('/').map((s) => s.trim()).filter(Boolean)
  let place: Place | undefined
  for (const [level, name] of names.entries()) {
    const label: string = place ? `${place.label} / ${name}` : name
    const found: Page<Place> = await api('GET', `~/locations/${query({ q: name, size: 500 })}`)
    place = found.results.find((p) => p.label.toLowerCase() === label.toLowerCase())
      ?? await api('POST', '~/locations/', { name, parent: place?.id ?? null, kind: kinds[Math.min(level, 3)] })
  }
  return place!
}
