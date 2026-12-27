# Änderungen

## 2.3.0

- Fotos füllen sich selbst aus: Der Server liest die Modellnummer, schlägt sie nach und trägt Name, Kategorie und technische Daten ein
- Technische Daten wie Speicher, Takt oder Sockel stehen am Eintrag, lassen sich ändern und durchsuchen
- Dasselbe Material noch einmal fotografiert erhöht die Menge
- Server: Diese Version ändert die Datenbank, bitte vorher sichern

## 2.2.0

- Glocke oben rechts mit allen Benachrichtigungen
- Neue Versionen erscheinen nach etwa 10 Sekunden, auch wenn die App schon offen ist
- Die Meldung zeigt, was sich geändert hat, und das Symbol in der Taskleiste blinkt
- Die Glocke zeigt die eigene Version, die letzte Prüfung und Fehler bei der Suche
- Android sucht auch dann nach Updates, wenn die App nur wieder nach vorn kommt
- Ist die Registrierung auf einem Server zu, sagt die App das, statt ein Formular zu zeigen

## 2.1.0

- Teams: Leute einmal einladen und mehrere Lager gemeinsam nutzen, mit eigenen Rechten für jede Person
- Die Teamseite zeigt gemeinsame Lager, Mitglieder und die letzten Buchungen aus allen Lagern
- Neue Oberfläche, die standardmäßig dunkel ist und die ganze Breite nutzt. Hell bleibt unter „Aussehen“ wählbar
- Einstellungen mit eigener Seitenleiste, Zugriff auf ein Lager steht jetzt unter „Zugriff“
- Website dunkel und über die ganze Breite
- Server: Diese Version ändert die Datenbank, bitte vorher sichern

## 2.0.1
- Ruhigere Listen: Nur noch das Wichtigste ist farbig markiert
- Räume zeigen in der Übersicht, was darin liegt, auch ohne Fotos
- Aufgeräumte Abstände, Linien und Überschriften
- Website mit neuer Startseite. Ist die Registrierung geschlossen, führen die Knöpfe direkt zu den Apps

## 2.0.0
- Neues Design mit Fotos, für Handy und PC
- Zwei Modi: Firma mit Standorten, Räumen, Regalen und Fächern, Zuhause mit einfachen Orten oder ganz ohne
- Mehrere Lager je Konto, andere Personen per Einladungscode dazuholen und Rechte vergeben
- Fotos zu Artikeln und Geräten, viele Dinge hintereinander fotografieren und danach benennen
- Weitere Geräte per QR-Code verbinden
- Viel mehr Einstellungen: Farben, Schriftgröße, Abstände, Startseite, Bereiche, Kategorien, eigene Felder, Inventarnummern
- Konten zum Selbstanlegen mit Wiederherstellungscode, Konto löschen in der App
- Das Lager lässt sich nur noch über die Apps bedienen. Unter der Adresse steht jetzt eine Website mit Doku und Lizenzen
- Der bisherige Bestand wird beim Update zu einem Firmenlager

## 1.3.0
- Der zweite Faktor ist freiwillig, auch für Admins. Einschalten und Ausschalten geht unter Einstellungen

## 1.2.0
- Der Quellcode ist offen
- Updates kommen für alle Apps von einem festen Update-Server, unabhängig vom eingestellten Lagerserver
- Die App zeigt die Serveradresse bei der Anmeldung, damit eigene Server leichter einzustellen sind
- `docker compose` baut jetzt auch die Weboberfläche, Node ist auf dem Server nicht mehr nötig

## 1.1.0
- Windows- und Android-App in Rust neu gebaut
- Hinweis auf neue Versionen beim Start

## 1.0.0
- Erste Version
