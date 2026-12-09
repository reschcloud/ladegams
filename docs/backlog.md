# Backlog

Offene Punkte und Ideen. Erledigtes wird entfernt (die Release-Notes halten es fest); Entscheidungen kommen in ein ADR.

## Nächstes

- [ ] **`custom_data.yaml` ohne Handarbeit prüfen** – die Validierung im Editor deckt
  Pflichtfelder, doppelte IDs und Logo-Pfade ab; ein Abgleich gegen die echte
  Dateisystem-Prüfung (`scripts/check.js`) passiert nur lokal vor dem Release.

## Angleichung an den reschcloud-Standard

- [ ] Gemeinsame Design-Tokens und eine Schriftgröße statt der gewachsenen Werte (DESIGN.md; ADR 0005) – eigenes ADR.
- [ ] Umschalter für Hell/Dunkel/Auto statt reiner `prefers-color-scheme`-Auswertung (DESIGN.md Abschnitt 4).
- [ ] Oberfläche auf Englisch umschaltbar (DESIGN.md Abschnitt 8) – nur bei Bedarf.
- [ ] Emoji als Symbole (`?`, `↩️`) durch Material-Design-Icons ersetzen (DESIGN.md Abschnitt 3).
- [ ] Schatten und Rahmen der Karten an die flachen Flächen aus DESIGN.md angleichen.
