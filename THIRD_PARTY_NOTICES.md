# Fremdbestandteile

LADEGAMS selbst steht unter der EUPL-1.2 (siehe [LICENSE](LICENSE)). Mitgeliefert werden diese Fremdbestandteile;
sie behalten ihre Lizenzen. Die Lizenztexte liegen neben den Dateien und in [LICENSES/](LICENSES/); maschinenlesbar
in [REUSE.toml](REUSE.toml).

| Bestandteil | Version | Lizenz | Dateien | Lizenztext |
|---|---|---|---|---|
| js-yaml | 4.3.3 | MIT | `app/js-yaml/js-yaml.min.js` | `app/js-yaml/LICENSE` |
| Material Design Icons (Pictogrammers, teils von Google) | 7.4.47 | Apache License 2.0 | Symbolpfade in `app/index.html`, `app/info.html`, `app/editor.html`, `app/editor-core.js` | `LICENSES/Apache-2.0.txt` |
| SUSE-Font (variable Schrift, normal und kursiv) | – | SIL Open Font License 1.1 | `app/fonts/suse/SUSE[wght].ttf`, `app/fonts/suse/SUSE-Italic[wght].ttf` | `app/fonts/suse/OFL.txt` |

`js-yaml.min.js` ist `dist/js-yaml.min.js` aus dem npm-Paket `js-yaml@4.3.3` (Integrität
`sha512-Ba8qCsNXxvfnGJyExbqwstn5IFwq8XC2HkzWmJasttDy0B+wDPhZ6CfwcSpSUcgjChic8VBPQG0yumFhofT0rQ==`), mit
Kopfzeile zur Version und ohne den Verweis auf die Source-Map.

Die Symbole (Pfeile, Hilfe, Link, Schließen, Plus, Papierkorb, Tauschen, Winkel) sind die SVG-Pfade der
gleichnamigen Dateien aus dem npm-Paket `@mdi/svg@7.4.47` (Integrität
`sha512-WQ2gDll12T9WD34fdRFgQVgO8bag3gavrAgJ0frN4phlwdJARpE6gO1YvLEMJR0KKgoc+/Ea/A0Pp11I00xBvw==`), unverändert und
direkt in die Seiten eingebettet; es wird keine Schrift und keine Symboldatei geladen. Urheber: Pictogrammers
(<https://pictogrammers.com/>) und Google (Material Icons), beide unter der Apache License 2.0.

Die App lädt nichts von Dritten nach: Schriften und Bibliothek sind mitgeliefert, es gibt keine CDN-Aufrufe. Die
einzige ausgehende Anfrage ist der Update-Check gegen die GitHub-API (abschaltbar, siehe README).

## Marken- und Betreiberlogos

Die Dateien in `app/example_images/` (Logos der Beispielkonfiguration) sind Marken- und Betreiberlogos und Eigentum der jeweiligen Rechteinhaber
(unter anderem BMW, IONITY, Wien Energie, Salzburg AG, EVN, Mer, OMV, Shell, Kelag, Smatrics). Sie dienen
ausschließlich der Kennzeichnung der entsprechenden Ladekarten und Ladestationen. Die EUPL-1.2 gewährt keine
Marken- oder sonstigen Kennzeichenrechte daran; siehe `LICENSES/LicenseRef-ThirdParty-Logos.txt`.
