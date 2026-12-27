import { useCallback, useEffect, useRef, useState } from 'react'
import { send } from './platform'

export type Status = 'in_stock' | 'issued' | 'defect' | 'retired'
export type Kind = 'receipt' | 'issue' | 'return' | 'move' | 'correction'
export type User = {
  id: number; username: string; first_name: string; last_name: string
  role: 'admin' | 'technician'; is_active: boolean; two_factor: boolean
}
export type Device = {
  id: number; article: number; article_name: string; category: string; inventory_number: string
  serial_number: string; status: Status; location: number | null; location_label: string
  recipient: number | null; recipient_name: string; purchased_on: string | null; warranty_until: string | null
}
export type Article = {
  id: number; name: string; category: string; kind: 'device' | 'material'; min_stock: number; stock: number
  places?: { location: number; label: string; quantity: number }[]
}
export type Place = { id: number; room: string; shelf: string; compartment: string; label: string }
export type Recipient = { id: number; kind: 'employee' | 'customer' | 'project'; name: string; devices: number }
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
export const RECIPIENT = { employee: 'Mitarbeiter', customer: 'Kunde', project: 'Projekt' }

export type Errors = Record<string, string>

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Errors = {}, public data: any = null) {
    super(message)
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let reply
  try {
    reply = await send(method, path, body)
  } catch {
    throw new ApiError(0, 'Der Server ist nicht erreichbar. Prüfe die Verbindung.')
  }
  const { status, data } = reply
  if (status >= 200 && status < 300) return data
  if (status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('signedout'))
  const fields: Errors = {}
  if (status === 400 && data && typeof data === 'object')
    for (const [key, value] of Object.entries(data)) fields[key] = [value].flat(2).join(' ')
  const message = (status !== 404 || path.startsWith('/lookup')) && data?.detail || fields.__all__ || fields[0]
    || (status === 404 ? 'Diesen Eintrag gibt es nicht.' : status === 400 ? 'Bitte die markierten Felder prüfen.' : `Der Server meldet einen Fehler (${status}).`)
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
