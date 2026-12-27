# Lagerverwaltung

Geräte und Verbrauchsmaterial für IT-Unternehmen: im Browser, unter Windows und auf Android. Der Quellcode ist offen, den Server kannst du selbst betreiben.

> **Privat kostenlos, Firmen brauchen eine Lizenz.** Wer die Software verändert und weitergibt, muss seinen Quellcode offenlegen. Geld verdienen darf damit niemand ohne unsere Erlaubnis. Es gilt die [Renoro Community-Lizenz](LICENSE.md), Lizenzen für Firmen gibt es über [renoro.de](https://www.renoro.de).

- Geräte mit Inventarnummer, Seriennummer, Zustand und Lagerplatz
- Verbrauchsmaterial mit Mindestbestand
- Ausgabe an Empfänger, Rücknahme und lückenlose Buchungen
- Etiketten mit QR-Code drucken, mit Kamera oder Handscanner lesen
- Rollen Admin und Techniker, freiwilliger zweiter Faktor

## Apps laden
[Windows](https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download/Lagerverwaltung-Setup.exe) · [Android](https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download/Lagerverwaltung.apk)

Trage bei der Anmeldung unter „Server“ die Adresse deines Lagerservers ein. Das Windows-Setup hat kein gekauftes Zertifikat, deshalb warnt SmartScreen beim ersten Start.

## Wie alles zusammenhängt

```mermaid
flowchart LR
  W[Browser] --> S
  A[Windows- und Android-App] -->|Daten| S[Lagerserver, auch dein eigener]
  S --> D[(PostgreSQL)]
  A -->|bei jedem Start| U[Update-Server: GitHub Releases]
```

**Lagerserver:** Django mit PostgreSQL. Hier liegen Bestand, Benutzer und Buchungen. Jeder kann einen eigenen betreiben, die Server wissen nichts voneinander.

**Update-Server:** Die neueste [Version auf GitHub](https://github.com/Renoro-Enterprise/lagerverwaltung/releases). Alle Apps lesen dort beim Start `update.json`, egal mit welchem Lagerserver sie verbunden sind. Dabei gehen keine Lagerdaten mit. Windows installiert nur Pakete mit gültiger Signatur, Android nur APKs mit demselben Schlüssel.

**Apps:** Die Oberfläche ist in React geschrieben und in Web, Windows und Android dieselbe. In den Apps erledigt Rust (Tauri 2) Netzwerk, Anmeldung und Updates. Das Anmeldetoken bleibt im Rust-Teil, Windows verschlüsselt es zusätzlich.

| Ordner | Inhalt |
|---|---|
| `accounts` | Benutzer, Anmeldung, zweiter Faktor, App-Tokens |
| `inventory` | Artikel, Geräte, Lagerplätze. Alle Buchungsregeln stehen in `services.py` |
| `config` | Einstellungen und Adressen des Servers |
| `ui/src` | Oberfläche für Web und beide Apps |
| `ui/src-tauri` | Rust-Teil der Apps |

## Eigenen Server betreiben
Du brauchst Docker und einen Reverse Proxy mit HTTPS, zum Beispiel Caddy oder nginx.

```sh
git clone https://github.com/Renoro-Enterprise/lagerverwaltung
cd lagerverwaltung
cp .env.example .env    # ausfüllen
docker compose up -d --build
docker compose exec web python manage.py createsuperuser
```

1. Leite deine Adresse im Proxy auf Port 8000. Er muss `X-Forwarded-Proto` und `X-Forwarded-For` setzen.
2. Melde dich an. Den zweiten Faktor schaltet jeder selbst unter Einstellungen ein, für Admins auf einem öffentlichen Server ist er zu empfehlen.

**Aktualisieren:** `git pull`, dann `docker compose up -d --build`. Die Datenbank passt sich beim Start selbst an.

**Sichern:** `docker compose exec -T db pg_dump -U lager lager > lager.sql`

## Entwickeln
Server unter Windows mit SQLite, unter Linux entsprechend mit `.venv/bin/python`:

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
$env:DJANGO_DEBUG = "1"
.venv\Scripts\python manage.py migrate
.venv\Scripts\python manage.py runserver 127.0.0.1:8731
```

Oberfläche, in `ui`: `npm ci`, dann `npm run dev`. Die Windows-App startet mit `npm run desktop`, dafür braucht es Rust und die Microsoft C++ Build Tools.

Tests: `python manage.py test` mit gesetztem `DJANGO_DEBUG`, in `ui/src-tauri` `cargo test --lib`.

## Neue Version veröffentlichen
Nur für Betreuer dieses Repositorys. Für Android braucht es SDK, NDK und JDK 21 (`ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME`).

1. `version` in `ui/package.json` und `ui/src-tauri/Cargo.toml` erhöhen, `CHANGELOG.md` ergänzen, committen und pushen
2. In `ui`: `npm run build`, dann `npm run release`

Die Schlüssel liegen in `ui/signing` und gehören nie ins Repository. Ohne sie nehmen installierte Apps keine Updates mehr an.

**Eigene Abspaltung:** Ersetze in `ui/src-tauri/tauri.conf.json` die Update-Adresse und den öffentlichen Schlüssel (`npx tauri signer generate`), in `ui/src/platform.ts` und `ui/build/release.cjs` das Repository.
