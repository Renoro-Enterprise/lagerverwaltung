// Baut beide Apps und veröffentlicht sie als GitHub-Version.
// node build/release.cjs [windows|android|publish], ohne Angabe alles nacheinander.
// node build/release.cjs notice "Titel" "Text" schickt allen Apps eine Mitteilung, ohne etwas zu installieren.
// node build/release.cjs withdraw nimmt die letzte Mitteilung zurück.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const repo = 'Renoro-Enterprise/lagerverwaltung'
const ui = path.join(__dirname, '..')
const { version } = require('../package.json')
const signing = path.join(ui, 'signing')
const target = path.join(ui, 'src-tauri/target/release/bundle/nsis')
const built = `Lagerverwaltung_${version}_x64-setup.exe`
const apkBuilt = path.join(ui, 'src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk')
const secret = (file) => fs.readFileSync(path.join(signing, file), 'utf8').trim()
const tauri = (args, env = {}) => execFileSync(process.execPath, [path.join(ui, 'node_modules/@tauri-apps/cli/tauri.js'), ...args],
  { cwd: ui, stdio: 'inherit', env: { ...process.env, ...env } })

const changes = () => {
  const part = fs.readFileSync(path.join(ui, '../CHANGELOG.md'), 'utf8').split(/^## /m).find((p) => p.startsWith(version))
  if (!part) throw new Error(`Im CHANGELOG fehlt ${version}`)
  if (!/^### (Hinzugefügt|Geändert|Entfernt)/m.test(part)) throw new Error(`Im CHANGELOG fehlen bei ${version} die Abschnitte`)
  // Die Glocke in den Apps zeigt nur die Punkte, ohne die Überschriften.
  return part.split('\n').filter((line) => line.startsWith('- ')).join('\n')
}

// Ändert nur die Mitteilungen in update.json der neuesten Version.
function notices(change) {
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
  const tag = gh('release', 'view', '--repo', repo, '--json', 'tagName', '-q', '.tagName')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lager-'))
  const file = path.join(dir, 'update.json')
  gh('release', 'download', tag, '--repo', repo, '--pattern', 'update.json', '--dir', dir)
  const feed = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...feed, notices: change(feed.notices ?? []) }, null, 2))
  gh('release', 'upload', tag, file, '--clobber', '--repo', repo)
  fs.rmSync(dir, { recursive: true })
}

const steps = {
  windows: () => tauri(['build'], {
    TAURI_SIGNING_PRIVATE_KEY: secret('updater.key'),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: secret('updater.properties').replace('password=', ''),
  }),
  android: () => tauri(['android', 'build', '--apk', '--target', 'aarch64', '--target', 'armv7']),
  // Die neueste GitHub-Version ist der Update-Server: Alle Apps lesen dort beim Start update.json.
  publish() {
    const out = path.join(ui, 'release')
    const files = ['Lagerverwaltung-Setup.exe', 'Lagerverwaltung.apk', 'update.json'].map((name) => path.join(out, name))
    const url = (name) => `https://github.com/${repo}/releases/download/v${version}/${name}`
    const signature = fs.readFileSync(path.join(target, `${built}.sig`), 'utf8')
    fs.rmSync(out, { recursive: true, force: true })
    fs.mkdirSync(out)
    fs.copyFileSync(path.join(target, built), files[0])
    fs.copyFileSync(apkBuilt, files[1])
    fs.writeFileSync(files[2], JSON.stringify({
      version,
      notes: changes(),
      platforms: { 'windows-x86_64': { signature, url: url('Lagerverwaltung-Setup.exe') } },
      android: { url: url('Lagerverwaltung.apk') },
    }, null, 2))
    execFileSync('gh', ['release', 'create', `v${version}`, ...files, '--repo', repo, '--title', `Lagerverwaltung ${version}`,
      '--notes', changes()], { stdio: 'inherit' })
  },
}
const [, , wanted, title, text = ''] = process.argv
if (wanted === 'notice') {
  if (!title) throw new Error('Der Titel fehlt')
  const date = new Date().toISOString()
  notices((all) => [...all, { id: date, title, text, date }].slice(-10))
} else if (wanted === 'withdraw') notices((all) => all.slice(0, -1))
else {
  if (wanted && !steps[wanted]) throw new Error(`Unbekannter Schritt: ${wanted}`)
  for (const step of wanted ? [wanted] : Object.keys(steps)) steps[step]()
}
