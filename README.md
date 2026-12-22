# LADEGAMS

Die LADEGAMS zeigt den Nutzer:innen eines Fuhrparks an jeder Ladestation, welche der
vorhandenen Ladekarten sie dort verwenden sollen – selbst gehostet, ohne Datenbank, ohne
Build-Schritt, offline nutzbar.

![Startseite mit Ladestationsauswahl und den zwei Ladekarten-Empfehlungen](docs/screenshots/main.png)

**Projekt-Website:** [LADEGAMS.app](https://ladegams.app) · **Demo:**
[LADEGAMS.app/demo](https://ladegams.app/demo)

## Schnellstart

Du brauchst nur einen Webserver, der statische Dateien ausliefert (Apache, nginx, Caddy …) –
keine Datenbank, kein Docker. PHP ist optional: Läuft es, speichert der Editor die
Konfiguration direkt auf dem Server (siehe [Auf dem Server speichern](#auf-dem-server-speichern-web-verwaltet)).

```sh
curl -fsSL https://github.com/reschcloud/ladegams/releases/latest/download/ladegams.zip -o ladegams.zip
unzip ladegams.zip -d /pfad/zum/webroot
```

Danach `https://<server>/` öffnen. Alle Pfade sind relativ: die App läuft auf jeder Domain
und in jedem Unterverzeichnis, ohne dass eine URL eingetragen werden muss. Solange es keine
eigene `custom_data.yaml` gibt, zeigt die App das mitgelieferte Beispiel
`custom_data.example.yaml` (siehe [Konfiguration](#konfiguration)).

## Update

Die neuen Dateien über die alten entpacken:

```sh
curl -fsSL https://github.com/reschcloud/ladegams/releases/latest/download/ladegams.zip -o ladegams.zip
unzip -o ladegams.zip -d /pfad/zum/webroot
```

Die eigenen Daten – `custom_data.yaml`, `custom_images/`, `custom_editor.php` und
`custom_backups/` – sind nicht im ZIP und bleiben beim Entpacken unberührt. Das ZIP bringt nur
das Beispiel mit (`custom_data.example.yaml`, `example_images/`), das bei jedem Update ersetzt
wird.

> [!IMPORTANT]
> Bis Version 2.5.2 lagen `custom_data.yaml` und `custom_images/` im ZIP. Wer von einer
> solchen Version kommt, ist mit dem neuen ZIP trotzdem sicher; nur ein älteres ZIP über
> eine neue Installation zu entpacken, würde die eigene Konfiguration überschreiben.

Was beim Update zu beachten ist, steht in den Release-Notes des jeweiligen Releases. Die App
meldet neue Versionen selbst (siehe [Betrieb](#betrieb)); ein Zurückrollen gibt es nicht
automatisch, die vorherigen Dateien also vor dem Update kopieren.

## Funktionen

- **Zwei Empfehlungen pro Ladestation:** die bevorzugte Ladekarte und eine Alternative, je
  mit Preis und kurzen Hinweisen (z. B. Abrechnung nach Zeit, Blockiergebühr).
- **Pflege ohne Werkzeug:** Karten, Betreiber, Preise und Texte stehen in einer YAML-Datei,
  die sich im eingebauten Editor oder mit jedem Texteditor bearbeiten lässt. Mit PHP auf dem
  Server speichert der Editor direkt, passwortgeschützt und mit Sicherungen.
- **Installierbar als App:** Die Seite lässt sich auf dem Home-Bildschirm ablegen und
  startet dann im Vollbild – am iPhone über Safari, am Android-Gerät über Chrome.
- **Offline nutzbar:** App, Schriften, Konfiguration und Logos liegen nach dem ersten Aufruf
  im Cache; an der Ladesäule ohne Empfang funktioniert sie weiter.
- **Nichts von Dritten:** keine CDN-Aufrufe, keine Tracker, keine externen Schriften. Die
  einzige ausgehende Anfrage ist der abschaltbare Update-Hinweis.

## Konfiguration

Die eigene Konfiguration steht in `custom_data.yaml` neben `index.html`, eigene Logos in
`custom_images/`. Am einfachsten entsteht sie im [Editor](#konfiguration-bearbeiten-editor):
Er startet mit dem Beispiel, und das erste Speichern legt `custom_data.yaml` an. Von Hand:
`custom_data.example.yaml` – mit Beispielen für alle Eventualitäten – als `custom_data.yaml`
kopieren und anpassen. Die Beispiel-Logos in `example_images/` werden beim Update ersetzt;
für eigene Logos immer `custom_images/` verwenden.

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
- **Prüfen:** Der Editor meldet doppelte IDs, fehlende Pflichtfelder und YAML-Fehler; „Logos
  prüfen“ meldet fehlende Dateien. Wer das Repository hat, prüft die eigene Datei samt Logos
  mit `node scripts/check.js /pfad/zu/custom_data.yaml`.

Die Felder im Einzelnen stehen als Kommentar in der Datei selbst.

### Konfiguration bearbeiten (Editor)

Wer die Datei nicht von Hand schreiben will: auf der Info-Seite unten auf „Konfiguration“
tippen oder direkt `https://<server>/editor.html` öffnen. Der Editor liest die vorhandene
`custom_data.yaml` (oder das Beispiel), bietet Formulare für Allgemein, Ladestationen und
Ladekarten, prüft Pflichtfelder und doppelte IDs und zeigt auf größeren Bildschirmen eine
Vorschau der Karten. Was der Editor anbietet, hängt von der Betriebsart der Installation
ab (oben rechts angezeigt; ein Tooltip erklärt sie):

- **Manuell (YAML):** Datei öffnen oder vom Server lesen, bearbeiten, als YAML oder ZIP
  herunterladen und per FTP auf den Server legen. Das ist der Ausgangszustand.
- **Web-verwaltet:** anmelden, bearbeiten, direkt auf dem Server speichern, mit
  Sicherungen. Herunterladen gibt es hier nur noch als „Als YAML exportieren“ zur
  Sicherungskopie. IDs, Dateinamen und Pfade zeigt der Editor hier nicht: Er vergibt sie
  selbst, Logos werden nur hochgeladen, ersetzt oder entfernt.

Logos, die schon in der Konfiguration verwendet werden, lassen sich in beiden Betriebsarten
über „Vorhandenes …“ erneut wählen – etwa wenn Ladestation und Ladekarte dasselbe Logo
haben. Web-verwaltet zeigt die Auswahl nach der Anmeldung auch Logos, die auf dem Server
liegen, aber gerade nicht verwendet werden. So wird nichts doppelt hochgeladen.

Antwortet der Server gerade nicht, steht oben rechts „Server antwortet nicht“: Der Editor rät
dann keine Betriebsart. Bearbeiten und „Als YAML exportieren“ gehen weiter, „Erneut
versuchen“ fragt den Server noch einmal.

Umschalten geht nur mit Zugriff auf den Server: Web-verwaltet ist eine Installation genau
dann, wenn neben `index.html` eine Zugangsdatei `custom_editor.php` liegt (siehe unten).
Löschen oder Umbenennen dieser Datei (z. B. in `custom_editor.php.off`) macht sie wieder
manuell.

![Editor: links Allgemein, Ladestationen und Ladekarten, rechts Prüfung, Speichern, Herunterladen und Vorschau](docs/screenshots/editor.png)

- **Aufbau:** Auf breiten Bildschirmen links die Formulare, rechts mitlaufend Prüfung,
  Speichern, Herunterladen und die Vorschau – sie zeigt die gerade geöffnete Ladestation.
  Es ist immer nur eine Ladestation aufgeklappt; Karten stehen kompakt in einer Zeile.
- **Ohne Maus:** Alles geht per Tastatur; Prüfergebnis, Speichern und Verschieben werden für
  Screenreader angesagt.
- **Karten tauschen:** „⇄“ zwischen empfohlener und alternativer Karte dreht je Ladestation
  beide Zuordnungen samt Preis und Hinweis.
- **Mehrzeilig:** Betreiber-Info, Preise und die Hinweise der Karten sind Textfelder mit
  Zeilenumbrüchen; sie landen als Blocktext in der YAML und erscheinen in der App wie
  gepflegt (z. B. „0,36 €/kWh AC“ und „0,42 €/kWh DC“ untereinander).
- **Logos:** Über „Logo hochladen …“ bzw. „Logo ersetzen …“ lässt sich
  je Karte und Ladestation ein Bild auswählen. Der Editor legt es unter `custom_images/` ab und trägt den Pfad ein. „Logos prüfen“ meldet,
  welche Pfade auf dem Server fehlen.
- **Herunterladen:** „ZIP“ liefert `custom_data.yaml` und `custom_images/` zusammen – im
  Webroot entpacken, fertig. Ohne hochgeladene Logos genügt „YAML“. Logos sind PNG, JPG, WebP oder SVG bis 2 MB (weniger, wenn PHP auf dem
  Server weniger annimmt). SVGs baut schon der Editor aus einer Liste erlaubter Elemente
  neu auf, auch für das ZIP.
- **Grenzen:** Kommentare der Originaldatei gehen beim Speichern verloren, unbekannte Felder
  bleiben samt ihrem Typ (Zahl, Ja/Nein, Liste) erhalten. Die Seite ist
  auf `noindex` gesetzt und nicht Teil der App.

### Auf dem Server speichern (Web-verwaltet)

Voraussetzung ist PHP auf dem Webserver (ab 8.1, auf üblichem Webhosting praktisch immer).
Die App selbst bleibt statisch; nur `editor-api.php` läuft auf dem Server und schreibt
ausschließlich `custom_data.yaml`, Logos in `custom_images/` und Sicherungen in
`custom_backups/` – und das nur, solange die Installation web-verwaltet ist.

1. `https://<server>/editor.html` öffnen, ganz unten „Auf Web-Verwaltung umstellen …“
   aufklappen, ein Passwort (mindestens 16 Zeichen) festlegen und „Zugangsdatei erzeugen“
   wählen. Damit ändert sich noch nichts.
2. Die heruntergeladene `custom_editor.php` per FTP in denselben Ordner wie `index.html`
   legen. Sie enthält nur einen Hash des Passworts. Dass sie per FTP kommt, ist Absicht:
   So kann niemand ohne Zugriff auf den Server den Zugang einrichten.
3. Seite neu laden: Oben rechts steht jetzt „Web-verwaltet“. Anmelden, bearbeiten,
   „Speichern“.

- **Voraussetzungen:** HTTPS (zum Testen genügt `php -S`) und Schreibrechte des Webservers auf
  den App-Ordner und `custom_images/` – mehr nicht: Ordner außerhalb der App braucht er
  nicht, die übrigen App-Dateien dürfen schreibgeschützt sein. Fehlen Rechte, sagt der
  Editor das. Für SVG-Logos braucht
  PHP die Erweiterung `dom` (auf Webhosting Standard); ohne sie gehen nur PNG, JPG und WebP.
- **Logos:** werden einzeln hochgeladen und nie überschrieben – auch keine, die per FTP
  abgelegt wurden. Gibt es den Namen schon, bekommt das neue Logo `-2`, `-3` … angehängt.
  Die Endung richtet sich nach dem Inhalt. SVGs baut der Server aus einer Liste erlaubter
  Elemente neu auf; Skripte, Animationen und Ähnliches fallen dabei weg, SVGs mit Verweisen
  auf fremde Server lehnt er ab. Der Ordner fasst höchstens 300 Dateien bzw. 50 MB.
- **Sicherungen:** Jedes Speichern mit Änderung legt die vorige Fassung in `custom_backups/` ab
  (die letzten 20, keine doppelten). „Sicherung in den Editor laden“ holt eine zurück;
  gespeichert wird sie wie jede andere Änderung. Logos werden nicht gesichert, aber auch nie
  überschrieben.
- **Ungespeichertes:** Vor dem Verlassen, Neuladen oder Laden einer anderen Fassung fragt der
  Editor nach, wenn noch Änderungen offen sind.
- **Gleichzeitig bearbeiten:** Hat jemand anderes inzwischen gespeichert, fragt der Editor
  nach, bevor er überschreibt.
- **Passwort vergessen oder ändern:** Datei `custom_editor.php` löschen (die Installation ist
  dann wieder manuell), Seite neu laden und unter „Auf Web-Verwaltung umstellen …“ eine neue
  erzeugen. Alle Anmeldungen enden damit.
- **Nur eigene Zugangsdateien:** Eine `custom_editor.php` immer selbst im eigenen Editor
  erzeugen. Wer eine fertige Datei schickt („bitte nur hochladen“), kennt das Passwort dazu
  und könnte danach die Konfiguration ändern.
- **Schutz:** Nach zehn Fehlversuchen ist die Anmeldung für 15 Minuten gesperrt – für alle,
  auch für dich; FTP und die App bleiben davon unberührt. In `custom_images/` legt der
  Server eine `.htaccess` ab, die Logos bei direktem Aufruf nur als Bild ausliefert (Apache;
  meldet der Editor danach einen Fehler 500, diese Datei per FTP löschen).
- **Zurück zur manuellen Pflege:** `custom_editor.php` löschen oder umbenennen (oder nie
  anlegen) – ohne Zugangsdatei kann niemand speichern, auch nicht mit einer noch offenen
  Anmeldung und nicht nach einem Update. `editor-api.php` zusätzlich zu löschen
  geht auch, die Datei kommt aber mit jedem Update wieder.
- **Ohne PHP** (nginx, Caddy, reiner Datei-Server) bleibt der Bereich ausgeblendet. Dort
  keine `custom_editor.php` ablegen: Ohne PHP würde sie als Text ausgeliefert.
- **Reverse Proxy vor dem PHP-Server:** Er muss den Header `Host` unverändert weitergeben und
  `X-Forwarded-Proto: https` setzen, sonst lehnt `editor-api.php` Anmelden und Speichern ab.
- **nginx mit PHP:** nginx liest keine `.htaccess`. Ohne die folgenden Regeln sind Sicherungen
  und der Zähler der Fehlanmeldungen in `custom_backups/` abrufbar. In `custom_images/` darf
  der Server nie PHP ausführen: Bei PNG, JPG und WebP prüft der Editor nur, ob die Datei wie
  ein Bild beginnt. `^~` sorgt dafür, dass die PHP-Regel dort nicht greift. In den
  `server`-Block (Pfade bei einer Installation im Unterordner anpassen):

  ```nginx
  location ^~ /custom_backups/ { deny all; }
  location ^~ /custom_images/ {
      add_header X-Content-Type-Options "nosniff" always;
      add_header Content-Security-Policy "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox" always;
  }
  ```

Die Abwägung dahinter steht in [ADR 0007](docs/adr/0007-editor-save-endpoint.md).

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
`custom_data.yaml` (bzw. das Beispiel) und alle darin verlinkten Logos. Solange eine
Verbindung besteht, werden `index.html`, `info.html` und `custom_data.yaml` immer frisch vom
Server geholt – Änderungen an der Konfiguration sind also sofort sichtbar. Braucht das Netz
länger als drei Sekunden, erscheint die zuletzt gespeicherte Fassung; die neue wird im
Hintergrund geladen und beim nächsten Öffnen gezeigt. Der Speicher lässt sich nicht
abschalten.

Ein Update wird nur vollständig übernommen: Fehlt beim Laden eine Datei der App, bleibt die
bisherige Version in Betrieb. Konfiguration und Logos bleiben dabei auch offline verfügbar.

### Update-Hinweis

Die Info-Seite zeigt unten die installierte Version. Ist ein neues Release verfügbar, steht
dort „Version X.Y.Z ist verfügbar“ mit Link und Update-Schritt; der Hinweis lässt sich pro
Version ausblenden. Die Prüfung läuft höchstens einmal pro Tag gegen die GitHub-API und
sendet nichts außer den üblichen HTTP-Headern – darunter, wie bei jeder Anfrage an eine
fremde Adresse, `Origin` mit der Adresse der Installation; über das Kästchen „Nach Updates
suchen“ ist sie abschaltbar.

### Fehlersuche

- **Seite ohne Styling, leeres Auswahlfeld:** Fast immer lädt der Server `style.css` oder
  `app.js` nicht aus. Prüfe im Browser unter „Netzwerk“, ob die Dateien mit 200 ankommen.
- **„Daten nicht verfügbar“:** Unter dem Hinweis steht die Ursache. „HTTP 403“ oder
  „HTTP 500“: `custom_data.yaml` ist nicht ladbar, Leserechte prüfen. „HTML-Seite statt der
  Konfiguration“: Eine Anmelde- oder Wartungsseite antwortet anstelle der Datei. Sonst ein
  YAML-Fehler mit Zeilenangabe.
- **„Anfrage von einer fremden Seite“ beim Speichern:** Der Reverse Proxy gibt `Host` nicht
  unverändert weiter (siehe [oben](#auf-dem-server-speichern-web-verwaltet)).
- **Beispieldaten statt der eigenen:** Es gibt keine `custom_data.yaml` neben `index.html`
  (Name und Groß-/Kleinschreibung prüfen).
- **Alte Inhalte nach dem Update:** Einmal neu laden. Bleibt es alt, wurden vermutlich nicht
  alle Dateien entpackt; das ZIP noch einmal vollständig entpacken. Hilft auch das nicht,
  unter „Website-Daten“ bzw. in den DevTools den Service Worker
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

Mitgelieferte Fremdbestandteile (js-yaml, SUSE-Font, Material Design Icons) behalten ihre Lizenzen:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Die Marken- und Betreiberlogos in
`app/example_images/` sind Eigentum der jeweiligen Rechteinhaber und nicht von der EUPL
abgedeckt.
