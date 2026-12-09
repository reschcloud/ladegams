# Backlog

Offene Punkte und Ideen. Erledigtes wird entfernt (die Release-Notes halten es fest); Entscheidungen kommen in ein ADR.

## Nächstes

- [ ] **Editor für `custom_data.yaml`** – festgehalten am 2026-12-01

  Die Datenpflege läuft derzeit ausschließlich über eine handgeschriebene YAML-Datei
  (Einrückung, Anführungszeichen, exakte Logo-Dateinamen). Das ist fehleranfällig und
  für nicht-technische Nutzer:innen eine hohe Hürde.

  Offen / zu klären:

  - Form: Web-Editor direkt in `app/` (lädt und erzeugt `custom_data.yaml`) oder eigenständiges Tool
  - Umfang: nur Karten/Betreiber pflegen oder auch Logos, `meta`, `operator_info`
  - Validierung: Struktur prüfen, unbekannte Felder und fehlende Logos melden
  - Ausgabe: Download der fertigen Datei bzw. Speichern auf dem Server

## Angleichung an den reschcloud-Standard

- [ ] Gemeinsame Design-Tokens und eine Schriftgröße statt der gewachsenen Werte (DESIGN.md; ADR 0005) – eigenes ADR.
- [ ] Umschalter für Hell/Dunkel/Auto statt reiner `prefers-color-scheme`-Auswertung (DESIGN.md Abschnitt 4).
- [ ] Oberfläche auf Englisch umschaltbar (DESIGN.md Abschnitt 8) – nur bei Bedarf.
- [ ] Emoji als Symbole (`?`, `↩️`) durch Material-Design-Icons ersetzen (DESIGN.md Abschnitt 3).
- [ ] Schatten und Rahmen der Karten an die flachen Flächen aus DESIGN.md angleichen.
