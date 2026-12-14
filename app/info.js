/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

// Nur absolute Web- und Mail-Links übernehmen; "javascript:" und Ähnliches
// würden sonst beim Antippen im Kontext der App ausgeführt, und ein relativer
// Pfad könnte auf eine Datei dieses Servers zeigen.
function safeLink(value) {
  const text = String(value || "").trim();
  if (!/^(https?:\/\/|mailto:)/i.test(text)) return "";
  try {
    const url = new URL(text, document.baseURI);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : "";
  } catch (err) {
    return "";
  }
}

function renderParagraphs(containerEl, text) {
  containerEl.innerHTML = "";

  const raw = String(text || "").trim();
  if (!raw) return;

  // Jede Zeile => Absatz (leere Zeilen werden ignoriert)
  const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    containerEl.appendChild(p);
  }
}

// Eigene Konfiguration, sonst das mitgelieferte Beispiel (ADR 0008). Nur wenn
// es die Datei nicht gibt – bei einem Server- oder Netzfehler wäre das Beispiel
// irreführend. Manche Server antworten auf fehlende Dateien mit der Startseite
// (Status 200, HTML); das zählt ebenfalls als "nicht vorhanden".
function configMissing(res) {
  return res.status === 404 || (res.ok && /text\/html/i.test(res.headers.get("Content-Type") || ""));
}

async function fetchConfigText() {
  const res = await fetch("./custom_data.yaml", { cache: "no-store" });
  if (configMissing(res)) {
    const example = await fetch("./custom_data.example.yaml", { cache: "no-store" });
    if (!example.ok) throw new Error(`HTTP ${example.status}`);
    return example.text();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function loadInfoFromYaml() {
  const elPageTitle = document.getElementById("pageTitle");
  const elIntroText = document.getElementById("introText");

  const elInfoText  = document.getElementById("infoText");

  const elFooter    = document.getElementById("infoFooter");
  const elPrivacy   = document.getElementById("privacyLink");
  const elImprint   = document.getElementById("imprintLink");
  const elSep       = document.getElementById("linksSep");

  const elErrorState = document.getElementById("errorState");
  const elErrorText  = document.getElementById("errorText");

  try {
    const yamlText = await fetchConfigText();
    const data = jsyaml.load(yamlText);
    const meta = data?.meta || {};

    // Header aus YAML
    const title = meta.page_title || "LADEGAMS.app";
    document.title = `${title} - Info`;
    elPageTitle.textContent = title;
    elIntroText.textContent = meta.intro_text || "";

    // Info-Text: jede Zeile => eigener Absatz
    renderParagraphs(elInfoText, meta.info_page_text || "");

    // Footer-Links (nur anzeigen, wenn befüllt)
    const ds = safeLink(meta.info_page_datenschutz_url);
    const im = safeLink(meta.info_page_impressum_url);

    let shown = 0;

    if (ds) {
    elPrivacy.href = ds;
    elPrivacy.classList.remove("hidden");
    shown++;
    } else {
    elPrivacy.classList.add("hidden");
    }

    if (im) {
    elImprint.href = im;
    elImprint.classList.remove("hidden");
    shown++;
    } else {
    elImprint.classList.add("hidden");
    }

    // Separator zwischen Datenschutz und Impressum
    const sep1 = document.getElementById("linksSep1");
    if (ds && im) sep1.classList.remove("hidden");
    else sep1.classList.add("hidden");

    // Footer zeigen, sobald *irgendein* Inhalt da ist
    // (ladegams.app zählt immer mit)
    elFooter.classList.remove("hidden");


    // Fehler aus
    elErrorState.classList.add("hidden");
    elErrorText.textContent = "";

  } catch (e) {
    console.warn(e);
    elErrorText.textContent =
      navigator.onLine === false
        ? "Die App ist offline und es sind noch keine Daten gespeichert. Bitte stelle eine Internetverbindung her und lade die Seite erneut."
        : "Die Datei „custom_data.yaml“ konnte nicht geladen werden. Bitte prüfen, ob sie im gleichen Verzeichnis liegt und vom Webserver ausgeliefert wird.";
    elErrorState.classList.remove("hidden");
  }
}

// Installierte Version anzeigen (immer sichtbar, unabhängig von der Konfiguration).
function showVersion() {
  const el = document.getElementById("appVersion");
  if (!el) return;

  el.textContent =
    typeof APP_VERSION === "string" && APP_VERSION.trim() !== ""
      ? APP_VERSION
      : "Entwicklungsstand";
}

// Update-Hinweis und Abschalter (reschcloud-Standard, Abschnitt 4).
function setUpUpdateCheck() {
  const hint = document.getElementById("updateHint");
  const link = document.getElementById("updateLink");
  const dot = document.getElementById("updateDot");
  const dismiss = document.getElementById("updateDismiss");
  const toggle = document.getElementById("updateCheckToggle");
  const versionLabel = document.getElementById("updateVersion");

  if (
    !hint ||
    !link ||
    !dot ||
    !dismiss ||
    !toggle ||
    typeof UpdateCheck === "undefined" ||
    typeof APP_VERSION !== "string"
  ) {
    return;
  }

  let pending = null;

  const hideHint = () => {
    hint.classList.add("hidden");
    dot.classList.add("hidden");
  };

  const showHint = (update) => {
    pending = update;
    link.textContent = `Version ${update.version} ist verfügbar`;
    link.href = safeLink(update.url) || "#";
    if (versionLabel) versionLabel.textContent = update.version;
    hint.classList.remove("hidden");
    dot.classList.remove("hidden");
  };

  toggle.checked = UpdateCheck.isEnabled();
  toggle.addEventListener("change", async () => {
    UpdateCheck.setEnabled(toggle.checked);
    if (!toggle.checked) {
      hideHint();
      return;
    }

    const update = await UpdateCheck.check(APP_VERSION, { force: true });
    if (update) showHint(update);
    else hideHint();
  });

  dismiss.addEventListener("click", () => {
    if (pending) UpdateCheck.dismiss(pending.version);
    hideHint();
  });

  UpdateCheck.check(APP_VERSION)
    .then((update) => {
      if (update) showHint(update);
    })
    .catch(() => {});
}

showVersion();
setUpUpdateCheck();
loadInfoFromYaml();

// Zurück: Kam man aus der App, wie die Zurück-Taste (Auswahl bleibt erhalten);
// sonst einfach zur Startseite (href="index.html").
document.getElementById("backLink")?.addEventListener("click", (event) => {
  let fromApp = false;
  try {
    fromApp = new URL(document.referrer).origin === location.origin;
  } catch (err) {
    fromApp = false;
  }
  if (fromApp && history.length > 1) {
    event.preventDefault();
    history.back();
  }
});
