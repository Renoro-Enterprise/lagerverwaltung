import { useState } from 'react'
import { useLocation } from 'wouter'
import { api, changed, Mode, User, Warehouse } from '../api'
import { setPrefs } from '../prefs'
import { Rack } from '../Rack'
import { Field, Form, Head, toast } from '../ui'
import { SCENE } from './Login'

type Choice = 'company' | 'rooms' | 'simple'

const RoomSketch = () => (
  <svg viewBox="0 0 300 150" aria-hidden className="sketch">
    <path className="line" d="M10 140V20h130v120M160 140V20h130v120M10 80h130M160 80h130M10 140h280" />
    <rect className="carton" x="24" y="48" width="38" height="32" /><path className="strip" d="M40 48h6v32h-6z" />
    <rect className="body" x="74" y="40" width="50" height="34" rx="2" /><path className="line" d="M99 74v6" />
    <rect className="carton" x="24" y="104" width="50" height="36" /><path className="strip" d="M46 104h6v36h-6z" />
    <rect className="body" x="180" y="52" width="16" height="28" rx="3" /><rect className="body" x="202" y="52" width="16" height="28" rx="3" />
    <rect className="carton" x="236" y="44" width="40" height="36" /><rect className="carton" x="178" y="100" width="56" height="40" />
  </svg>
)
const ListSketch = () => (
  <svg viewBox="0 0 300 150" aria-hidden className="sketch">
    {[0, 1, 2, 3, 4, 5].map((i) => <g key={i} transform={`translate(${14 + (i % 3) * 94} ${14 + Math.floor(i / 3) * 64})`}>
      <rect className="tile" width="84" height="54" rx="6" />
      {i % 3 === 0 && <rect className="carton" x="26" y="12" width="32" height="26" />}
      {i % 3 === 1 && <rect className="body" x="20" y="12" width="44" height="26" rx="2" />}
      {i % 3 === 2 && <rect className="body" x="35" y="9" width="15" height="30" rx="3" />}
    </g>)}
  </svg>
)

const CHOICES: [Choice, string, string][] = [
  ['company', 'Firma', 'Standorte, Räume, Regale und Fächer. Jedes Gerät hat eine Inventarnummer, jede Ausgabe wird gebucht.'],
  ['rooms', 'Zuhause mit Räumen', 'Du trägst ein, was du hast und in welchem Raum es liegt. Mehr nicht.'],
  ['simple', 'Zuhause, nur eine Liste', 'Du trägst ein, was du hast. Orte gibt es keine.'],
]

/** Neues Lager anlegen oder mit einer Einladung in ein bestehendes gehen. */
function Choose() {
  const [, go] = useLocation()
  const [choice, setChoice] = useState<Choice>('rooms')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const mode: Mode = choice === 'company' ? 'company' : 'home'
  const enter = (w: { id: number; name: string }, text: string) => { toast(text); setPrefs({ warehouse: w.id }); go('/'); changed() }
  return (
    <>
      <div className="modes" role="radiogroup" aria-label="Art des Lagers">
        {CHOICES.map(([key, title, text]) => (
          <button key={key} role="radio" aria-checked={choice === key} onClick={() => setChoice(key)}>
            <span className="scene">{key === 'company' ? <Rack boards={SCENE.slice(0, 2)} /> : key === 'rooms' ? <RoomSketch /> : <ListSketch />}</span>
            <b>{title}</b><span>{text}</span>
          </button>
        ))}
      </div>
      <div className="split even">
        <section>
          <Form action="Lager anlegen" onSubmit={async () => {
            const w = await api<Warehouse>('POST', '/warehouses/', { name, mode, use_places: choice !== 'simple' })
            enter(w, `Angelegt: ${w.name}`)
          }}>
            {(errors) => <Field label="Name des Lagers" error={errors.name}><input value={name} maxLength={60} placeholder={mode === 'home' ? 'Wohnung' : 'Hauptlager'} onChange={(e) => setName(e.target.value)} /></Field>}
          </Form>
        </section>
        <section>
          <h2>Du wurdest eingeladen?</h2>
          <Form action="Beitreten" onSubmit={async () => { const w = await api('POST', '/warehouses/join/', { code }); enter(w, `Du bist jetzt in ${w.name}`) }}>
            {(errors) => <Field label="Einladungscode" error={errors.code}><input className="mono" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
          </Form>
        </section>
      </div>
    </>
  )
}

export const NewWarehouse = () => <><Head back={['/', 'Zurück']} title="Neues Lager" /><Choose /></>

export const Welcome = ({ user, onLogout }: { user: User; onLogout(): void }) => (
  <main className="page welcome"><Head title="Was möchtest du lagern?"><button onClick={onLogout}>{user.username} abmelden</button></Head><Choose /></main>
)
