# Fremdbestandteile

LADEGAMS selbst steht unter der EUPL-1.2 (siehe [LICENSE](LICENSE)). Mitgeliefert werden diese Fremdbestandteile;
sie behalten ihre Lizenzen. Die Lizenztexte liegen neben den Dateien und in [LICENSES/](LICENSES/); maschinenlesbar
in [REUSE.toml](REUSE.toml).

| Bestandteil | Version | Lizenz | Dateien | Lizenztext |
|---|---|---|---|---|
| js-yaml | 4.1.1 | MIT | `app/js-yaml/js-yaml.min.js` | `app/js-yaml/LICENSE` |
| SUSE-Font (variable Schrift, normal und kursiv) | – | SIL Open Font License 1.1 | `app/fonts/suse/SUSE[wght].ttf`, `app/fonts/suse/SUSE-Italic[wght].ttf` | `app/fonts/suse/OFL.txt` |

Die App lädt nichts von Dritten nach: Schriften und Bibliothek sind mitgeliefert, es gibt keine CDN-Aufrufe. Die
einzige ausgehende Anfrage ist der Update-Check gegen die GitHub-API (abschaltbar, siehe README).

## Marken- und Betreiberlogos

Die Dateien in `app/custom_images/` sind Marken- und Betreiberlogos und Eigentum der jeweiligen Rechteinhaber
(unter anderem BMW, IONITY, Wien Energie, Salzburg AG, EVN, Mer, OMV, Shell, Kelag, Smatrics). Sie dienen
ausschließlich der Kennzeichnung der entsprechenden Ladekarten und Ladestationen. Die EUPL-1.2 gewährt keine
Marken- oder sonstigen Kennzeichenrechte daran; siehe `LICENSES/LicenseRef-ThirdParty-Logos.txt`.
