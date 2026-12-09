# LADEGAMS

Die LADEGAMS zeigt den Nutzer:innen eines Fuhrparks an jeder Ladestation, welche der
vorhandenen Ladekarten sie dort verwenden sollen – selbst gehostet, ohne Datenbank, ohne
Build-Schritt, offline nutzbar.

![Startseite mit Ladestationsauswahl und den zwei Ladekarten-Empfehlungen](docs/screenshots/main.png)

**Projekt-Website:** [LADEGAMS.app](https://ladegams.app) · **Demo:**
[LADEGAMS.app/demo](https://ladegams.app/demo)

## Schnellstart

Du brauchst nur einen Webserver, der statische Dateien ausliefert (Apache, nginx, Caddy …) –
kein PHP, keine Datenbank, kein Docker.

```sh
curl -fsSL https://github.com/reschcloud/ladegams/releases/latest/download/ladegams.zip -o ladegams.zip
unzip ladegams.zip -d /pfad/zum/webroot
```

Danach `https://<server>/` öffnen. Alle Pfade sind relativ: die App läuft auf jeder Domain
und in jedem Unterverzeichnis, ohne dass eine URL eingetragen werden muss. Die
mitgelieferte `custom_data.yaml` enthält Beispieldaten und wird als Nächstes angepasst
(siehe [Konfiguration](#konfiguration)).

## Update

Die neuen Dateien über die alten entpacken:

```sh
curl -fsSL https://github.com/reschcloud/ladegams/releases/latest/download/ladegams.zip -o ladegams.zip
unzip -o ladegams.zip -d /pfad/zum/webroot
```

> [!IMPORTANT]
> Vorher `custom_data.yaml` und `custom_images/` sichern und danach zurückkopieren – im ZIP
> liegen Beispieldaten, die die eigene Konfiguration überschreiben.

Was beim Update zu beachten ist, steht in den Release-Notes des jeweiligen Releases. Die App
meldet neue Versionen selbst (siehe [Betrieb](#betrieb)); ein Zurückrollen gibt es nicht
automatisch, die vorherigen Dateien also vor dem Update kopieren.

## Funktionen

- **Zwei Empfehlungen pro Ladestation:** die bevorzugte Ladekarte und eine Alternative, je
  mit Preis und kurzen Hinweisen (z. B. Abrechnung nach Zeit, Blockiergebühr).
- **Pflege ohne Werkzeug:** Karten, Betreiber, Preise und Texte stehen in einer YAML-Datei,
  die sich mit jedem Texteditor bearbeiten lässt.
- **Installierbar als App:** Die Seite lässt sich auf dem Home-Bildschirm ablegen und
  startet dann im Vollbild – am iPhone über Safari, am Android-Gerät über Chrome.
- **Offline nutzbar:** App, Schriften, Konfiguration und Logos liegen nach dem ersten Aufruf
  im Cache; an der Ladesäule ohne Empfang funktioniert sie weiter.
- **Nichts von Dritten:** keine CDN-Aufrufe, keine Tracker, keine externen Schriften. Die
  einzige ausgehende Anfrage ist der abschaltbare Update-Hinweis.

## Konfiguration

Die `custom_data.yaml` ist mit Beispielen für alle Eventualitäten befüllt. Passe sie nach
deinen Bedürfnissen an und lege die Logos in `custom_images/` ab.

```yaml
meta:
  page_title: "LADEGAMS.app"
  intro_text: "Meine individuellen Ladekarten"

cards:
  bmw: &bmw
    name: "BMW Charging"
    logo: "./custom_images/bmw.svg"

operators:
  - id: ionity              # String, eindeutig
    name: "IONITY"
    logo: "./custom_images/ionity.svg"
    preferred_card: *bmw
    preferred_card_price: "0,45 €/kWh"
    preferred_card_info: ""
    fallback_card: *bmw
    fallback_card_price: ""
    fallback_card_info: "Nur im Notfall nutzen"
    operator_info: ""
```

- **Einrückung** immer 2 Leerzeichen pro Ebene; Texte in Anführungszeichen oder als
  mehrzeiliger Block mit `|`.
- **Reihenfolge:** Die Auswahlliste zeigt die Betreiber in der Reihenfolge der Datei.
- **`operator_info`** erscheint beim Auswählen der Station als leicht warnendes Hinweis-Fenster,
  das mit „Verstanden“ bestätigt werden muss; danach steht der Text weiterhin unter dem
  Betreiberlogo.
- **Logos:** SVG oder PNG mit transparentem Hintergrund; der Dateiname muss exakt dem Pfad in
  der YAML entsprechen (Groß-/Kleinschreibung zählt).
- **Prüfen:** `node scripts/check.js` meldet fehlende Logos, doppelte IDs und
  YAML-Fehler.

Die Felder im Einzelnen stehen als Kommentar in der Datei selbst.

### Konfiguration bearbeiten (Editor)

Wer die Datei nicht von Hand schreiben will: auf der Info-Seite unten auf „Konfiguration“
tippen oder direkt `https://<server>/editor.html` öffnen. Der Editor liest die vorhandene
`custom_data.yaml` (oder das Beispiel), bietet Formulare für Allgemein, Ladekarten und
Ladestationen, prüft Pflichtfelder und doppelte IDs und zeigt eine Vorschau der Karten.
Alles läuft im Browser – der Editor ändert nichts auf dem Server.

![Editor mit Formularen für Allgemein und Ladekarten](docs/screenshots/editor.png)

- **Karten tauschen:** „⇄ Empfohlene und alternative Karte tauschen“ dreht je Ladestation
  beide Zuordnungen samt Preis und Hinweis.
- **Mehrzeilig:** Betreiber-Info, Preise und die Hinweise der Karten sind Textfelder mit
  Zeilenumbrüchen; sie landen als Blocktext in der YAML und erscheinen in der App wie
  gepflegt (z. B. „0,36 €/kWh AC“ und „0,42 €/kWh DC“ untereinander).
- **Logos:** Über „Logo-Datei …“ lässt sich je Karte und Ladestation ein Bild auswählen. Der
  Editor legt es unter `custom_images/` ab und trägt den Pfad ein. „Logos prüfen“ meldet,
  welche Pfade auf dem Server fehlen.
- **Speichern:** „ZIP herunterladen“ liefert `custom_data.yaml` und `custom_images/`
  zusammen – im Webroot entpacken, fertig. Ohne hochgeladene Logos genügt „Nur YAML
  herunterladen“.
- **Grenzen:** Kommentare der Originaldatei gehen beim Speichern verloren, unbekannte Felder
  bleiben erhalten. Die Seite ist auf `noindex` gesetzt und nicht Teil der App.

## Betrieb

### HTTPS

Der Offline-Speicher (Service Worker) und die Installation als App funktionieren nur über
**HTTPS**; `http://localhost` ist zum Testen die Ausnahme. Ein Zertifikat bekommst du bei
Bedarf über einen Reverse Proxy wie Caddy:

```
ladegams.example.org {
    root * /var/www/ladegams
    file_server
}
```

### Installation als App

- **iPhone/iPad:** Seite in Safari öffnen → `Teilen` → `Zum Home-Bildschirm` → `Hinzufügen`.
- **Android:** Seite in Chrome öffnen → Menü → `App installieren` bzw. `Zum Startbildschirm`.

### Offline-Nutzung

Ein Service Worker (`app/sw.js`) speichert beim ersten Aufruf die App, die Schriften, die
`custom_data.yaml` und alle darin verlinkten Logos. Solange eine Verbindung besteht, werden
`index.html`, `info.html` und `custom_data.yaml` immer frisch vom Server geholt – Änderungen
an der Konfiguration sind also sofort sichtbar. Der Speicher lässt sich nicht abschalten und
wird bei der nächsten Verbindung aktualisiert.

### Update-Hinweis

Die Info-Seite zeigt unten die installierte Version. Ist ein neues Release verfügbar, steht
dort „Version X.Y.Z ist verfügbar“ mit Link und Update-Schritt; der Hinweis lässt sich pro
Version ausblenden. Die Prüfung läuft höchstens einmal pro Tag gegen die GitHub-API und
sendet nichts außer den üblichen HTTP-Headern; über das Kästchen „Nach Updates suchen“ ist
sie abschaltbar.

### Fehlersuche

- **Seite ohne Styling, leeres Auswahlfeld:** Fast immer lädt der Server `style.css` oder
  `app.js` nicht aus. Prüfe im Browser unter „Netzwerk“, ob die Dateien mit 200 ankommen.
- **„Daten nicht verfügbar“:** `custom_data.yaml` fehlt oder ist nicht ladbar (Pfad,
  Schreibrechte, YAML-Fehler). `node scripts/check.js` zeigt die Ursache.
- **Alte Inhalte nach dem Update:** Die installierte PWA hält die Dateien im Cache. Einmal
  neu laden; bleibt es alt, unter „Website-Daten“ bzw. in den DevTools den Service Worker
  abmelden.

## Entwicklung

Anweisungen für Entwicklung und für Coding-Agenten stehen in [AGENTS.md](AGENTS.md),
Entscheidungen mit Begründung in [docs/adr/](docs/adr/README.md), offene Punkte in
[docs/backlog.md](docs/backlog.md).

```sh
git clone https://github.com/reschcloud/ladegams.git
cd ladegams
node scripts/check.js                              # Prüfungen vor dem Abschluss
python3 -m http.server 8000 --directory app        # lokal ausprobieren
./scripts/release.sh X.Y.Z                         # Release (siehe AGENTS.md)
```

Feedback und Feature-Wünsche sind willkommen – als Issue im Repository. Wenn dir das Tool
hilft, freue ich mich über eine kleine Unterstützung auf [Ko-fi](https://ko-fi.com/reschcloud).

## Lizenz

LADEGAMS ist freie Software unter der **Europäischen Lizenz für freie Software, Version 1.2**
(EUPL-1.2, *Licensed under the EUPL*, siehe [LICENSE](LICENSE); die EUPL gilt in allen
EU-Amtssprachen gleichermaßen, deutsche Fassung:
https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:32017D0863). Du darfst LADEGAMS
nutzen, verändern und weitergeben; veränderte Versionen müssen wieder unter der EUPL (oder
einer der im Anhang der EUPL genannten kompatiblen Lizenzen) und mit Quelltext weitergegeben
werden. Ohne jede Gewährleistung.

Mitgelieferte Fremdbestandteile (js-yaml, SUSE-Font) behalten ihre Lizenzen:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Die Marken- und Betreiberlogos in
`app/custom_images/` sind Eigentum der jeweiligen Rechteinhaber und nicht von der EUPL
abgedeckt.
