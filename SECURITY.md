# Sicherheit

## Lücke melden

Bitte Sicherheitslücken **nicht** als öffentliches Issue melden, sondern vertraulich über
GitHub: im Repository unter **Security → Report a vulnerability**
(<https://github.com/reschcloud/ladegams/security/advisories/new>). Hilfreich sind die
betroffene Version, die Schritte zum Nachstellen und was ein Angreifer damit erreicht.

Eine erste Antwort kommt in der Regel innerhalb einer Woche. Behoben wird im nächsten
Release; die Release-Notes nennen die Lücke, sobald das Update verfügbar ist.

## Unterstützte Versionen

Nur das jeweils neueste Release bekommt Fehlerbehebungen. Die App meldet neue Versionen
auf der Info-Seite selbst.

## Was zählt

Die App ist statisch; die Angriffsfläche einer Installation ist der optionale
Speicher-Endpunkt `editor-api.php` (siehe [ADR 0007](docs/adr/0007-editor-save-endpoint.md)).
Besonders interessant:

- Schreiben außerhalb von `custom_data.yaml`, `custom_images/` und `custom_backups/`, oder
  eine Datei, die der Server ausführt
- Skript in einem gespeicherten Logo oder Link, das im Ursprung der App läuft
- Speichern oder Anmelden ohne Passwort, Umgehen der Sperre nach Fehlversuchen
- Anfragen von fremden Seiten, die der Endpunkt annimmt

Nicht als Lücke gilt, dass jemand mit dem Passwort die Konfiguration ändern kann – dafür ist
es da – oder dass die globale Sperre nach Fehlversuchen den Editor für alle sperrt (bewusst
so entschieden, siehe ADR 0007).
