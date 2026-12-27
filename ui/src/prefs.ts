import { createContext, useContext, useSyncExternalStore } from 'react'
import { Mode, Warehouse } from './api'

/** Aussehen und Verhalten auf diesem Gerät. Nichts davon geht zum Server. */
export type Prefs = {
  theme: 'auto' | 'light' | 'dark'
  accent: 'auto' | 'yellow' | 'blue' | 'green' | 'red' | 'grey'
  density: 'roomy' | 'compact'
  text: 'normal' | 'large'
  view: 'cards' | 'list'
  drawings: boolean
  start: string
  warehouse: number
  /** Seit wann es diese Einstellungen gibt. Ab 3 ist Dunkel die Vorgabe. */
  since: number
}

const DEFAULTS: Prefs = {
  theme: 'dark', accent: 'auto', density: 'roomy', text: 'normal', view: 'cards', drawings: true, start: '/', warehouse: 0, since: 3,
}

let prefs = DEFAULTS
try {
  const saved = JSON.parse(localStorage.getItem('prefs') ?? '{}')
  // Früher stand hier „auto“, ohne dass jemand es gewählt hatte.
  if (!saved.since && saved.theme === 'auto') delete saved.theme
  prefs = { ...DEFAULTS, ...saved, since: 3 }
} catch { /* dann eben die Vorgaben */ }
let mode: Mode = 'company'
const listeners = new Set<() => void>()

export function applyPrefs(next?: Mode) {
  if (next) mode = next
  const { theme, accent, density, text } = prefs
  Object.assign(document.documentElement.dataset, {
    theme, density, text, mode, accent: accent === 'auto' ? (mode === 'home' ? 'blue' : 'yellow') : accent,
  })
}

export function setPrefs(change: Partial<Prefs>) {
  prefs = { ...prefs, ...change }
  localStorage.setItem('prefs', JSON.stringify(prefs))
  applyPrefs()
  listeners.forEach((l) => l())
}

export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => prefs)

export const WarehouseContext = createContext<Warehouse>(null!)
export function useWarehouse() {
  const warehouse = useContext(WarehouseContext)
  return { ...warehouse, canEdit: warehouse.role !== 'viewer', canManage: warehouse.role === 'admin' }
}
