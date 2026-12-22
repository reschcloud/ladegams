/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

let DATA = null;

const elPageTitle = document.getElementById("pageTitle");
const elIntroText = document.getElementById("introText");
const elSelect = document.getElementById("operatorSelect");
const elPreferred = document.getElementById("preferredCard");
const elFallback = document.getElementById("fallbackCard");
const elOperatorTitle = document.getElementById("operatorTitle");
const elOperatorInfo = document.getElementById("operatorInfo");
const elRecommendedPill = document.getElementById("recommendedPill");
const elOperatorHeader = document.getElementById("operatorHeader");
const elOperatorLogo = document.getElementById("operatorLogo");
const elErrorState = document.getElementById("errorState");
const elErrorText = document.getElementById("errorText");
const elErrorDetail = document.getElementById("errorDetail");
const elErrorRetry = document.getElementById("errorRetry");
const elStationBar = document.getElementById("stationBar");
const elAppStatus = document.getElementById("appStatus");
const elCardsSection = document.getElementById("cardsSection");
const elInfoDialog = document.getElementById("infoDialog");
const elInfoDialogLogo = document.getElementById("infoDialogLogo");
const elInfoDialogTitle = document.getElementById("infoDialogTitle");
const elInfoDialogText = document.getElementById("infoDialogText");
const elInfoDialogOk = document.getElementById("infoDialogOk");




function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// loadConfig, configErrorText und localImage stehen in config.js.

function renderCard(card, priceText = "", infoText = "") {
  if (!card) return `<div class="muted">-</div>`;

  const name = escapeHtml(card.name);
  const logo = escapeHtml(localImage(card.logo));

  const logoImg = logo
    ? `<img class="logo" src="${logo}" alt="${name} Logo">`
    : `<div class="logo" aria-hidden="true"></div>`;

  let priceHtml = "";
  if (priceText && String(priceText).trim() !== "") {
    priceHtml = `<div class="price-pill">${escapeHtml(priceText)}</div>`;
  }

  let infoHtml = "";
  if (infoText && String(infoText).trim() !== "") {
    infoHtml = `<div class="card-info">${escapeHtml(infoText)}</div>`;
  }

  return `
    <div class="row">
      ${logoImg}
      <div>
        <p class="title">${name}</p>
        ${priceHtml}
        ${infoHtml}
      </div>
    </div>
  `;
}


function setOperatorHeader(operator) {
  // Reset
  elOperatorHeader.classList.add("hidden");
  elOperatorLogo.classList.add("hidden");
  elOperatorTitle.classList.add("hidden");
  elOperatorInfo.classList.add("hidden");

  // Zuerst die Handler der vorigen Station lösen: Ein verspätetes load/error
  // schriebe sonst deren Namen oder Logo in den Kopf der neuen.
  elOperatorLogo.onload = null;
  elOperatorLogo.onerror = null;
  elOperatorLogo.removeAttribute("src");
  elOperatorLogo.alt = "";
  elOperatorTitle.textContent = "";
  elOperatorInfo.textContent = "";

  if (!operator || !operator.name) return;

  elOperatorHeader.classList.remove("hidden");

  const name = operator.name;

  // Betreiber-Info (optional)
  if (operator.operator_info && String(operator.operator_info).trim() !== "") {
    elOperatorInfo.textContent = operator.operator_info;
    elOperatorInfo.classList.remove("hidden");
  }

  // FALL 1: Logo existiert -> versuchen zu laden
  const logo = localImage(operator.logo);
  if (logo) {
    elOperatorLogo.alt = `${name} Logo`;
    elOperatorLogo.onload = () => {
      elOperatorLogo.classList.remove("hidden");
      elOperatorTitle.classList.add("hidden");
    };

    elOperatorLogo.onerror = () => {
      elOperatorLogo.classList.add("hidden");
      elOperatorTitle.textContent = name;
      elOperatorTitle.classList.remove("hidden");
    };

    elOperatorLogo.src = logo;
    return;
  }

  // FALL 2: Kein Logo -> Text anzeigen
  elOperatorTitle.textContent = name;
  elOperatorTitle.classList.remove("hidden");
}




function setRecommendedPill(operatorName) {
  if (operatorName && String(operatorName).trim() !== "") {
    elRecommendedPill.textContent = `Empfohlen für ${operatorName}`;
    elRecommendedPill.classList.remove("hidden");
  } else {
    elRecommendedPill.textContent = "Empfohlen";
    elRecommendedPill.classList.add("hidden");
  }
}

// Betreiber-Hinweis als Modal: erscheint beim Auswählen einer Station und lässt
// sich nur mit "Verstanden" schließen (kein Escape, kein Klick daneben).
function openOperatorInfo(operator) {
  const text = String(operator?.operator_info || "").trim();
  if (!text || !elInfoDialog) return;

  elInfoDialogTitle.textContent = operator.name || "";
  elInfoDialogText.textContent = text;

  const logo = localImage(operator.logo);
  if (logo) {
    elInfoDialogLogo.src = logo;
    elInfoDialogLogo.alt = `${operator.name} Logo`;
    elInfoDialogLogo.classList.remove("hidden");
  } else {
    elInfoDialogLogo.removeAttribute("src");
    elInfoDialogLogo.alt = "";
    elInfoDialogLogo.classList.add("hidden");
  }

  // iOS öffnet die Auswahlliste sonst ein zweites Mal: Beim Schließen eines
  // <dialog> setzt der Browser den Fokus auf das zuletzt fokussierte Element
  // zurück – ist das die <select>, poppt der native Picker wieder auf.
  if (document.activeElement === elSelect) elSelect.blur();

  if (typeof elInfoDialog.showModal === "function") {
    if (!elInfoDialog.open) elInfoDialog.showModal();
  } else {
    elInfoDialog.setAttribute("open", "");
  }

  elInfoDialogOk.focus();
}

function closeOperatorInfo() {
  if (!elInfoDialog) return;

  if (typeof elInfoDialog.close === "function" && elInfoDialog.open) {
    elInfoDialog.close();
  } else {
    elInfoDialog.removeAttribute("open");
  }

  // Der Browser setzt den Fokus erst kurz nach dem Schließen zurück. Deshalb
  // verzögert und bewusst nicht auf die <select> (iOS öffnet dann den nativen
  // Picker erneut), sondern an den Anfang des Inhalts.
  window.setTimeout(() => {
    if (elInfoDialog.open) return;

    if (document.activeElement === elSelect) elSelect.blur();

    const main = document.querySelector("main.app");
    if (main) main.focus({ preventScroll: true });
  }, 150);
}

elInfoDialogOk.addEventListener("click", closeOperatorInfo);
elInfoDialog.addEventListener("cancel", (event) => event.preventDefault());

// Neue Empfehlung für Screenreader ansagen; sehend sieht man die Karten wechseln.
function announceRecommendation(op) {
  const card = op.preferred_card?.name;
  const price = String(op.preferred_card_price || "").trim().replace(/\s*\n\s*/g, ", ");
  elAppStatus.textContent = card
    ? `${op.name}: empfohlen ${card}${price ? `, ${price}` : ""}`
    : `${op.name}: keine Empfehlung`;
}

function onSelectChange(options) {
  const announce = !!(options && options.announce);
  const id = elSelect.value;
  const op = (DATA?.operators || []).find(o => o.id === id);
  if (!op) return;

  elOperatorHeader.classList.add("is-switching");
  elCardsSection.classList.add("is-switching");

  window.setTimeout(() => {

    setOperatorHeader(op);
    setRecommendedPill(op.name);

    elPreferred.innerHTML = renderCard(
      op.preferred_card,
      op.preferred_card_price,
      op.preferred_card_info
    );

    elFallback.innerHTML = renderCard(
      op.fallback_card,
      op.fallback_card_price,
      op.fallback_card_info
    );

    requestAnimationFrame(() => { 
      elOperatorHeader.classList.remove("is-switching");
      elCardsSection.classList.remove("is-switching");
    });

    // Nur bei einer Auswahl durch die Nutzerin, nicht beim ersten Laden.
    // Die kurze Zugabe lässt iOS den nativen Picker erst schließen.
    if (announce) {
      announceRecommendation(op);
      window.setTimeout(() => openOperatorInfo(op), 120);
    }
  }, 140);
}


// Meldet dem Service Worker alle verwendeten Logo-Pfade, damit die Bilder
// nach dem ersten Online-Laden auch offline verfügbar sind.
function warmOfflineCache(data) {
  if (!("serviceWorker" in navigator)) return;

  const urls = new Set();
  const add = (value) => {
    if (typeof value !== "string" || value.trim() === "") return;
    try {
      urls.add(new URL(value, document.baseURI).href);
    } catch (err) {
      /* ungültige URL ignorieren */
    }
  };

  for (const op of data?.operators || []) {
    add(op.logo);
    add(op.preferred_card?.logo);
    add(op.fallback_card?.logo);
  }

  if (!urls.size) return;

  navigator.serviceWorker.ready
    .then((registration) => {
      const worker = registration.active || navigator.serviceWorker.controller;
      if (worker) worker.postMessage({ type: "cache-urls", urls: [...urls] });
    })
    .catch(() => {});
}

async function loadYaml() {
  try {
    // Fehler-Cards ausblenden, echte Cards zeigen
    elErrorState.classList.add("hidden");
    elCardsSection.classList.remove("hidden");
    elStationBar.classList.remove("hidden");

    DATA = await loadConfig();
    warmOfflineCache(DATA);

    // Meta
    const meta = DATA?.meta || {};
    if (meta.page_title) {
      document.title = meta.page_title;
      elPageTitle.textContent = meta.page_title;
    }

    if (meta.intro_text) elIntroText.textContent = meta.intro_text;

    // Betreiber in YAML zählen
    const ops = DATA?.operators || [];
    if (!ops.length) throw configError("content", "Keine Ladestationen eingetragen.");

    // Auswahl von Betreibern befüllen
    elSelect.innerHTML = "";
    for (const op of ops) {
      const opt = document.createElement("option");
      opt.value = op.id;
      opt.textContent = op.name;
      elSelect.appendChild(opt);
    }

    // Immer den ersten Betreiber vorauswählen
    elSelect.value = ops[0].id;
    onSelectChange();

  } catch (err) {
    console.error(err);

    // Nicht anzeigbar: Fehlerkarte zeigen, leere Karten und Auswahl verstecken
    const message = configErrorText(err);
    elCardsSection.classList.add("hidden");
    elOperatorHeader.classList.add("hidden");
    elStationBar.classList.add("hidden");
    elErrorText.textContent = message.text;
    elErrorDetail.textContent = message.detail;
    elErrorState.classList.remove("hidden");
  }
}

elErrorRetry.addEventListener("click", async () => {
  elErrorRetry.disabled = true;
  await loadYaml();
  elErrorRetry.disabled = false;
  // Bei Erfolg verschwindet der Knopf; der Fokus soll nicht verloren gehen.
  if (elErrorState.classList.contains("hidden")) document.querySelector("main.app").focus();
  else elErrorRetry.focus();
});

// Übernimmt eine neue Version des Service Workers, kennt sie noch nicht alle Logos.
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (DATA) warmOfflineCache(DATA);
});

elSelect.addEventListener("change", () => onSelectChange({ announce: true }));
loadYaml();
