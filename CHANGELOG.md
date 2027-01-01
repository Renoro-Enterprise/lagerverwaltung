# Änderungen

Jede Version hat bis zu drei Abschnitte: Hinzugefügt, Geändert, Entfernt. Die Website zeigt diese Datei unter /changelog/.

## 2.3.1

### Geändert
- Übersicht: Räume ohne Fotos brauchen weniger Platz, die Zahlen oben tragen dieselben Statusfarben wie die Listen
- Zuhause steht statt eines fehlenden Fotos ein Karton mit der Anzahl
- Knöpfe oben auf jeder Seite stehen in einer Linie mit der Glocke
- Ruhigere Auswahlfelder und Kästchen, klarer Rand um Fenster, mehr Abstand in den Einstellungen

## 2.3.0

### Hinzugefügt
- Fotos füllen sich selbst aus: Der Server liest die Modellnummer, schlägt sie nach und trägt Name, Kategorie und technische Daten ein
- Technische Daten wie Speicher, Takt oder Sockel stehen am Eintrag, lassen sich ändern und durchsuchen
- Changelog auf der Website

### Geändert
- Dasselbe Material noch einmal fotografiert erhöht die Menge
- Server: Diese Version ändert die Datenbank, bitte vorher sichern

## 2.2.0

### Hinzugefügt
- Glocke oben rechts mit allen Benachrichtigungen
- Die Glocke zeigt die eigene Version, die letzte Prüfung und Fehler bei der Suche

### Geändert
- Neue Versionen erscheinen nach etwa 10 Sekunden, auch wenn die App schon offen ist
- Die Meldung zeigt, was sich geändert hat, und das Symbol in der Taskleiste blinkt
- Android sucht auch dann nach Updates, wenn die App nur wieder nach vorn kommt
- Ist die Registrierung auf einem Server zu, sagt die App das, statt ein Formular zu zeigen

## 2.1.0

### Hinzugefügt
- Teams: Leute einmal einladen und mehrere Lager gemeinsam nutzen, mit eigenen Rechten für jede Person
- Die Teamseite zeigt gemeinsame Lager, Mitglieder und die letzten Buchungen aus allen Lagern

### Geändert
- Neue Oberfläche, die standardmäßig dunkel ist und die ganze Breite nutzt. Hell bleibt unter „Aussehen“ wählbar
- Einstellungen mit eigener Seitenleiste, Zugriff auf ein Lager steht jetzt unter „Zugriff“
- Website dunkel und über die ganze Breite
- Server: Diese Version ändert die Datenbank, bitte vorher sichern

## 2.0.1

### Geändert
- Ruhigere Listen: Nur noch das Wichtigste ist farbig markiert
- Räume zeigen in der Übersicht, was darin liegt, auch ohne Fotos
- Aufgeräumte Abstände, Linien und Überschriften
- Website mit neuer Startseite. Ist die Registrierung geschlossen, führen die Knöpfe direkt zu den Apps

## 2.0.0

### Hinzugefügt
- Zwei Modi: Firma mit Standorten, Räumen, Regalen und Fächern, Zuhause mit einfachen Orten oder ganz ohne
- Mehrere Lager je Konto, andere Personen per Einladungscode dazuholen und Rechte vergeben
- Fotos zu Artikeln und Geräten, viele Dinge hintereinander fotografieren und danach benennen
- Weitere Geräte per QR-Code verbinden
- Viel mehr Einstellungen: Farben, Schriftgröße, Abstände, Startseite, Bereiche, Kategorien, eigene Felder, Inventarnummern
- Konten zum Selbstanlegen mit Wiederherstellungscode, Konto löschen in der App
- Website mit Doku und Lizenzen

### Geändert
- Neues Design mit Fotos, für Handy und PC
- Der bisherige Bestand wird beim Update zu einem Firmenlager

### Entfernt
- Die Bedienung im Browser. Das Lager lässt sich nur noch über die Apps bedienen

## 1.3.0

### Geändert
- Der zweite Faktor ist freiwillig, auch für Admins. Einschalten und Ausschalten geht unter Einstellungen

### Entfernt
- Die Pflicht zum zweiten Faktor für Admins

## 1.2.0

### Hinzugefügt
- Der Quellcode ist offen
- Die App zeigt die Serveradresse bei der Anmeldung, damit eigene Server leichter einzustellen sind

### Geändert
- Updates kommen für alle Apps von einem festen Update-Server, unabhängig vom eingestellten Lagerserver
- `docker compose` baut jetzt auch die Weboberfläche

### Entfernt
- Node ist auf dem Server nicht mehr nötig

## 1.1.0

### Hinzugefügt
- Hinweis auf neue Versionen beim Start

### Geändert
- Windows- und Android-App in Rust neu gebaut

## 1.0.0

### Hinzugefügt
- Erste Version
