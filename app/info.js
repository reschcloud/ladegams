/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

// loadConfig und configErrorText stehen in config.js, der Footer in footer.js.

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

async function loadInfoFromYaml() {
  const elPageTitle = document.getElementById("pageTitle");
  const elIntroText = document.getElementById("introText");

  const elInfoText  = document.getElementById("infoText");

  const elErrorState = document.getElementById("errorState");
  const elErrorText = document.getElementById("errorText");
  const elErrorDetail = document.getElementById("errorDetail");

  try {
    const data = await loadConfig();
    const meta = data.meta || {};

    // Header aus YAML
    const title = meta.page_title || "LADEGAMS.app";
    document.title = `${title} - Info`;
    elPageTitle.textContent = title;
    elIntroText.textContent = meta.intro_text || "";

    // Info-Text: jede Zeile => eigener Absatz
    renderParagraphs(elInfoText, meta.info_page_text || "");

    // Datenschutz, Impressum, Footer (footer.js)
    fillFooterLinks(meta);

    // Fehler aus
    elErrorState.classList.add("hidden");
    elErrorText.textContent = "";

  } catch (e) {
    console.warn(e);
    const message = configErrorText(e);
    elErrorText.textContent = message.text;
    elErrorDetail.textContent = message.detail;
    elErrorState.classList.remove("hidden");
    fillFooterLinks({});
  }
}

document.getElementById("errorRetry").addEventListener("click", loadInfoFromYaml);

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
