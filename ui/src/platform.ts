import { invoke, isTauri } from '@tauri-apps/api/core'

declare const __APP_VERSION__: string
export const VERSION = __APP_VERSION__
export const DEFAULT_SERVER = 'https://lager.renoro.de'

export type Reply = { status: number; data: any }

export const isApp = isTauri()
export const isAndroid = isApp && /android/i.test(navigator.userAgent)

export const getServer = async () => (isApp ? invoke<string>('get_server') : location.origin)

/** Unverschlüsselt nur zum eigenen Rechner, sonst liefe das Passwort offen durchs Netz. Rust prüft dasselbe noch einmal. */
export function checkServer(text: string) {
  const url = new URL(text.includes('://') ? text : `https://${text}`)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname))
    throw new Error('Die Adresse muss mit https:// beginnen.')
  return url.origin
}

export const setServer = async (url: string) => { if (isApp) await invoke<void>('set_server', { url }) }
export type News = { version: string | null; changes: string; notices: { id: string; title: string; text: string; date: string }[] }
export const checkNews = (): Promise<News> => (isApp ? invoke<News>('check_update')
  : import.meta.env.DEV ? fetch('/news.json').then((r) => r.json()) : Promise.reject(new Error('Nur in der App')))
export const attention = async () => { if (isApp) await invoke<void>('attention') }
export const installUpdate = () => invoke<void>('install_update')
export const toggleFullscreen = () => invoke<void>('fullscreen')
export const quit = () => invoke<void>('quit')

export const deviceName = isAndroid ? 'Android-App' : 'Windows-App'

export async function send(method: string, path: string, body?: unknown): Promise<Reply> {
  // Der Rust-Teil hält das Token, diese Seite sieht es nie.
  if (isApp) return invoke<Reply>('request', { method, path, body: body ?? (method === 'GET' ? null : {}) })
  if (import.meta.env.DEV) return develop(method, path, body)
  throw new Error('Diese Oberfläche läuft nur in der App.')
}

/** Nur für "npm run dev": derselbe Ablauf im Browser. Fehlt in der fertigen App. */
async function develop(method: string, path: string, body?: unknown): Promise<Reply> {
  const token = sessionStorage.getItem('token')
  const reply = await fetch('/api' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await reply.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { /* Fehlerseite statt JSON */ }
  if (data?.token) { sessionStorage.setItem('token', data.token); delete data.token }
  if (path === '/auth/logout/' || (path === '/auth/me/' && reply.status === 204) || (reply.status === 401 && token)) sessionStorage.removeItem('token')
  return { status: reply.status, data }
}
