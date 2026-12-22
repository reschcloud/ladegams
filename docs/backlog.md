# Backlog

Offene Punkte und Ideen. Erledigtes wird entfernt (die Release-Notes halten es fest); Entscheidungen kommen in ein ADR.

## Nächstes

- [ ] **`editor.js` schrittweise aufteilen** – die Datei hat über 2.000 Zeilen in einer
  Funktion. Kandidaten: Server-Anbindung, Logo-Dialog, Vorschau. Jeweils einzeln und mit
  einem Browser-Durchlauf, nicht zusammen mit anderen Änderungen.
- [ ] **Browser-Tests in der CI** – der Editor und die Seiten werden bisher nur von Hand im
  Browser geprüft; `scripts/check.js` deckt die Logik ohne Oberfläche ab.

## Angleichung an den reschcloud-Standard

- [ ] Gemeinsame Design-Tokens und eine Schriftgröße statt der gewachsenen Werte (DESIGN.md; ADR 0005) – eigenes ADR.
- [ ] Umschalter für Hell/Dunkel/Auto statt reiner `prefers-color-scheme`-Auswertung (DESIGN.md Abschnitt 4).
- [ ] Oberfläche auf Englisch umschaltbar (DESIGN.md Abschnitt 8) – nur bei Bedarf.
- [ ] Emoji als Symbole (`?`, `↩️`) durch Material-Design-Icons ersetzen (DESIGN.md Abschnitt 3).
- [ ] Schatten und Rahmen der Karten an die flachen Flächen aus DESIGN.md angleichen.
