import { invoke, isTauri } from '@tauri-apps/api/core'

declare const __APP_VERSION__: string
export const VERSION = __APP_VERSION__
export const RELEASES = 'https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download'
export const DEFAULT_SERVER = 'https://lager.renoro.de'

export type Reply = { status: number; data: any }

export const isApp = isTauri()
export const isAndroid = isApp && /android/i.test(navigator.userAgent)

const cookie = (name: string) =>
  document.cookie.split('; ').find((c) => c.startsWith(name + '='))?.slice(name.length + 1) ?? ''

export const getServer = async () => (isApp ? invoke<string>('get_server') : location.origin)

/** Unverschlüsselt nur zum eigenen Rechner, sonst liefe das Passwort offen durchs Netz. Rust prüft dasselbe noch einmal. */
export function checkServer(text: string) {
  const url = new URL(text.includes('://') ? text : `https://${text}`)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname))
    throw new Error('Die Adresse muss mit https:// beginnen.')
  return url.origin
}

export const setServer = (url: string) => invoke<void>('set_server', { url })
export const checkUpdate = () => invoke<string | null>('check_update')
export const installUpdate = () => invoke<void>('install_update')
export const toggleFullscreen = () => invoke<void>('fullscreen')
export const quit = () => invoke<void>('quit')

export async function send(method: string, path: string, body?: unknown): Promise<Reply> {
  // In den Apps hält der Rust-Teil das Token, diese Seite sieht es nie.
  if (isApp) return invoke<Reply>('request', { method, path, body: body ?? (method === 'GET' ? null : {}) })

  const reply = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': cookie('csrftoken') },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await reply.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { /* Fehlerseite statt JSON */ }
  return { status: reply.status, data }
}
