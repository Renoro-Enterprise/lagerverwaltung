# Renoro Lagerungssystem

Lagersystem für Firma und Zuhause, mit Apps für Windows und Android. Der Quellcode ist offen, den Server kannst du selbst betreiben.

> **Privat kostenlos, Firmen brauchen eine Lizenz.** Wer die Software verändert und weitergibt, muss seinen Quellcode offenlegen. Geld verdienen darf damit niemand ohne unsere Erlaubnis. Es gilt die [Renoro Community-Lizenz](LICENSE.md), mehr dazu unter [lager.renoro.de/lizenzen](https://lager.renoro.de/lizenzen/).

**Firma:** Standorte, Räume, Regale und Fächer in beliebiger Tiefe. Geräte mit Inventarnummer, Etiketten mit QR-Code, Ausgabe an Empfänger, lückenlose Buchungen, Mindestbestand und Garantie.

**Zuhause:** Dinge fotografieren, fertig. Orte und Verleihen sind möglich, aber kein Muss.

Beides geht mit einem Konto, in beliebig vielen Lagern und mit mehreren Personen.

## Apps laden
[Windows](https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download/Lagerverwaltung-Setup.exe) · [Android](https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download/Lagerverwaltung.apk)

Die Apps sind auf `lager.renoro.de` eingestellt. Für einen anderen Server trägst du bei der Anmeldung unter „Eigener Server“ seine Adresse ein. Das Windows-Setup hat kein gekauftes Zertifikat, deshalb warnt SmartScreen beim ersten Start. Wie man die Apps bedient, steht in der [Doku](https://lager.renoro.de/doku/).

## Wie alles zusammenhängt

```mermaid
flowchart LR
  A[Windows- und Android-App] -->|Daten| S[Lagerserver, auch dein eigener]
  S --> D[(PostgreSQL)]
  A -->|alle 10 Sekunden| U[Update-Server: GitHub Releases]
```

**Lagerserver:** Django mit PostgreSQL. Hier liegen Konten, Lager, Fotos und Buchungen. Jeder kann einen eigenen betreiben, die Server wissen nichts voneinander. Modellnummern liest er mit Tesseract vom Foto und schlägt sie bei [UPCitemdb](https://www.upcitemdb.com) nach. Nach draußen geht nur die Nummer, mit `PRODUCT_LOOKUP=0` auch die nicht. Ohne Konto erlaubt UPCitemdb 20 Suchen am Tag, bekannte Nummern merkt sich der Server. Im Browser lässt sich das Lager nicht bedienen, nur über die Apps.

**Update-Server:** Die neueste [Version auf GitHub](https://github.com/Renoro-Enterprise/lagerverwaltung/releases). Alle Apps lesen dort beim Start und danach alle 10 Sekunden `update.json`, egal mit welchem Lagerserver sie verbunden sind. Dabei gehen keine Lagerdaten mit. Windows installiert nur Pakete mit gültiger Signatur, Android nur APKs mit demselben Schlüssel.

**Apps:** Die Oberfläche ist in React geschrieben und unter Windows und Android dieselbe. Rust (Tauri 2) erledigt Netzwerk, Anmeldung und Updates. Das Anmeldetoken bleibt im Rust-Teil, Windows verschlüsselt es zusätzlich.

| Ordner | Inhalt |
|---|---|
| `accounts` | Konten, Anmeldung, zweiter Faktor, verbundene Apps |
| `inventory` | Lager, Orte, Artikel, Geräte, Fotos. Alle Buchungsregeln stehen in `services.py` |
| `website` | Website mit Doku und Registrierung, auf eigenen Servern abgeschaltet |
| `config` | Einstellungen und Adressen des Servers |
| `ui/src` | Oberfläche beider Apps |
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
2. Lade eine App, trage unter „Eigener Server“ deine Adresse ein und melde dich an.
3. Weitere Konten legst du unter Einstellungen, Server an. Mit `REGISTRATION_OPEN=1` in `.env` kann sich jeder selbst registrieren.

**Aktualisieren:** Erst sichern, dann `git pull`, dann `docker compose up -d --build`. Die Datenbank passt sich beim Start selbst an. Beim Sprung von 1.x auf 2.0 wird der ganze Bestand zu einem Firmenlager, in dem alle bisherigen Benutzer Mitglied sind.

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

Oberfläche, in `ui`: `npm ci`, dann `npm run dev`. Nur in diesem Modus läuft sie auch im Browser. Die Windows-App startet mit `npm run desktop`, dafür braucht es Rust und die Microsoft C++ Build Tools.

Tests: `python manage.py test` mit gesetztem `DJANGO_DEBUG`, in `ui/src-tauri` `cargo test --lib`.

## Neue Version veröffentlichen
Nur für Betreuer dieses Repositorys. Für Android braucht es SDK, NDK und JDK 21 (`ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME`).

1. `version` in `ui/package.json` und `ui/src-tauri/Cargo.toml` erhöhen, `CHANGELOG.md` ergänzen (Abschnitte Hinzugefügt, Geändert, Entfernt; die Website zeigt die Datei), committen und pushen
2. Auf einen Branch `release/x.y.z` pushen: GitHub baut und signiert beide Apps zum Testen
3. In `main` mergen und dort unter Actions „Veröffentlichen“ starten

Von Hand geht es auch, in `ui`: `npm run build`, dann `npm run release`.

**Mitteilung ohne Update:** `node build/release.cjs notice "Titel" "Text"` zeigt sie in allen geöffneten Apps innerhalb von etwa 10 Sekunden, im Hintergrund nach 30, an der Glocke. `node build/release.cjs withdraw` nimmt die letzte zurück.

Die Schlüssel liegen in `ui/signing` und gehören nie ins Repository. Ohne sie nehmen installierte Apps keine Updates mehr an.

**Eigene Abspaltung:** Ersetze in `ui/src-tauri/tauri.conf.json` die Update-Adresse und den öffentlichen Schlüssel (`npx tauri signer generate`), in `ui/src/platform.ts` und `ui/build/release.cjs` das Repository.
