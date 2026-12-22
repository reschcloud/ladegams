/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Oberfläche des Konfigurations-Editors. Die Logik (YAML, ZIP, Prüfungen)
 * steckt in editor-lib.js; hier geht es nur um DOM und Dateien.
 *
 * Ohne PHP wird nichts hochgeladen: Dateien werden im Browser gelesen, das
 * Ergebnis wird als Download angeboten. Mit PHP speichert editor-api.php.
 */

(function () {
  "use strict";

  // Nie in einem fremden Rahmen arbeiten (Clickjacking): Die Seite bleibt leer.
  if (window.top !== window.self) {
    document.documentElement.hidden = true;
    return;
  }

  const L = window.EditorLib;
  const $ = (id) => document.getElementById(id);

  let model = L.emptyModel();
  let logoFiles = new Map(); // Zielpfad → { name, bytes }
  let logoStatus = new Map(); // Zielpfad → "ok" | "missing"
  let logoErrors = new Map(); // "kind:index" → Meldung am Logo-Eintrag
  let loadError = "";
  let initialLoading = document.body.classList.contains("ed-loading");
  let manualMessageKind = "";
  let serverSaveNotice = false;
  let previewUrls = [];
  let previewIndex = 0;
  let dirty = false; // ungespeicherte Änderungen
  let changes = 0; // zählt jede Änderung; so fällt auf, was während des Speicherns dazukam
  let loadFailed = false; // das Laden vom Server ist gescheitert: "Erneut laden" anbieten
  let saving = false; // Speichern auf dem Server läuft
  const usedCardKeys = new Set(); // einmal vergebene Kartenschlüssel dieser Sitzung

  /* ------------------------------------------------------------- Helfer */

  // Symbole aus Material Design Icons 7.4.47, nur die benötigten Pfade;
  // siehe THIRD_PARTY_NOTICES.md.
  // SPDX-SnippetBegin
  // SPDX-SnippetCopyrightText: Pictogrammers and Google (Material Design Icons)
  // SPDX-License-Identifier: Apache-2.0
  const ICONS = {
    "arrow-up": "M13,20H11V8L5.5,13.5L4.08,12.08L12,4.16L19.92,12.08L18.5,13.5L13,8V20Z",
    "arrow-down": "M11,4H13V16L18.5,10.5L19.92,11.92L12,19.84L4.08,11.92L5.5,10.5L11,16V4Z",
    "trash-can-outline":
      "M9,3V4H4V6H5V19A2,2 0 0,0 7,21H17A2,2 0 0,0 19,19V6H20V4H15V3H9M7,6H17V19H7V6M9,8V17H11V8H9M13,8V17H15V8H13Z",
    "swap-horizontal": "M21,9L17,5V8H10V10H17V13M7,11L3,15L7,19V16H14V14H7V11Z",
    "chevron-down": "M7.41,8.58L12,13.17L16.59,8.58L18,10L12,16L6,10L7.41,8.58Z",
    "chevron-right": "M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z",
    plus: "M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z"
  };
  // SPDX-SnippetEnd

  function icon(name) {
    return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONS[name]}"/></svg>`;
  }

  // Feste Knöpfe in editor.html mit data-icon bekommen ihr Symbol vorangestellt.
  for (const el of document.querySelectorAll("[data-icon]")) {
    el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  }

  function esc(value) {
    return String(value === undefined || value === null ? "" : value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function setPath(path, value) {
    const parts = path.split(".");
    let target = model;
    for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]];
    target[parts[parts.length - 1]] = value;
  }

  function move(list, from, to) {
    if (to < 0 || to >= list.length) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent.trim();
      button.disabled = true;
      button.textContent = label || "Lädt …";
      button.setAttribute("aria-busy", "true");
    } else {
      if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
      button.disabled = false;
      button.setAttribute("aria-busy", "false");
    }
  }

  function releasePreviewUrls() {
    for (const url of previewUrls) URL.revokeObjectURL(url);
    previewUrls = [];
  }

  // Angehängte Datei als Objekt-URL, sonst der Pfad aus der Konfiguration –
  // aber nur, wenn er auf diesem Server liegt: Auch die Vorschau lädt nichts
  // von fremden Servern.
  function logoSrc(path) {
    const file = logoFiles.get(path);
    if (!file) return L.isLocalPath(path) ? path : "";
    // Eine Objekt-URL je angehängter Datei – Vorschau und Listen teilen sie.
    if (!file.url) {
      file.url = URL.createObjectURL(new Blob([file.bytes], file.type ? { type: file.type } : {}));
      previewUrls.push(file.url);
    }
    return file.url;
  }

  const LOGO_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".svg"];
  // Höchstgröße je Logo; der Server meldet sein tatsächliches Limit
  // (post_max_size kann kleiner sein).
  let logoMaxBytes = 2 * 1024 * 1024;

  function megabytes(bytes) {
    return `${(bytes / 1024 / 1024).toLocaleString("de-AT", { maximumFractionDigits: 1 })} MB`;
  }

  // SVG im Browser genauso neu aufbauen wie der Server (Positivliste in
  // editor-lib.js). Liefert { bytes, removed } oder { problem }.
  function cleanSvg(bytes) {
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
    } catch (err) {
      return { problem: "kein gültiger UTF-8-Text" };
    }
    const problem = L.svgTextProblem(text);
    if (problem) return { problem };
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    if (doc.getElementsByTagName("parsererror").length) return { problem: "kein gültiges XML" };
    try {
      const result = L.sanitizeSvg(doc);
      return { bytes: new TextEncoder().encode(result.svg), removed: result.removed };
    } catch (err) {
      return { problem: err.message };
    }
  }

  // Angehängte Logos, auf die das Modell noch verweist (verwaiste fallen weg).
  function attachedLogos() {
    const paths = L.logoReferences(model);
    return [...logoFiles].filter(([path]) => paths.has(path));
  }

  // Logos zur Auswahl: jeder Pfad einmal, in der Reihenfolge der Konfiguration,
  // mit den Einträgen, die ihn verwenden. Neue Anhänge zählen mit, sobald ein
  // Eintrag auf sie verweist (sie werden beim Speichern einmal hochgeladen).
  // Web-verwaltet kommen die Logos auf dem Server dazu, die kein Eintrag
  // (mehr) verwendet (Aktion "logos", ADR 0010).
  function logoChoices() {
    const byPath = new Map();
    const keyOf = (path) => path.replace(/^\.\//, "");
    const add = (path, name) => {
      if (!path) return;
      const key = keyOf(path);
      if (!byPath.has(key)) byPath.set(key, { path, users: [] });
      const users = byPath.get(key).users;
      if (name && !users.includes(name)) users.push(name); // CPO und Karte heißen oft gleich
    };
    model.operators.forEach((op, i) => add(op.logo, op.name || `Ladestation ${i + 1}`));
    model.cards.forEach((card) => add(card.logo, cardLabel(card)));
    if (plainView()) serverLogos.forEach((path) => add(path, ""));
    return [...byPath.values()].filter((choice) => L.isLocalPath(choice.path));
  }

  let serverLogos = []; // Pfade der Logos in custom_images/ laut Server
  let serverLogosError = "";
  let logoTarget = null; // { kind, index } des Eintrags, für den gewählt wird
  let shownChoices = [];
  let logoDialogFilter = "all";

  async function loadServerLogos() {
    let next = [];
    let error = "";
    if (plainView() && server.authenticated) {
      try {
        next = ((await api("logos")).logos || []).map((name) => L.CARD_LOGO_DIR + name);
      } catch (err) {
        next = [];
        error = "Vorhandene Logos konnten nicht vom Server geladen werden.";
      }
    }
    const changed = next.join("\n") !== serverLogos.join("\n");
    serverLogos = next;
    serverLogosError = error;
    // Nur neu aufbauen, wenn sich etwas ändert – sonst verlöre ein Feld den Fokus.
    if (changed) {
      captureAndRender(() => {
        renderCards();
        renderOperators();
      });
    }
    if ($("logoDialog").open) {
      if (changed) shownChoices = logoChoices();
      renderLogoChoices();
    }
  }

  function renderLogoChoices() {
    if (!logoTarget) return;
    const entry =
      logoTarget.kind === "cards" ? model.cards[logoTarget.index] : model.operators[logoTarget.index];
    if (!entry) return;

    const web = plainView();
    const query = $("logoSearch").value.trim().toLowerCase();
    const unusedNumbers = new Map();
    let unusedCount = 0;
    for (const choice of shownChoices) {
      if (!choice.users.length) unusedNumbers.set(choice.path, ++unusedCount);
    }

    const matches = shownChoices.filter((choice) => {
      if (logoDialogFilter === "used" && !choice.users.length) return false;
      if (logoDialogFilter === "unused" && choice.users.length) return false;
      if (!query) return true;
      const unusedLabel = `nicht verwendetes logo ${unusedNumbers.get(choice.path)}`;
      const haystack = [...choice.users, web ? "" : choice.path, unusedLabel].join(" ").toLowerCase();
      return haystack.includes(query);
    });

    $("logoChoices").innerHTML = matches
      .map((choice) => {
        const i = shownChoices.indexOf(choice);
        const current = choice.path === entry.logo;
        const missing = logoStatus.get(choice.path) === "missing";
        const unused = !choice.users.length;
        return `
        <button type="button" class="ed-logo-choice${current ? " ed-logo-choice--current" : ""}"
                data-action="logo-use" data-choice="${i}" aria-pressed="${current ? "true" : "false"}">
          <img src="${esc(logoSrc(choice.path))}" alt="">
          <span class="ed-logo-choice-users">${unused
            ? `<span class="ed-logo-choice-note">Nicht verwendetes Logo ${unusedNumbers.get(choice.path)}</span>`
            : esc(choice.users.join(", "))}</span>
          ${current ? `<span class="ed-logo-choice-badge">Aktuell</span>` : ""}
          ${missing ? `<span class="ed-logo-choice-note ed-fileinfo--bad">Fehlt auf dem Server</span>` : ""}
          ${web ? "" : `<span class="ed-logo-choice-note">${esc(choice.path)}</span>`}
        </button>`;
      })
      .join("");

    const empty = $("logoEmpty");
    empty.textContent = shownChoices.length ? "Keine passenden Logos gefunden." : "Keine Logos vorhanden.";
    empty.classList.toggle("hidden", matches.length > 0);

    const message = $("logoChoicesMessage");
    const retry = $("logoRetry");
    message.textContent = serverLogosError || "";
    message.classList.toggle("hidden", !serverLogosError);
    retry.classList.toggle("hidden", !serverLogosError);

    document.querySelectorAll("[data-logo-filter]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.getAttribute("data-logo-filter") === logoDialogFilter));
    });
  }

  function openLogoDialog(kind, index) {
    const entry = kind === "cards" ? model.cards[index] : model.operators[index];
    if (!entry) return;
    logoTarget = { kind, index };
    shownChoices = logoChoices();
    logoDialogFilter = "all";
    $("logoSearch").value = "";
    renderLogoChoices();
    $("logoDialog").showModal();
    $("logoSearch").focus();
  }

  $("logoDialogClose").addEventListener("click", () => $("logoDialog").close());
  // Esc schließt immer – auch wenn der Fokus im Suchfeld steht und der Browser
  // dort normalerweise zuerst nur die Suche leert.
  $("logoDialog").addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    $("logoDialog").close();
  });
  // Klick auf den echten Backdrop schließt; Klicks auf Innenabstand nicht.
  $("logoDialog").addEventListener("click", (event) => {
    if (event.target !== $("logoDialog")) return;
    const rect = $("logoDialog").getBoundingClientRect();
    const outside =
      event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) $("logoDialog").close();
  });
  $("logoSearch").addEventListener("input", renderLogoChoices);
  document.querySelectorAll("[data-logo-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      logoDialogFilter = button.getAttribute("data-logo-filter");
      renderLogoChoices();
    });
  });
  $("logoRetry").addEventListener("click", () => {
    $("logoRetry").disabled = true;
    loadServerLogos().finally(() => {
      $("logoRetry").disabled = false;
    });
  });

  function markDirty() {
    dirty = true;
    changes += 1;
    if (serverSaveNotice) serverMessage("", "");
    if (manualMessageKind === "ok" || manualMessageKind === "info") manualMessage("", "");
    showDirty();
  }

  function confirmDiscard() {
    if (!dirty) return true;
    const action =
      mode === "web"
        ? "zuerst „Speichern“ oder „Als YAML exportieren (Sicherungskopie)“"
        : mode === "manual"
          ? "zuerst „ZIP mit Logos …“ oder „Nur YAML“ herunterladen"
          : "zuerst „Als YAML exportieren (Sicherungskopie)“";
    return window.confirm(`Es gibt ungespeicherte Änderungen. Verwerfen? (Abbrechen: ${action}.)`);
  }

  window.addEventListener("beforeunload", (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });

  // Die erzeugte YAML muss sich wieder einlesen lassen – sonst zeigte die App
  // allen Nutzer:innen nur die Fehlerkarte.
  function yamlProblem(text) {
    try {
      jsyaml.load(text);
      return "";
    } catch (err) {
      return `Die erzeugte Konfiguration ist kein gültiges YAML (${err.message.split("\n")[0]}). ` +
        "Bitte den zuletzt geänderten Text prüfen.";
    }
  }

  function zipPathFor(path) {
    const clean = String(path || "").replace(/^\.\//, "").replace(/^\/+/, "");
    if (clean.startsWith("custom_images/")) return clean;
    return `custom_images/${clean.split("/").pop() || "logo.png"}`;
  }

  /* ---------------------------------------------------------- Darstellung */

  function renderMeta() {
    document.querySelectorAll("[data-bind^='meta.']").forEach((input) => {
      const path = input.getAttribute("data-bind").slice(5);
      input.value = model.meta[path] || "";
    });
  }

  function entryDisplayName(kind, index) {
    const entry = kind === "cards" ? model.cards[index] : model.operators[index];
    if (!entry) return "";
    return entry.name || (kind === "cards" ? `Karte ${index + 1}` : `Ladestation ${index + 1}`);
  }

  function logoRow(kind, index, value) {
    const file = logoFiles.get(value);
    const status = logoStatus.get(value);
    const web = plainView();
    const entryName = entryDisplayName(kind, index);
    const note = file
      ? web
        ? "Neues Logo – wird beim Speichern hochgeladen"
        : `Angehängt: ${esc(file.name)}`
      : status === "ok"
        ? web ? "" : "Auf dem Server vorhanden"
        : status === "missing"
          ? web ? "Logo fehlt auf dem Server – bitte neu hochladen" : "Auf dem Server nicht gefunden"
          : "";
    const pickLabel = value ? "Logo ersetzen …" : "Logo hochladen …";
    const canChoose = logoChoices().some((choice) => choice.path !== value);
    const error = logoErrors.get(`${kind}:${index}`);

    // Ein echter Button öffnet die (unsichtbare) Dateiauswahl – so geht es auch
    // mit der Tastatur.
    return `
      <div class="ed-logo-block">
        <div class="ed-row ed-row--wrap ed-logo">
          <input type="file" class="sr-only" tabindex="-1" aria-hidden="true"
                 accept="${LOGO_EXTENSIONS.join(",")}" data-logo="${kind}" data-index="${index}">
          <button type="button" class="ed-button ed-button--small" data-action="logo-pick"
                  data-kind="${kind}" data-index="${index}"
                  aria-label="${pickLabel} für „${esc(entryName)}“">${pickLabel}</button>
          ${canChoose
            ? `<button type="button" class="ed-button ed-button--small" data-action="logo-choose"
                       data-kind="${kind}" data-index="${index}"
                       aria-label="Vorhandenes Logo für „${esc(entryName)}“ wählen">Vorhandenes …</button>`
            : ""}
          <span class="ed-fileinfo ${status === "missing" ? "ed-fileinfo--bad" : ""}">${note}</span>
          ${file || (web && value)
            ? `<button type="button" class="ed-button ed-button--small ed-button--ghost"
                       data-action="${file ? "logo-detach" : "logo-clear"}" data-kind="${kind}" data-index="${index}"
                       aria-label="Logo von „${esc(entryName)}“ entfernen">
                 Logo entfernen
               </button>`
            : ""}
        </div>
        ${error ? `<p class="ed-inline-error" role="alert">${esc(error)}</p>` : ""}
      </div>
    `;
  }

  // Kleines Logo in der Zeile: erkennt man schneller als jeden Pfad.
  function thumb(path) {
    const src = path ? logoSrc(path) : "";
    if (!src) return `<span class="ed-thumb ed-thumb--empty" aria-hidden="true"></span>`;
    return `<img class="ed-thumb" src="${esc(src)}" alt="">`;
  }

  // Kopfzeile eines Eintrags. Beide Listen (Stationen und Karten) lassen sich
  // auf- und zuklappen; der Titel ist eine Überschrift, der Button nennt sein Ziel.
  function itemHead(kind, index, count, title, subtitle, logo, open) {
    const name = esc(title);
    const bodyId = `${kind}Body${index}`;
    const titleId = `${kind}Title${index}`;
    return `
      <div class="ed-item-head">
        <h3 class="ed-item-heading">
          <button type="button" class="ed-item-toggle" data-action="toggle-${kind}"
                  data-index="${index}" aria-expanded="${open ? "true" : "false"}"
                  aria-controls="${bodyId}">
            ${thumb(logo)}
            <span class="ed-item-text">
              <span class="ed-item-title" id="${titleId}">${name}</span>
              ${subtitle ? `<span class="ed-item-sub">${esc(subtitle)}</span>` : ""}
            </span>
            <span class="ed-item-chevron">${icon(open ? "chevron-down" : "chevron-right")}</span>
          </button>
        </h3>
        <div class="ed-item-actions">
          <button type="button" data-action="${kind}-up" data-index="${index}"
                  aria-label="„${name}“ nach oben"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
          <button type="button" data-action="${kind}-down" data-index="${index}"
                  aria-label="„${name}“ nach unten"${index === count - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
          <button type="button" class="ed-remove" data-action="${kind}-remove" data-index="${index}"
                  aria-label="„${name}“ löschen">${icon("trash-can-outline")}</button>
        </div>
      </div>
    `;
  }

  function renderCards() {
    const list = $("cardsList");
    if (!model.cards.length) {
      list.innerHTML = `
        <div class="ed-empty">
          <p>Noch keine Karte.</p>
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-card">${icon("plus")}Karte hinzufügen</button>
        </div>`;
      return;
    }

    list.innerHTML = model.cards
      .map((card, index) => {
        const title = card.name || `Karte ${index + 1}`;
        const open = card._open === true;
        return `
      <section class="ed-item ed-item--card${open ? " ed-item--open" : ""}"
               aria-labelledby="cardTitle${index}">
        ${itemHead("card", index, model.cards.length, title, "", card.logo, open)}
        <div class="ed-item-body${open ? "" : " hidden"}" id="cardBody${index}">
          <div class="ed-grid ed-grid--card${plainView() ? " ed-grid--plain" : ""}">
            <label class="ed-field">
              <span>Name</span>
              <input type="text" data-bind="cards.${index}.name" value="${esc(card.name)}"
                     required aria-required="true">
              <span class="ed-required" aria-hidden="true">Pflichtfeld</span>
            </label>
            ${plainView() ? "" : `<label class="ed-field">
              <span>Logo-Pfad</span>
              <input type="text" data-bind="cards.${index}.logo" value="${esc(card.logo)}"
                     placeholder="./custom_images/karte.svg">
              <small class="ed-note">Optional; Pfad beginnt mit ./custom_images/.</small>
            </label>`}
          </div>
          ${logoRow("cards", index, card.logo)}
        </div>
      </section>
    `;
      })
      .join("");
  }

  // Anzeigename einer Karte; ohne Namen "Karte <n>" statt des internen Schlüssels.
  function cardLabel(card) {
    return card.name || `Karte ${model.cards.indexOf(card) + 1}`;
  }

  function cardOptions(selected) {
    const options = [`<option value="">— keine —</option>`];
    for (const card of model.cards) {
      options.push(
        `<option value="${esc(card.key)}"${card.key === selected ? " selected" : ""}>${esc(
          cardLabel(card)
        )}</option>`
      );
    }
    return options.join("");
  }

  function slotFields(index, which, label, slot) {
    return `
        <fieldset class="ed-slot">
          <legend>${label}</legend>
          <label class="ed-field">
            <span>Karte</span>
            <select data-bind="operators.${index}.${which}.card">
              ${cardOptions(slot.card)}
            </select>
          </label>
          <label class="ed-field">
            <span>Preis</span>
            <textarea rows="1" data-bind="operators.${index}.${which}.price"
                      aria-describedby="priceNote${index}${which}">${esc(slot.price)}</textarea>
            <small class="ed-note" id="priceNote${index}${which}">Optional; z. B. 0,45 €/kWh, mehrzeilig möglich.</small>
          </label>
          <label class="ed-field">
            <span>Hinweis</span>
            <textarea rows="2" data-bind="operators.${index}.${which}.info">${esc(slot.info)}</textarea>
          </label>
        </fieldset>`;
  }

  function operatorSubtitle(op) {
    return [op.preferred.card, op.fallback.card]
      .map((key) => {
        const card = model.cards.find((entry) => entry.key === key);
        return card ? cardLabel(card) : "—";
      })
      .join(" / ");
  }

  function renderOperators() {
    const list = $("operatorsList");
    if (!model.operators.length) {
      list.innerHTML = `
        <div class="ed-empty">
          <p>Noch keine Ladestation.</p>
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-operator">${icon("plus")}Ladestation hinzufügen</button>
        </div>`;
      return;
    }

    list.innerHTML = model.operators
      .map((op, index) => {
        const open = op._open === true;
        const title = op.name || `Ladestation ${index + 1}`;

        return `
      <section class="ed-item${open ? " ed-item--open" : ""}" aria-labelledby="opTitle${index}">
        ${itemHead("op", index, model.operators.length, title, operatorSubtitle(op), op.logo, open)}
        <div class="ed-item-body${open ? "" : " hidden"}" id="opBody${index}">

        <div class="ed-grid">
          <label class="ed-field">
            <span>Name</span>
            <input type="text" data-bind="operators.${index}.name" value="${esc(op.name)}"
                   required aria-required="true">
            <span class="ed-required" aria-hidden="true">Pflichtfeld</span>
          </label>
          ${plainView() ? "" : `<label class="ed-field">
            <span>ID</span>
            <input type="text" data-bind="operators.${index}.id" value="${esc(op.id)}"
                   aria-describedby="opIdNote${index}" required aria-required="true">
            <small class="ed-note" id="opIdNote${index}">Intern, muss eindeutig sein – Pflichtfeld.</small>
          </label>`}
        </div>

        <div class="ed-grid">
          <div class="ed-field-stack">
            ${plainView() ? `<span class="ed-field"><span>Logo</span></span>` : `<label class="ed-field">
              <span>Logo-Pfad</span>
              <input type="text" data-bind="operators.${index}.logo" value="${esc(op.logo)}"
                     placeholder="./custom_images/betreiber.svg">
              <small class="ed-note">Optional; Pfad beginnt mit ./custom_images/.</small>
            </label>`}
            ${logoRow("operators", index, op.logo)}
          </div>
          <label class="ed-field">
            <span>Betreiber-Info</span>
            <textarea rows="3" data-bind="operators.${index}.operator_info"
                      aria-describedby="opInfoNote${index}">${esc(op.operator_info)}</textarea>
            <small class="ed-note" id="opInfoNote${index}">Optional – erscheint beim Auswählen und muss bestätigt werden.</small>
          </label>
        </div>

        <div class="ed-slots">
          ${slotFields(index, "preferred", "Empfohlene Karte", op.preferred)}
          <button type="button" class="ed-swap" data-action="op-swap" data-index="${index}"
                  aria-label="Empfohlene und alternative Karte für „${esc(title)}“ tauschen" title="Tauschen">
            ${icon("swap-horizontal")}
          </button>
          ${slotFields(index, "fallback", "Alternative", op.fallback)}
        </div>

        </div>
      </section>
    `;
      })
      .join("");
  }

  function renderPreviewSelect() {
    const select = $("previewSelect");
    if (previewIndex >= model.operators.length) previewIndex = 0;

    select.innerHTML = model.operators.length
      ? model.operators
          .map(
            (op, index) =>
              `<option value="${index}"${index === previewIndex ? " selected" : ""}>${esc(
                op.name || `Ladestation ${index + 1}`
              )}</option>`
          )
          .join("")
      : `<option value="">— keine Ladestation —</option>`;
    select.disabled = !model.operators.length;
  }

  function previewCard(slot) {
    const card = model.cards.find((entry) => entry.key === slot.card);
    if (!card) {
      return `<div class="ed-empty ed-empty--preview">Keine Karte gewählt – bitte in der Ladestation zuordnen.</div>`;
    }

    const logo = card.logo
      ? `<img class="logo" src="${esc(logoSrc(card.logo))}" alt="${esc(card.name || "Logo")}">`
      : `<div class="logo" aria-hidden="true"></div>`;

    const price = slot.price.trim()
      ? `<div class="price-pill">${esc(slot.price)}</div>`
      : "";
    const info = slot.info.trim() ? `<div class="card-info">${esc(slot.info)}</div>` : "";

    return `
      <div class="row">
        ${logo}
        <div>
          <p class="title">${esc(card.name)}</p>
          ${price}
          ${info}
        </div>
      </div>
    `;
  }

  function renderPreview() {
    const box = $("previewBox");
    const op = model.operators[previewIndex];

    if (!op) {
      box.innerHTML = `<p class="ed-empty">Sobald eine Ladestation existiert, erscheint hier die Vorschau.</p>`;
      return;
    }

    const logo = op.logo
      ? `<img class="operator-logo" src="${esc(logoSrc(op.logo))}" alt="">`
      : `<div class="operator-title">${esc(op.name)}</div>`;

    box.innerHTML = `
      <div class="operator-header">
        ${logo}
        ${op.operator_info ? `<div class="operator-info">${esc(op.operator_info)}</div>` : ""}
      </div>

      <div class="cards">
        <article class="card-shell card-shell--primary" aria-label="Empfohlene Karte">
          <div class="shell-head">
            <div class="shell-title">LADEKARTE</div>
            <div class="chip chip--ok">Empfohlen für ${esc(op.name || "…")}</div>
          </div>
          <div class="card-inner">${previewCard(op.preferred)}</div>
        </article>

        <article class="card-shell card-shell--secondary" aria-label="Alternative Karte">
          <div class="shell-head">
            <div class="shell-title">LADEKARTE ALTERNATIV</div>
          </div>
          <div class="card-inner">${previewCard(op.fallback)}</div>
        </article>
      </div>
    `;
  }

  function plural(count, singular, pluralForm) {
    return count === 1 ? singular : pluralForm;
  }

  function countText(errors, warnings) {
    if (!errors && !warnings) return "Keine Probleme";
    return `${errors} ${plural(errors, "Fehler", "Fehler")}, ${warnings} ${plural(warnings, "Hinweis", "Hinweise")}`;
  }

  function applyFieldErrors(issues) {
    const byPath = new Map();
    for (const issue of issues) {
      if (!issue.path) continue;
      const previous = byPath.get(issue.path);
      if (!previous || (previous.level !== "error" && issue.level === "error")) {
        byPath.set(issue.path, issue);
      }
    }
    document.querySelectorAll(".ed-field-error").forEach((node) => node.remove());

    for (const field of document.querySelectorAll("[data-bind]")) {
      const path = field.getAttribute("data-bind");
      if (!("baseDescribedby" in field.dataset)) {
        field.dataset.baseDescribedby = field.getAttribute("aria-describedby") || "";
      }
      const base = field.dataset.baseDescribedby.trim();
      const issue = byPath.get(path);
      const oldId = field.dataset.fieldErrorId;
      const container = field.closest(".ed-field");

      if (oldId) {
        const remaining = (field.getAttribute("aria-describedby") || "")
          .split(/\s+/)
          .filter((id) => id && id !== oldId);
        if (remaining.length) field.setAttribute("aria-describedby", remaining.join(" "));
        else field.removeAttribute("aria-describedby");
      }
      if (!issue || !container) {
        field.removeAttribute("aria-invalid");
        field.removeAttribute("data-field-warning");
        delete field.dataset.fieldErrorId;
        continue;
      }

      const id = `fieldError-${path.replace(/[^a-z0-9]+/gi, "-")}`;
      const message = document.createElement("small");
      message.className = `ed-field-error${issue.level === "warn" ? " ed-field-error--warn" : ""}`;
      message.id = id;
      message.textContent = issue.message;
      container.appendChild(message);

      field.dataset.fieldErrorId = id;
      if (issue.level === "error") field.setAttribute("aria-invalid", "true");
      else field.setAttribute("data-field-warning", "true");
      const described = [base, id].filter(Boolean).join(" ");
      field.setAttribute("aria-describedby", described);
    }
  }

  function renderIssues() {
    const box = $("issues");
    const summary = $("issueSummary");
    if (initialLoading) {
      summary.textContent = "Wird geprüft …";
      summary.className = "ed-status-pill";
      box.innerHTML = "";
      applyFieldErrors([]);
      return;
    }

    $("loadRetry").classList.toggle("hidden", !loadFailed);

    const issues = checkModel();
    const errors = issues.filter((issue) => issue.level === "error").length + (loadError ? 1 : 0);
    const warnings = issues.filter((issue) => issue.level === "warn").length;

    announceIssues(issues, loadError);
    applyFieldErrors(issues);

    summary.textContent = countText(errors, warnings);
    summary.className =
      "ed-status-pill " +
      (errors ? "ed-status-pill--error" : warnings ? "ed-status-pill--warn" : "ed-status-pill--ok");

    if (!loadError && !issues.length) {
      box.innerHTML = `<div class="ed-issue ed-issue--ok">Alles in Ordnung.</div>`;
      return;
    }

    // Schwere auch als Wort, nicht nur als Farbe.
    const word = (level) => (level === "error" ? "Fehler" : "Hinweis");
    const rows = [];
    if (loadError) {
      rows.push(
        `<li class="ed-issue ed-issue--error"><span class="ed-issue-kind">Fehler</span> ${esc(loadError)}</li>`
      );
    }
    for (const issue of issues) {
      const content =
        `<span class="ed-issue-kind">${word(issue.level)}</span> ` +
        `<strong>${esc(issue.where)}:</strong> ${esc(issue.message)}`;
      const field = issue.path
        ? document.querySelector(`[data-bind="${CSS.escape(issue.path)}"]`)
        : null;
      rows.push(
        `<li class="ed-issue ed-issue--${issue.level}">${
          field
            ? `<button type="button" class="ed-issue-link" data-focus-path="${esc(issue.path)}">${content}</button>`
            : content
        }</li>`
      );
    }

    box.innerHTML = `<ul class="ed-issue-list">${rows.join("")}</ul>`;
  }

  // Prüfergebnis ansagen – mit konkreten Meldungen, nur bei Änderung und erst
  // wenn das Tippen kurz ruht (refresh() läuft bei jedem Tastendruck).
  let issueTimer = null;
  let issueSpoken = "";
  function announceIssues(issues, loadError) {
    const errors = issues.filter((issue) => issue.level === "error").length + (loadError ? 1 : 0);
    const warnings = issues.filter((issue) => issue.level === "warn").length;
    const details = [];
    if (loadError) details.push(loadError);
    for (const issue of issues.slice(0, 3)) details.push(`${issue.where}: ${issue.message}`);
    if (issues.length > 3) details.push(`und ${issues.length - 3} weitere`);
    const text = errors || warnings
      ? `${countText(errors, warnings)}. ${details.join(" ")}`
      : "Keine Probleme";
    clearTimeout(issueTimer);
    issueTimer = setTimeout(() => {
      if (text === issueSpoken) return;
      issueSpoken = text;
      $("issueStatus").textContent = text;
    }, 900);
  }

  function announce(text) {
    $("liveStatus").textContent = "";
    setTimeout(() => {
      $("liveStatus").textContent = text;
    }, 50);
  }

  function focusTokenFor(element) {
    if (!element || element === document.body) return null;
    if (element.id) return `#${CSS.escape(element.id)}`;
    const bind = element.getAttribute && element.getAttribute("data-bind");
    if (bind) return `[data-bind="${CSS.escape(bind)}"]`;
    const action = element.getAttribute && element.getAttribute("data-action");
    if (action) {
      const parts = [`data-action="${CSS.escape(action)}"`];
      for (const attr of ["data-kind", "data-index", "data-choice"]) {
        const value = element.getAttribute(attr);
        if (value !== null) parts.push(`${attr}="${CSS.escape(value)}"`);
      }
      return `[${parts.join("][")}]`;
    }
    return null;
  }

  // Nach dem Neuaufbau einer Liste den Fokus wieder an die passende Stelle setzen.
  function focusAfterRender(selectors) {
    for (const selector of selectors) {
      if (!selector) continue;
      const element = document.querySelector(selector);
      if (element && !element.disabled) {
        element.focus();
        return;
      }
    }
  }

  function captureAndRender(callback) {
    const token = focusTokenFor(document.activeElement);
    callback();
    if (token) focusAfterRender([token]);
  }

  function autoGrowTextarea(textarea) {
    if (!textarea || textarea.tagName !== "TEXTAREA") return;
    textarea.style.height = "auto";
    const height = Math.min(textarea.scrollHeight, 240);
    textarea.style.height = `${Math.max(height, 44)}px`;
  }

  function autoGrowAll() {
    document.querySelectorAll(".ed-field textarea").forEach(autoGrowTextarea);
  }

  function focusIssuePath(path) {
    const match = /^(cards|operators)\.(\d+)\./.exec(path);
    if (match) {
      const kind = match[1] === "cards" ? "card" : "op";
      const index = Number(match[2]);
      const entry = kind === "card" ? model.cards[index] : model.operators[index];
      if (entry && !entry._open) {
        const list = kind === "card" ? model.cards : model.operators;
        for (const other of list) other._open = false;
        entry._open = true;
        if (kind === "op") {
          previewIndex = index;
          renderOperators();
          renderPreviewSelect();
          renderPreview();
        } else {
          renderCards();
        }
        autoGrowAll();
      }
    }
    const field = document.querySelector(`[data-bind="${CSS.escape(path)}"]`);
    if (field) {
      field.focus();
      field.scrollIntoView({ block: "center" });
    }
  }

  $("issues").addEventListener("click", (event) => {
    const button = event.target.closest("[data-focus-path]");
    if (!button) return;
    focusIssuePath(button.getAttribute("data-focus-path"));
  });

  function renderYaml() {
    $("yamlOutput").textContent = L.toYaml(model);
  }

  function updateButtons() {
    const issues = checkModel();
    const errorCount = issues.filter((issue) => issue.level === "error").length;
    const errors = errorCount > 0;
    const logoCount = attachedLogos().length;
    const withLogos = logoCount > 0;
    const reason = errors
      ? `${errorCount} ${plural(errorCount, "Fehler", "Fehler")} – zuerst in der Prüfung beheben.`
      : "";

    $("serverSave").disabled = errors || saving;
    $("serverSave").textContent = saving ? "Speichert …" : "Speichern";
    $("serverSave").setAttribute("aria-busy", String(saving));
    $("downloadYaml").disabled = errors;
    $("downloadZip").disabled = errors || !withLogos;
    $("downloadZip").textContent = withLogos
      ? `ZIP mit Logos (${logoCount})`
      : "ZIP mit Logos";

    const saveReason = $("saveReason");
    saveReason.textContent = reason;
    saveReason.classList.toggle("hidden", !reason);

    const downloadReason = $("downloadReason");
    downloadReason.textContent = reason;
    downloadReason.classList.toggle("hidden", !reason);

    // Genau ein gefüllter Knopf: mit eingerichtetem Server das Speichern dort,
    // sonst der Download. Auf schmalen Geräten steht er in der Aktionsleiste,
    // die Panel-Knöpfe bleiben dort sekundär.
    const serverMode = mode === "web";
    $("downloadZip").classList.toggle("ed-button--primary", !serverMode && withLogos);
    $("downloadYaml").classList.toggle("ed-button--primary", !serverMode && !withLogos);

    $("saveHint").innerHTML = withLogos
      ? `ZIP mit <code>custom_data.yaml</code> und ${logoCount} Logo-${plural(logoCount, "Datei", "Dateien")} für ` +
        `<code>custom_images/</code> – im Webroot entpacken.`
      : `<code>custom_data.yaml</code> neben <code>index.html</code> legen. Ein ZIP gibt es, ` +
        `sobald Logos angehängt sind.`;

    const canPrimary = serverMode
      ? server.https && server.configured && server.authenticated
      : mode === "manual";
    const actionPrimary = $("actionPrimary");
    actionPrimary.classList.toggle("hidden", !canPrimary);
    if (serverMode) {
      actionPrimary.textContent = saving ? "Speichert …" : "Speichern";
      actionPrimary.disabled = errors || saving;
      actionPrimary.setAttribute("aria-busy", String(saving));
    } else if (withLogos) {
      actionPrimary.textContent = `ZIP mit Logos (${logoCount})`;
      actionPrimary.disabled = errors;
      actionPrimary.setAttribute("aria-busy", "false");
    } else {
      actionPrimary.textContent = "Nur YAML";
      actionPrimary.disabled = errors;
      actionPrimary.setAttribute("aria-busy", "false");
    }
    const actionReason = $("actionReason");
    actionReason.textContent = reason;
    actionReason.classList.toggle("hidden", !reason);

    const actionIssues = $("actionIssues");
    const warningCount = issues.filter((issue) => issue.level === "warn").length;
    actionIssues.textContent = errors
      ? `Prüfung: ${errorCount} ${plural(errorCount, "Fehler", "Fehler")}`
      : warningCount
        ? `Prüfung: ${warningCount} ${plural(warningCount, "Hinweis", "Hinweise")}`
        : "Prüfung: in Ordnung";
    actionIssues.classList.toggle("ed-button--attention", errors);

    showDirty();
  }

  function showDirty() {
    document.querySelectorAll("[data-dirty]").forEach((note) => {
      note.classList.toggle("hidden", !dirty);
      if (note.id === "docState") note.textContent = dirty ? "Ungespeichert" : "";
    });
  }

  function renderAll() {
    captureAndRender(() => {
      renderMeta();
      renderCards();
      renderOperators();
      renderPreviewSelect();
      renderPreview();
      renderIssues();
      renderYaml();
      updateButtons();
      autoGrowAll();
    });
  }

  function refresh() {
    renderPreviewSelect();
    renderPreview();
    renderIssues();
    renderYaml();
    updateButtons();
  }

  /* ------------------------------------------------------------- Laden */

  function loadText(text, name) {
    loadError = "";
    loadFailed = false;
    try {
      const data = jsyaml.load(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Die Datei enthält keine LADEGAMS-Konfiguration.");
      }
      model = L.toModel(data);
      model.cards.forEach((card, index) => {
        usedCardKeys.add(card.key);
        card._open = index === 0;
      });
      releasePreviewUrls();
      logoFiles.clear();
      logoStatus.clear();
      logoErrors.clear();
      previewIndex = 0;
      dirty = false;
      showDirty();
      $("fileInfo").textContent = name || "";
      prepareWebView();
      renderAll();
      announce(`${name || "Konfiguration"} geladen`);
      return true;
    } catch (err) {
      loadError = `Datei nicht lesbar: ${err.message}`;
      renderIssues();
      return false;
    }
  }

  function loadFile(file) {
    if (!file || !confirmDiscard()) return;
    const reader = new FileReader();
    reader.onload = () => {
      // Nicht vom Server geladen: Speichern fragt vor dem Überschreiben nach.
      if (loadText(String(reader.result || ""), file.name)) serverVersion = null;
    };
    reader.onerror = () => {
      loadError = `Datei konnte nicht gelesen werden: ${file.name}`;
      renderIssues();
    };
    reader.readAsText(file);
  }

  /* ------------------------------------------------------------- Aktionen */

  function updateEntryMenuLabels(kind, index, title) {
    const list = kind === "card" ? "#cardsList" : "#operatorsList";
    const entry = kind === "card" ? model.cards[index] : model.operators[index];
    const logoKind = kind === "card" ? "cards" : "operators";
    const update = (selector, label) => {
      const button = document.querySelector(`${list} ${selector}`);
      if (button) button.setAttribute("aria-label", label);
    };
    update(`[data-action="${kind}-up"][data-index="${index}"]`, `„${title}“ nach oben`);
    update(`[data-action="${kind}-down"][data-index="${index}"]`, `„${title}“ nach unten`);
    update(`[data-action="${kind}-remove"][data-index="${index}"]`, `„${title}“ löschen`);
    update(
      `[data-action="logo-pick"][data-kind="${logoKind}"][data-index="${index}"]`,
      `${entry && entry.logo ? "Logo ersetzen …" : "Logo hochladen …"} für „${title}“`
    );
    update(
      `[data-action="logo-choose"][data-kind="${logoKind}"][data-index="${index}"]`,
      `Vorhandenes Logo für „${title}“ wählen`
    );
    update(
      `[data-action="logo-detach"][data-kind="${logoKind}"][data-index="${index}"], ` +
        `[data-action="logo-clear"][data-kind="${logoKind}"][data-index="${index}"]`,
      `Logo von „${title}“ entfernen`
    );
    if (kind === "op") {
      update(
        `[data-action="op-swap"][data-index="${index}"]`,
        `Empfohlene und alternative Karte für „${title}“ tauschen`
      );
    }
  }

  document.addEventListener("input", (event) => {
    const input = event.target;
    if (input.matches("input[type=file]")) return;

    const path = input.getAttribute("data-bind");
    if (!path) return;

    setPath(path, input.value);
    markDirty();
    if (input.tagName === "TEXTAREA") autoGrowTextarea(input);

    if (path.endsWith(".card")) {
      renderPreviewSelect();
      renderPreview();
    }

    // Kartenname: Kopfzeile der Karte, Menü-Labels und Auswahllisten der Stationen
    // sofort nachziehen; der Fokus bleibt im Namensfeld.
    const cardName = /^cards\.(\d+)\.name$/.exec(path);
    if (cardName) {
      const index = Number(cardName[1]);
      const titleText = input.value || `Karte ${index + 1}`;
      const title = document.querySelector(`#cardTitle${index}`);
      if (title) title.textContent = titleText;
      updateEntryMenuLabels("card", index, titleText);
      renderOperators();
      autoGrowAll();
    }
    const opName = /^operators\.(\d+)\.name$/.exec(path);
    if (opName) {
      const index = Number(opName[1]);
      const titleText = input.value || `Ladestation ${index + 1}`;
      const title = document.querySelector(`#opTitle${index}`);
      if (title) title.textContent = titleText;
      updateEntryMenuLabels("op", index, titleText);
    }
    const cardLogo = /^cards\.(\d+)\.logo$/.exec(path);
    if (cardLogo) {
      const index = Number(cardLogo[1]);
      updateEntryMenuLabels("card", index, entryDisplayName("cards", index));
    }
    const opLogo = /^operators\.(\d+)\.logo$/.exec(path);
    if (opLogo) {
      const index = Number(opLogo[1]);
      updateEntryMenuLabels("op", index, entryDisplayName("operators", index));
    }
    refresh();
  });

  document.addEventListener("change", (event) => {
    const input = event.target;

    if (input.matches("input[data-logo]")) {
      const file = input.files && input.files[0];
      if (!file) return;

      const kind = input.getAttribute("data-logo");
      const index = Number(input.getAttribute("data-index"));
      const entry = kind === "cards" ? model.cards[index] : model.operators[index];
      if (!entry) return;

      input.value = "";
      const errorKey = `${kind}:${index}`;
      const setLogoError = (text) => {
        logoErrors.set(errorKey, text);
        captureAndRender(() => {
          renderCards();
          renderOperators();
        });
        announce(text);
      };
      if (file.size > logoMaxBytes) {
        setLogoError(`Logo „${file.name}“ ist größer als ${megabytes(logoMaxBytes)}. Bitte verkleinern.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        let bytes = new Uint8Array(reader.result);
        let removed = [];
        const type = L.detectImageType(bytes);
        if (!type) {
          setLogoError(`Logo „${file.name}“: nur PNG, JPG, WebP oder SVG sind möglich.`);
          return;
        }
        if (type === ".svg" && server.available && server.svg === false) {
          setLogoError(
            `Logo „${file.name}“: Dieser Server kann SVG-Dateien nicht prüfen (PHP-Erweiterung ` +
              "dom fehlt). Bitte das Logo als PNG exportieren."
          );
          return;
        }
        if (type === ".svg") {
          const cleaned = cleanSvg(bytes);
          if (cleaned.problem) {
            setLogoError(`Logo „${file.name}“ abgelehnt: ${cleaned.problem}. Bitte als PNG exportieren.`);
            return;
          }
          bytes = cleaned.bytes;
          removed = cleaned.removed;
        }
        // Endung nach dem tatsächlichen Inhalt (ein PNG namens .jpg wird .png).
        const name = L.logoFileName(file.name, type);

        logoErrors.delete(errorKey);
        const path = L.uniqueLogoPath(model, logoFiles.keys(), name, entry);
        logoFiles.set(path, { name: file.name, bytes, removed, type: type === ".svg" ? "image/svg+xml" : "" });
        logoStatus.delete(path);
        entry.logo = path;
        markDirty();
        renderAll();
        focusAfterRender([
          `[data-action="logo-pick"][data-kind="${kind}"][data-index="${index}"]`,
          `[data-action="logo-choose"][data-kind="${kind}"][data-index="${index}"]`
        ]);
        announce(plainView() ? "Logo angehängt" : `Logo „${file.name}“ angehängt`);
      };
      reader.onerror = () => setLogoError(`Logo „${file.name}“ konnte nicht gelesen werden.`);
      reader.readAsArrayBuffer(file);
      return;
    }

    if (input.id === "previewSelect") {
      previewIndex = Number(input.value);
      renderPreview();
    }
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;

    const index = Number(button.getAttribute("data-index"));
    const action = button.getAttribute("data-action");
    // Wohin der Fokus nach dem Neuaufbau geht und was angesagt wird.
    let focus = [];
    let message = "";
    const kindOf = action.startsWith("card") || action === "add-card" ? "card" : "op";
    const listOf = kindOf === "card" ? model.cards : model.operators;
    const nameOf = (entry, i) =>
      (entry && entry.name) || (kindOf === "card" ? `Karte ${i + 1}` : `Ladestation ${i + 1}`);

    if (action === "logo-pick") {
      const input = button.parentElement.querySelector("input[type=file]");
      if (input) input.click();
      return;
    }

    if (action === "logo-choose") {
      openLogoDialog(button.getAttribute("data-kind"), index);
      return;
    }

    if (action.endsWith("-up") || action.endsWith("-down")) {
      const target = action.endsWith("-up") ? index - 1 : index + 1;
      if (target >= 0 && target < listOf.length) {
        message = `${nameOf(listOf[index], index)}: Position ${target + 1} von ${listOf.length}`;
        focus = [
          `[data-action="${action}"][data-index="${target}"]`,
          `[data-action="${kindOf}-${action.endsWith("-up") ? "down" : "up"}"][data-index="${target}"]`
        ];
      }
    } else if (action.endsWith("-remove")) {
      message = `${nameOf(listOf[index], index)} gelöscht`;
      focus = [
        `[data-action="${kindOf}-remove"][data-index="${index}"]`,
        `[data-action="${kindOf}-remove"][data-index="${index - 1}"]`,
        `[data-action="${kindOf === "card" ? "add-card" : "add-operator"}"]`
      ];
    }

    if (action === "add-card") {
      const key = L.newCardKey(model, usedCardKeys);
      usedCardKeys.add(key);
      for (const card of model.cards) card._open = false;
      model.cards.push({
        key,
        name: "",
        logo: "",
        extra: {},
        _open: true
      });
      message = "Karte hinzugefügt";
      focus = [`[data-bind="cards.${model.cards.length - 1}.name"]`];
    } else if (action === "toggle-card") {
      const card = model.cards[index];
      const open = card._open !== true;
      for (const other of model.cards) other._open = false;
      card._open = open;
      renderCards();
      renderPreview();
      autoGrowAll();
      focusAfterRender([`[data-action="toggle-card"][data-index="${index}"]`]);
      if (open) {
        const item = document.querySelector(`[data-action="toggle-card"][data-index="${index}"]`);
        if (item) item.closest(".ed-item").scrollIntoView({ block: "nearest" });
      }
      return;
    } else if (action === "card-up") move(model.cards, index, index - 1);
    else if (action === "card-down") move(model.cards, index, index + 1);
    else if (action === "card-remove") {
      // Verweise der Stationen mit entfernen – eine später neu angelegte Karte
      // darf nicht stillschweigend an ihre Stelle treten.
      const card = model.cards[index];
      const users = model.operators.filter(
        (op) => op.preferred.card === card.key || op.fallback.card === card.key
      );
      if (
        users.length &&
        !window.confirm(
          `„${cardLabel(card)}“ ist ${users.length} ${plural(users.length, "Ladestation", "Ladestationen")} ` +
            "zugeordnet. Trotzdem löschen? Dort steht danach „— keine —“."
        )
      ) {
        return;
      }
      for (const op of users) {
        if (op.preferred.card === card.key) op.preferred.card = "";
        if (op.fallback.card === card.key) op.fallback.card = "";
      }
      model.cards.splice(index, 1);
    } else if (action === "logo-detach") {
      const kind = button.getAttribute("data-kind");
      const entry = kind === "cards" ? model.cards[index] : model.operators[index];
      if (!entry) return;
      const path = entry.logo;
      entry.logo = "";
      logoErrors.delete(`${kind}:${index}`);
      // Teilt ein anderer Eintrag den Anhang, bleibt er für diesen erhalten.
      if (!L.logoReferences(model).has(path)) logoFiles.delete(path);
      focus = [
        `[data-action="logo-choose"][data-kind="${kind}"][data-index="${index}"]`,
        `[data-action="logo-pick"][data-kind="${kind}"][data-index="${index}"]`
      ];
      message = "Logo entfernt";
    } else if (action === "logo-use") {
      const choice = shownChoices[Number(button.getAttribute("data-choice"))];
      const target = logoTarget;
      $("logoDialog").close();
      if (!choice || !target) return;
      const entry = target.kind === "cards" ? model.cards[target.index] : model.operators[target.index];
      if (!entry) return;
      if (entry.logo === choice.path) {
        focusAfterRender([
          `[data-action="logo-choose"][data-kind="${target.kind}"][data-index="${target.index}"]`,
          `[data-action="logo-pick"][data-kind="${target.kind}"][data-index="${target.index}"]`
        ]);
        return;
      }
      entry.logo = choice.path;
      logoErrors.delete(`${target.kind}:${target.index}`);
      focus = [
        `[data-action="logo-choose"][data-kind="${target.kind}"][data-index="${target.index}"]`,
        `[data-action="logo-pick"][data-kind="${target.kind}"][data-index="${target.index}"]`
      ];
      message = "Logo übernommen";
    } else if (action === "logo-clear") {
      // Nur der Verweis fällt weg; die Datei bleibt auf dem Server (der Endpunkt löscht nie).
      const kind = button.getAttribute("data-kind");
      const entry = kind === "cards" ? model.cards[index] : model.operators[index];
      if (!entry) return;
      entry.logo = "";
      logoErrors.delete(`${kind}:${index}`);
      focus = [
        `[data-action="logo-choose"][data-kind="${kind}"][data-index="${index}"]`,
        `[data-action="logo-pick"][data-kind="${kind}"][data-index="${index}"]`
      ];
      message = "Logo entfernt";
    }
    else if (action === "add-operator") {
      model.operators.push({
        id: L.newOperatorId(model),
        name: "",
        logo: "",
        operator_info: "",
        preferred: { card: "", price: "", info: "" },
        fallback: { card: "", price: "", info: "" },
        extra: {},
        _open: true
      });
      for (const other of model.operators.slice(0, -1)) other._open = false;
      previewIndex = model.operators.length - 1;
      message = "Ladestation hinzugefügt";
      focus = [`[data-bind="operators.${model.operators.length - 1}.name"]`];
    } else if (action === "toggle-op") {
      // Immer nur eine Station offen; die Vorschau zeigt die geöffnete.
      const op = model.operators[index];
      const open = op._open !== true;
      for (const other of model.operators) other._open = false;
      op._open = open;
      if (open) previewIndex = index;
      renderOperators();
      autoGrowAll();
      renderPreviewSelect();
      renderPreview();
      focusAfterRender([`[data-action="toggle-op"][data-index="${index}"]`]);
      if (open) {
        const item = document.querySelector(`[data-action="toggle-op"][data-index="${index}"]`);
        if (item) item.closest(".ed-item").scrollIntoView({ block: "nearest" });
      }
      return;
    } else if (action === "op-swap") {
      const op = model.operators[index];
      const preferred = op.preferred;
      op.preferred = op.fallback;
      op.fallback = preferred;
      markDirty();
      renderOperators();
      autoGrowAll();
      renderPreview();
      renderYaml();
      renderIssues();
      updateButtons();
      focusAfterRender([`[data-action="op-swap"][data-index="${index}"]`]);
      announce("Karten getauscht");
      return;
    } else if (action === "op-up") move(model.operators, index, index - 1);
    else if (action === "op-down") move(model.operators, index, index + 1);
    else if (action === "op-remove") {
      if (!window.confirm(`„${nameOf(model.operators[index], index)}“ löschen?`)) return;
      model.operators.splice(index, 1);
    } else return;

    markDirty();
    renderAll();
    focusAfterRender(focus);
    if (message) announce(message);
  });

  /* ------------------------------------------------------------- Dateien */

  $("openButton").addEventListener("click", () => $("fileInput").click());

  $("fileInput").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    loadFile(file);
    event.target.value = "";
  });

  // Anzeigename der geladenen Fassung; Dateinamen nur im manuellen Modus.
  function loadedLabel(example) {
    if (example) {
      return plainView()
        ? "Beispielkonfiguration (noch nichts Eigenes gespeichert)"
        : "Beispielkonfiguration (noch keine eigene custom_data.yaml)";
    }
    return plainView() ? "Konfiguration vom Server" : "custom_data.yaml (vom Server)";
  }

  async function loadFromServer(button) {
    if (button) setBusy(button, true, "Lädt …");
    loadError = "";
    loadFailed = false;
    try {
      // Über den Endpunkt kommt die Version mit, gegen die später gespeichert wird.
      if (mode === "web") {
        const body = await api("load");
        if (loadText(body.yaml, loadedLabel(body.example))) serverVersion = body.version;
        serverMessage("", "");
        return;
      }
      // Ohne Endpunkt: eigene Datei, sonst das Beispiel (config.js).
      const { text, example } = await fetchConfig();
      if (loadText(text, loadedLabel(example))) {
        serverVersion = null;
        manualMessage("", "");
      }
    } catch (err) {
      loadFailed = true;
      if (mode === "manual") {
        loadError =
          `Die Konfiguration konnte nicht vom Server geladen werden (${err.message}). Wenn die ` +
          "Seite lokal per file:// geöffnet ist, bitte die Datei über „Datei öffnen“ auswählen.";
      } else {
        loadError =
          "Die Konfiguration konnte nicht vom Server geladen werden. Bitte die Verbindung " +
          "prüfen und erneut laden.";
      }
      renderIssues();
      announce(loadError);
    } finally {
      if (button) setBusy(button, false);
      updateButtons();
    }
  }

  // "Erneut laden" in der Prüfung: erst die Betriebsart klären, falls sie offen ist.
  $("loadRetry").addEventListener("click", async () => {
    const button = $("loadRetry");
    if (saving || button.dataset.idleLabel || !confirmDiscard()) return;
    setBusy(button, true, "Lädt …");
    if (mode === "unknown") await checkServer();
    setBusy(button, false);
    await loadFromServer(button);
    renderIssues();
  });

  // Manuell in der Datei-Leiste, web-verwaltet in der Karte "Auf dem Server speichern"
  ["exampleButton", "serverReload"].forEach((id) => {
    const button = $(id);
    button.addEventListener("click", () => {
      if (!saving && confirmDiscard()) loadFromServer(button);
    });
  });

  $("newButton").addEventListener("click", () => {
    if (!confirmDiscard()) return;
    usedCardKeys.add("karte1");
    serverVersion = null;
    dirty = false;
    showDirty();
    model = L.emptyModel();
    model.cards.push({ key: "karte1", name: "", logo: "", extra: {}, _open: true });
    model.operators.push({
      id: "station1",
      name: "",
      logo: "",
      operator_info: "",
      preferred: { card: "karte1", price: "", info: "" },
      fallback: { card: "karte1", price: "", info: "" },
      extra: {},
      _open: true
    });
    releasePreviewUrls();
    logoFiles.clear();
    logoStatus.clear();
    logoErrors.clear();
    previewIndex = 0;
    loadError = "";
    loadFailed = false;
    manualMessage("", "");
    serverMessage("", "");
    $("fileInfo").textContent = "neue Konfiguration";
    renderAll();
    announce("Neue Konfiguration begonnen");
  });

  $("logoCheckButton").addEventListener("click", () => checkLogos($("logoCheckButton")));

  async function checkLogos(button) {
    if (button) setBusy(button, true, "Prüfe Logos …");
    logoStatus.clear();
    logoErrors.clear();
    const paths = new Set();
    for (const card of model.cards) if (card.logo) paths.add(card.logo);
    for (const op of model.operators) if (op.logo) paths.add(op.logo);

    await Promise.all(
      [...paths].map(async (path) => {
        if (logoFiles.has(path)) return;
        // Fremde Adressen fragt der Editor gar nicht erst an.
        if (!L.isLocalPath(path)) {
          logoStatus.set(path, "missing");
          return;
        }
        try {
          const res = await fetch(path, { method: "GET", cache: "no-store" });
          logoStatus.set(path, res.ok ? "ok" : "missing");
        } catch (err) {
          logoStatus.set(path, "missing");
        }
      })
    );

    captureAndRender(() => {
      renderCards();
      renderOperators();
      renderIssues();
    });
    autoGrowAll();
    if (button) setBusy(button, false);
    const found = [...paths].filter((path) => logoStatus.get(path) === "ok").length;
    const missing = paths.size - found;
    announce(
      paths.size
        ? `Logos geprüft: ${found} ${plural(found, "Logo", "Logos")} gefunden` +
            (missing ? `, ${missing} ${plural(missing, "Logo", "Logos")} fehlen.` : ".")
        : "Keine Logos zu prüfen."
    );
  }

  $("toggleYaml").addEventListener("click", () => {
    const output = $("yamlOutput");
    output.classList.toggle("hidden");
    $("toggleYaml").textContent = output.classList.contains("hidden")
      ? "YAML anzeigen"
      : "YAML ausblenden";
    $("toggleYaml").setAttribute("aria-expanded", String(!output.classList.contains("hidden")));
  });

  function exportYaml() {
    const yaml = L.toYaml(model);
    const problem = yamlProblem(yaml);
    if (problem) {
      loadError = problem;
      renderIssues();
      return null;
    }
    return yaml;
  }

  // Kopie der aktuellen Fassung im Editor, nur als Sicherung – auch ohne Anmeldung,
  // damit Änderungen nie in einer Sackgasse landen.
  $("exportYaml").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const stamp = new Date().toISOString().slice(0, 10);
    download(new Blob([yaml], { type: "text/yaml;charset=utf-8" }), `custom_data-${stamp}.yaml`);
    const logos = attachedLogos().length;
    $("exportMessage").textContent =
      "Sicherungskopie heruntergeladen. Auf dem Server ändert sich dadurch nichts." +
      (logos ? " Neue, noch nicht gespeicherte Logos sind nicht enthalten." : "");
  });

  $("downloadYaml").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const logos = attachedLogos().length;
    download(new Blob([yaml], { type: "text/yaml;charset=utf-8" }), "custom_data.yaml");
    if (logos) {
      dirty = true;
      showDirty();
      manualMessage(
        "info",
        `Nur YAML heruntergeladen: ${logos} angehängte ${plural(logos, "Logo-Datei ist", "Logo-Dateien sind")} ` +
          "nicht enthalten. Dafür das ZIP herunterladen."
      );
      announce(`YAML heruntergeladen. ${logos} angehängte Logos sind nicht enthalten.`);
    } else {
      dirty = false;
      showDirty();
      manualMessage("ok", "YAML heruntergeladen.");
      announce("YAML heruntergeladen");
    }
    updateButtons();
  });

  $("downloadZip").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const files = [{ name: "custom_data.yaml", data: yaml }];
    for (const [path, file] of attachedLogos()) {
      files.push({ name: zipPathFor(path), data: file.bytes });
    }
    const zip = L.createZip(files);
    download(new Blob([zip], { type: "application/zip" }), "ladegams-konfiguration.zip");
    dirty = false;
    showDirty();
    manualMessage("ok", "ZIP mit Konfiguration und Logos heruntergeladen.");
    announce("ZIP heruntergeladen");
    updateButtons();
  });

  /* --------------------------------------------------------- Ziehen & Ablegen */

  function hasDraggedFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    return Boolean(types && [...types].includes("Files"));
  }

  // Datei ablegen = Datei öffnen; das gibt es nur im manuellen Modus.
  // Textauswahl und Links lösen das Overlay nicht aus.
  ["dragenter", "dragover"].forEach((type) =>
    document.addEventListener(type, (event) => {
      if (mode !== "manual" || !hasDraggedFiles(event)) return;
      event.preventDefault();
      document.body.classList.add("ed-dragging");
    })
  );

  document.addEventListener("dragleave", (event) => {
    if (event.relatedTarget) return;
    document.body.classList.remove("ed-dragging");
  });
  document.addEventListener("drop", (event) => {
    if (mode !== "manual" || !hasDraggedFiles(event)) return;
    event.preventDefault();
    document.body.classList.remove("ed-dragging");
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) loadFile(file);
  });
  window.addEventListener("blur", () => document.body.classList.remove("ed-dragging"));

  /* ------------------------------------------------- Auf dem Server speichern */

  /*
   * Optional: editor-api.php speichert direkt auf dem Server (ADR 0007). Fehlt
   * PHP oder der Endpunkt, bleibt der Bereich ausgeblendet und der Editor
   * arbeitet wie bisher nur mit Downloads.
   */

  const API_URL = "editor-api.php";
  const server = {
    available: false,
    configured: false,
    https: false,
    authenticated: false,
    writable: true,
    token: ""
  };
  let serverVersion = null; // Version der zuletzt vom Server geladenen YAML

  /*
   * Betriebsart der Installation (ADR 0009). "manual": die YAML wird als Datei
   * gepflegt – öffnen, bearbeiten, herunterladen. "web": der Editor speichert auf
   * dem Server. Web-verwaltet ist eine Installation genau dann, wenn dort eine
   * Zugangsdatei custom_editor.php liegt; umschalten geht also nur per FTP.
   * "unknown": Der Server hat die Frage danach nicht beantwortet (Störung). Dann
   * weder Downloads noch Speichern anbieten, sondern den Fehler zeigen (ADR 0012).
   */
  let mode = "manual";

  const MODE_NAMES = {
    manual: "Manuell (YAML)",
    web: "Web-verwaltet",
    unknown: "Server antwortet nicht"
  };
  const MODE_SUMMARIES = {
    manual:
      "Manuell (YAML): Konfiguration bearbeiten, als Datei herunterladen und per FTP auf den Server hochladen.",
    web:
      "Web-verwaltet: Nach der Anmeldung wird die Konfiguration direkt auf dem Server gespeichert – mit Sicherungen.",
    unknown: "Die Betriebsart dieser Installation ließ sich nicht feststellen."
  };

  function applyMode() {
    document.querySelectorAll("[data-mode]").forEach((element) => {
      const modes = element.getAttribute("data-mode").split(" ");
      element.classList.toggle("hidden", !modes.includes(mode));
    });
    const badge = $("modeBadge");
    badge.textContent = MODE_NAMES[mode];
    badge.classList.toggle("ed-mode--web", mode === "web");
    $("modeTip").textContent = MODE_TIPS[mode];
    $("modeSummary").textContent = MODE_SUMMARIES[mode];
    setModeTip(false);
    prepareWebView();
    if (model) renderAll();
  }

  // Auf schmalen Geräten steht der Serverbereich oben (Anmelden/Speichern),
  // auf Desktop bleibt er in der rechten Spalte. Das DOM wandert mit, damit
  // Lese- und Fokusreihenfolge der sichtbaren Reihenfolge entsprechen.
  const desktopLayout = window.matchMedia("(min-width: 1100px)");
  function placeServerPanel() {
    const panel = $("serverPanel");
    const layout = document.querySelector(".ed-layout");
    const main = document.querySelector(".ed-main");
    const rail = document.querySelector(".ed-rail");
    if (!panel || !layout || !main || !rail) return;
    const focus = focusTokenFor(document.activeElement);
    if (desktopLayout.matches) {
      if (panel.parentElement !== rail) rail.insertBefore(panel, rail.firstChild);
    } else if (panel.parentElement !== layout) {
      layout.insertBefore(panel, main);
    }
    if (focus) focusAfterRender([focus]);
  }
  if (desktopLayout.addEventListener) desktopLayout.addEventListener("change", placeServerPanel);
  else if (desktopLayout.addListener) desktopLayout.addListener(placeServerPanel);

  // Web-verwaltet zeigt keine IDs und Dateipfade (plainView): Der Editor vergibt
  // IDs selbst, repariert ungültige und prüft die Logos von sich aus.
  function plainView() {
    return mode !== "manual";
  }

  function checkModel() {
    return L.validate(model, { plain: plainView() });
  }

  function prepareWebView() {
    if (mode !== "web" || !model) return;
    if (L.repairOperatorIds(model)) markDirty();
    checkLogos();
  }

  const MODE_TIPS = {
    manual:
      "Die Konfiguration wird als Datei gepflegt: hier bearbeiten, als ZIP oder YAML " +
      "herunterladen und per FTP auf den Server hochladen. Speichern direkt auf dem " +
      "Server ist aus.",
    web:
      "Dieser Editor speichert direkt auf dem Server – nach der Anmeldung mit dem " +
      "Passwort der Installation, mit Sicherungen. IDs und Dateinamen vergibt der " +
      "Editor selbst. Zurück zu „Manuell“ geht nur über den Server (FTP).",
    unknown:
      "Der Server hat die Abfrage nicht beantwortet. Bis dahin lässt sich nichts speichern; " +
      "eine Sicherungskopie der Änderungen ist möglich."
  };

  function setModeTip(open) {
    $("modeWrap").classList.toggle("is-open", open);
    $("modeBadge").setAttribute("aria-expanded", String(open));
  }

  // Betriebsart-Erklärung: echter Button mit Klick/Tap, Esc und Klick außerhalb.
  $("modeBadge").addEventListener("click", () => {
    setModeTip(!$("modeWrap").classList.contains("is-open"));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !$("modeWrap").classList.contains("is-open")) return;
    setModeTip(false);
    $("modeBadge").focus();
  });
  document.addEventListener("click", (event) => {
    if (!$("modeWrap").classList.contains("is-open") || $("modeWrap").contains(event.target)) return;
    setModeTip(false);
  });
  document.addEventListener("focusin", (event) => {
    if (!$("modeWrap").classList.contains("is-open") || $("modeWrap").contains(event.target)) return;
    setModeTip(false);
  });

  async function api(action, payload) {
    const headers = { "Content-Type": "application/json", "X-Ladegams-Editor": "1" };
    if (server.token) headers["X-Ladegams-Token"] = server.token;

    const res = await fetch(API_URL, {
      method: "POST",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(Object.assign({ action }, payload || {}))
    });

    let body = null;
    try {
      body = await res.json();
    } catch (err) {
      body = null;
    }
    if (!body || typeof body !== "object") {
      const error = new Error("Der Server hat nicht wie erwartet geantwortet.");
      error.status = res.status;
      throw error;
    }
    if (!res.ok || body.ok !== true) {
      const error = new Error(body.error || `HTTP ${res.status}`);
      error.status = res.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  function setupMessage(level, text) {
    const box = $("setupMessage");
    box.className = text ? `ed-issue ed-msg ed-issue--${level}` : "ed-issue ed-msg";
    box.textContent = text || "";
  }

  function manualMessage(level, text) {
    const box = $("manualMessage");
    if (!text) {
      box.className = "ed-issue ed-msg ed-msg--wide";
      box.textContent = "";
      manualMessageKind = "";
      return;
    }
    box.className = `ed-issue ed-msg ed-msg--wide ed-issue--${level}`;
    box.textContent = text;
    manualMessageKind = level;
  }

  function presentServerError(message, done) {
    const raw = String(message || "Unbekannter Fehler.");
    let text = raw;
    let details = "";
    if (plainView()) {
      const rules = [
        [
          /custom_data\.yaml ist nicht beschreibbar/i,
          "Die Konfiguration kann nicht gespeichert werden, weil der Webserver im Zielordner keine Schreibrechte hat."
        ],
        [
          /custom_images\/ ist nicht beschreibbar/i,
          "Neue Logos können nicht gespeichert werden, weil der Webserver im Logo-Ordner keine Schreibrechte hat."
        ],
        [
          /custom_images\/ ist voll/i,
          "Es können keine weiteren Logos gespeichert werden: Das Logo-Limit des Servers ist erreicht."
        ],
        [
          /custom_images\/ lässt sich nicht anlegen/i,
          "Der Logo-Ordner kann nicht angelegt werden; die Schreibrechte des Webservers fehlen."
        ]
      ];
      for (const [pattern, generic] of rules) {
        if (pattern.test(raw)) {
          text = generic;
          details = raw;
          break;
        }
      }
      // Alles andere mit Datei- oder Ordnernamen nur unter "Technische Details".
      if (!details && /custom_|\.htaccess|\.php\b|\.ya?ml\b|\.tmp-/i.test(raw)) {
        text = "Auf dem Server ist ein Fehler aufgetreten. Bitte die Person informieren, die den Server betreut.";
        details = raw;
      }
    }
    return { text: text + (done ? ` ${done}` : ""), details };
  }

  function serverMessage(level, text, details) {
    // Die Meldung bleibt immer im DOM (Live-Region); leer ist sie nur unsichtbar.
    const box = $("serverMessage");
    serverSaveNotice = false;
    if (!text) {
      box.className = "ed-issue ed-msg";
      box.textContent = "";
      return;
    }
    box.className = `ed-issue ed-msg ed-issue--${level}`;
    if (details) {
      box.innerHTML =
        `<span class="ed-msg-text">${esc(text)}</span>` +
        `<details class="ed-tech"><summary>Technische Details für Administrator:innen</summary>` +
        `<p>${esc(details)}</p></details>`;
    } else {
      box.textContent = text;
    }
  }

  function showOnly(id) {
    for (const part of ["loginForm", "serverActions"]) {
      $(part).classList.toggle("hidden", part !== id);
    }
  }

  // Web-Modus: Anmelden, Speichern, Sicherungen.
  function renderServer() {
    if (mode !== "web") return;
    const hint = $("serverHint");

    if (!server.https) {
      showOnly(null);
      hint.textContent =
        "Speichern auf dem Server geht nur über HTTPS. Bitte diese Seite über https:// öffnen.";
      return;
    }

    if (!server.configured) {
      showOnly(null);
      hint.innerHTML =
        "Die Zugangsdatei dieser Installation ist beschädigt. Zum Reparieren muss sie über " +
        "den Serverzugang entfernt und neu erzeugt werden." +
        `<details class="ed-tech"><summary>Technische Details für Administrator:innen</summary>` +
        `<p><code>custom_editor.php</code> per FTP löschen, diese Seite neu laden (dann ist die ` +
        `Installation wieder manuell) und unter „Auf Web-Verwaltung umstellen“ eine neue Datei ` +
        `erzeugen und in denselben Ordner wie <code>index.html</code> legen.</p></details>`;
      return;
    }

    if (!server.authenticated) {
      showOnly("loginForm");
      hint.textContent =
        "Mit dem Passwort dieser Installation anmelden. Web-verwaltet bedeutet: Änderungen " +
        "werden direkt auf dem Server gespeichert – mit Sicherungen.";
      return;
    }

    showOnly("serverActions");
    hint.innerHTML =
      "Speichert die Konfiguration und neue Logos direkt auf dem Server. " +
      "Vorhandene Logos werden nie überschrieben; die vorige Fassung bleibt als Sicherung.";
    if (!server.writable) {
      serverMessage(
        "warn",
        "Der Webserver darf in diesem Ordner nicht schreiben. Speichern wird scheitern, " +
          "bis die Schreibrechte angepasst sind."
      );
    }
  }

  // Manueller Modus: der Weg zur Web-Verwaltung (nur mit Zugriff auf den Server).
  function renderSetup() {
    if (mode !== "manual") return;
    const hint = $("setupHint");
    const form = $("setupForm");

    if (!server.available) {
      form.classList.add("hidden");
      hint.textContent =
        "Web-Verwaltung braucht PHP auf dem Webserver. Hier läuft kein PHP – die " +
        "Konfiguration wird als Datei gepflegt.";
      return;
    }
    if (!server.https) {
      form.classList.add("hidden");
      hint.textContent = "Die Umstellung geht nur über HTTPS. Bitte diese Seite über https:// öffnen.";
      return;
    }
    form.classList.remove("hidden");
    hint.innerHTML =
      `<ol class="ed-steps">` +
      `<li><strong>Passwort festlegen</strong> – mindestens 16 Zeichen; die Felder unten zeigen ` +
      `sofort, ob Länge und Wiederholung passen.</li>` +
      `<li><strong>Zugangsdatei erzeugen</strong> – der Knopf lädt ` +
      `<code>custom_editor.php</code> herunter.</li>` +
      `<li><strong>Per FTP hochladen</strong> – die Datei in denselben Ordner wie ` +
      `<code>index.html</code> legen und diese Seite neu laden.</li></ol>` +
      `<p>Erst dann ist die Installation web-verwaltet und speichert direkt auf dem Server, ` +
      `mit Sicherungen. Der Umweg über FTP stellt sicher, dass nur umstellen kann, wer Zugriff ` +
      `auf den Server hat. Zurück zur Datei: <code>custom_editor.php</code> löschen oder umbenennen.</p>`;
    updateSetupState();
  }

  function setupState() {
    const password = $("setupPassword").value;
    const repeat = $("setupRepeat").value;
    const chars = [...password].length;
    const bytes = new TextEncoder().encode(password).length;
    if (!password && !repeat) {
      return {
        valid: false,
        text: "Mindestens 16 Zeichen, höchstens 72 Byte; beide Eingaben müssen übereinstimmen."
      };
    }
    if (chars < 16) {
      return {
        valid: false,
        passwordInvalid: true,
        text: `Noch ${16 - chars} ${plural(16 - chars, "Zeichen", "Zeichen")} bis zur Mindestlänge.`
      };
    }
    if (bytes > 72) {
      return {
        valid: false,
        passwordInvalid: true,
        text: "Das Passwort ist zu lang (höchstens 72 Byte – Umlaute zählen doppelt, Emojis vierfach)."
      };
    }
    if (!repeat) {
      return { valid: false, repeatInvalid: true, text: "Bitte das Passwort wiederholen." };
    }
    if (password !== repeat) {
      return {
        valid: false,
        passwordInvalid: true,
        repeatInvalid: true,
        text: "Die Passwörter stimmen nicht überein."
      };
    }
    return { valid: true, text: "Passt: Mindestlänge und Wiederholung stimmen überein." };
  }

  function updateSetupState() {
    const form = $("setupForm");
    if (form.classList.contains("hidden")) return;
    const password = $("setupPassword");
    const repeat = $("setupRepeat");
    const rules = $("setupRules");
    const submit = $("setupSubmit");
    const state = setupState();
    rules.textContent = state.text;
    rules.classList.toggle("ed-note--ok", state.valid);
    password.removeAttribute("aria-invalid");
    repeat.removeAttribute("aria-invalid");
    if (state.passwordInvalid) password.setAttribute("aria-invalid", "true");
    if (state.repeatInvalid) repeat.setAttribute("aria-invalid", "true");
    submit.disabled = !state.valid || Boolean(submit.dataset.idleLabel);
  }

  $("setupPassword").addEventListener("input", updateSetupState);
  $("setupRepeat").addEventListener("input", updateSetupState);
  $("setupShow").addEventListener("click", () => {
    const show = $("setupPassword").type === "password";
    $("setupPassword").type = show ? "text" : "password";
    $("setupRepeat").type = show ? "text" : "password";
    $("setupShow").textContent = show ? "Passwörter ausblenden" : "Passwörter anzeigen";
  });

  async function loadBackups(trigger) {
    if (trigger) setBusy(trigger, true, "Lade …");
    const select = $("backupSelect");
    const message = $("backupMessage");
    const retry = $("backupRetry");
    select.disabled = true;
    $("backupLoad").disabled = true;
    retry.classList.add("hidden");
    message.classList.add("hidden");
    select.innerHTML = `<option value="">Sicherungen werden geladen …</option>`;

    let names = [];
    let error = "";
    try {
      names = (await api("backups")).backups || [];
    } catch (err) {
      error =
        err.status === 401
          ? "Die Anmeldung ist abgelaufen."
          : "Sicherungen konnten nicht geladen werden.";
    }

    if (error) {
      select.innerHTML = `<option value="">Sicherungen konnten nicht geladen werden</option>`;
      message.textContent = error;
      message.classList.remove("hidden");
      retry.classList.remove("hidden");
      if (trigger) setBusy(trigger, false);
      announce(error);
      if (error.startsWith("Die Anmeldung")) expireSession();
      return;
    }

    // Der Server benennt Sicherungen in UTC; angezeigt wird die Ortszeit.
    const label = (name) => {
      const m = /^custom_data-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name);
      if (!m) return name;
      const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
      return `Sicherung vom ${date.toLocaleString("de-DE", {
        dateStyle: "medium",
        timeStyle: "medium"
      })}`;
    };

    select.innerHTML = names.length
      ? names.map((name) => `<option value="${esc(name)}">${esc(label(name))}</option>`).join("")
      : `<option value="">Noch keine Sicherungen</option>`;
    select.disabled = !names.length;
    $("backupLoad").disabled = !names.length;
    if (trigger) setBusy(trigger, false);
  }

  // Klärt Betriebsart und Anmeldung. Liefert false, wenn der Server die Frage nicht
  // beantwortet hat.
  let modeKnown = false;
  async function checkServer() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return false;
    let failure = null;
    try {
      const status = await api("status");
      server.available = true;
      server.configured = status.configured === true;
      server.https = status.https === true;
      server.authenticated = status.authenticated === true;
      server.writable = status.writable !== false;
      server.svg = !(status.limits && status.limits.svg === false);
      if (status.limits && Number.isFinite(status.limits.logoBytes) && status.limits.logoBytes > 0) {
        logoMaxBytes = Math.min(logoMaxBytes, status.limits.logoBytes);
      }
      server.token = status.token || "";
      mode = status.mode === "web" ? "web" : "manual";
      modeKnown = true;
    } catch (err) {
      if (!err.body && L.endpointMissing(err.status)) {
        // Kein PHP oder kein Endpunkt: Der Editor bleibt beim Download.
        server.available = false;
        mode = "manual";
        modeKnown = true;
      } else {
        // Störung: eine schon bekannte Betriebsart samt Anmeldung behalten.
        failure = err;
        if (!modeKnown) mode = "unknown";
      }
    }
    applyMode();
    renderServer();
    renderSetup();
    updateButtons();
    if (failure) showServerFailure(failure);
    if (server.authenticated) loadBackups();
    loadServerLogos();
    return !failure;
  }

  function showServerFailure(err) {
    const reason = err.body
      ? presentServerError(err.message)
      : {
          text: err.status
            ? `Der Server meldet einen Fehler (${err.status}).`
            : "Der Server ist nicht erreichbar.",
          details: ""
        };
    if (mode === "unknown") {
      $("unknownText").textContent = reason.details || reason.text;
      announce(reason.text);
    } else if (mode === "web") {
      serverMessage("error", reason.text, reason.details);
    } else {
      manualMessage("error", reason.text);
    }
  }

  $("unknownRetry").addEventListener("click", async () => {
    const button = $("unknownRetry");
    if (button.dataset.idleLabel) return;
    setBusy(button, true, "Prüfe …");
    const answered = await checkServer();
    setBusy(button, false);
    if (!answered) {
      button.focus();
      return;
    }
    announce(`Betriebsart: ${MODE_NAMES[mode]}`);
    // Eigene Änderungen nicht verwerfen; beim Speichern fragt der Editor dann nach.
    if (!dirty) await loadFromServer();
    focusAfterRender(["#loginPassword", "#serverSave", "#openButton"]);
  });

  function expireSession() {
    server.authenticated = false;
    server.token = "";
    renderServer();
    updateButtons();
    serverMessage(
      "warn",
      "Die Anmeldung ist abgelaufen. Bitte neu anmelden – die Änderungen bleiben im Editor."
    );
    announce("Die Anmeldung ist abgelaufen. Bitte neu anmelden.");
    focusAfterRender(["#loginPassword"]);
  }

  function toBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  // Ein Logo hochladen; bei Namenskonflikt auf dem Server mit -2, -3 … erneut.
  async function uploadLogo(path, file, removedParts, warnings) {
    let current = path;
    const busyPaths = new Set(); // auf dem Server vergebene Namen, die hier schon probiert wurden
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const body = await api("logo", {
          name: current.split("/").pop(),
          data: toBase64(file.bytes)
        });
        for (const part of body.removed || []) removedParts.add(part);
        for (const part of file.removed || []) removedParts.add(part);
        if (body.warning) warnings.add(body.warning);
        return current;
      } catch (err) {
        if (err.status !== 409 || !err.body || err.body.reason !== "exists") throw err;
        const next = L.nextLogoPath(model, logoFiles.keys(), [...serverLogos, ...busyPaths], current);
        busyPaths.add(next);
        L.renameLogo(model, logoFiles, current, next);
        current = next;
      }
    }
    throw new Error(`Für das Logo „${file.name}“ ließ sich kein freier Dateiname finden.`);
  }

  // Während des Speicherns nichts bearbeiten: Die Eingaben kämen nicht mehr mit.
  function lockForms(locked) {
    document.querySelector(".ed-main").inert = locked;
  }

  async function saveToServer(force, retried) {
    if (saving || checkModel().some((issue) => issue.level === "error")) return;

    if (serverVersion === null && !force) {
      const ok = window.confirm(
        "Diese Konfiguration wurde nicht vom Server geladen. Die Fassung auf dem Server " +
          "wird ersetzt (sie bleibt als Sicherung erhalten). Fortfahren?"
      );
      if (!ok) return;
      force = true;
    }

    const focusToken = focusTokenFor(document.activeElement);
    saving = true;
    lockForms(true);
    updateButtons();
    $("serverPanel").setAttribute("aria-busy", "true");
    serverMessage("info", "Speichere …");

    const sent = [];
    const removedParts = new Set();
    const warnings = new Set();
    const adminDetails = [];
    try {
      // Logos einzeln: So bleibt jede Anfrage unter dem PHP-Limit des Servers.
      // Schleife, bis nichts mehr offen ist: Eine gerade noch gelesene Datei kann
      // während des Hochladens dazukommen.
      for (let open = attachedLogos(); open.length; open = attachedLogos()) {
        const [path, file] = open[0];
        const stored = await uploadLogo(path, file, removedParts, warnings);
        sent.push(stored);
        logoFiles.delete(stored);
        logoStatus.set(stored, "ok");
      }

      const savedChanges = changes;
      const yaml = L.toYaml(model);
      const problem = yamlProblem(yaml);
      if (problem) throw new Error(problem);

      const body = await api("save", { yaml, base: serverVersion, force: force === true });
      serverVersion = body.version;
      if (body.warning) warnings.add(body.warning);
      // Was nach dem Erzeugen der YAML noch geändert wurde, ist nicht gespeichert.
      dirty = changes !== savedChanges;
      showDirty();
      renderAll();

      const time = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      const parts = [
        body.unchanged ? "Keine Änderung – nichts zu speichern." : `Gespeichert um ${time}.`
      ];
      if (sent.length) {
        parts.push(`${sent.length} ${plural(sent.length, "Logo", "Logos")} hochgeladen.`);
      }
      if (dirty) parts.push("Seither gibt es weitere, noch nicht gespeicherte Änderungen.");
      if (body.backup) parts.push("Die vorige Fassung liegt als Sicherung bereit.");
      if (removedParts.size) {
        parts.push(`Aus SVG-Logos entfernt (nicht nötig für die Anzeige): ${[...removedParts].join(", ")}.`);
      }
      for (const warning of warnings) {
        if (plainView() && /\.htaccess|custom_/i.test(warning)) {
          if (/custom_backups/i.test(warning)) {
            parts.push("Die Sicherungen sind möglicherweise über das Web abrufbar.");
          } else if (/\.htaccess/i.test(warning)) {
            parts.push(
              "Die Schutzdatei für Logo-Dateien ließ sich nicht anlegen; Logos werden ohne zusätzliche Schutzregeln ausgeliefert."
            );
          } else {
            parts.push("Hinweis des Servers zum Speicherort der Dateien.");
          }
          adminDetails.push(warning);
        } else {
          parts.push(warning);
        }
      }
      serverMessage(
        removedParts.size || warnings.size ? "warn" : "ok",
        parts.join(" "),
        adminDetails.join("\n")
      );
      serverSaveNotice = true;
      loadBackups();
      loadServerLogos();
      if (sent.length) checkServedLogo(sent[0]);
    } catch (err) {
      renderAll(); // hochgeladene Logos und umbenannte Pfade anzeigen
      if (err.status === 401) {
        expireSession();
      } else if (err.status === 403 && err.body && err.body.reason === "token" && !retried) {
        // In einem anderen Fenster neu angemeldet: neues Token holen, einmal wiederholen.
        saving = false;
        updateButtons();
        await checkServer();
        if (server.authenticated) {
          await saveToServer(force, true);
          return;
        }
        expireSession();
      } else if (err.status === 409 && err.body && "version" in err.body) {
        serverMessage("error", err.message);
        const overwrite = window.confirm(
          "Jemand hat die Konfiguration auf dem Server inzwischen geändert. Trotzdem mit " +
            "dieser Fassung überschreiben? Die andere Fassung bleibt als Sicherung erhalten.\n\n" +
            "Abbrechen: nichts speichern. Tipp: Erst „Als YAML exportieren (Sicherungskopie)“, " +
            "um die eigenen Änderungen zu behalten, dann „Neu vom Server laden“."
        );
        if (overwrite) {
          saving = false;
          updateButtons();
          await saveToServer(true, retried);
          return;
        }
        serverMessage(
          "error",
          "Nicht gespeichert. Die eigenen Änderungen sind noch im Editor – erst „Als YAML " +
            "exportieren (Sicherungskopie)“ herunterladen, dann „Neu vom Server laden“."
        );
      } else {
        const done = sent.length
          ? `(${sent.length} ${plural(sent.length, "Logo ist", "Logos sind")} schon hochgeladen.)`
          : "";
        const presented = presentServerError(err.message, done);
        serverMessage("error", `Nicht gespeichert: ${presented.text}`, presented.details);
      }
    } finally {
      saving = false;
      lockForms(false);
      updateButtons();
      $("serverPanel").setAttribute("aria-busy", "false");
      if (focusToken === "#serverSave" || focusToken === "#actionPrimary") {
        focusAfterRender([focusToken]);
      }
    }
  }

  // Liefert der Server ein gerade gespeichertes Logo aus? Ein Fehler 500 heißt
  // meist: Die .htaccess in custom_images/ ist auf diesem Server nicht erlaubt.
  async function checkServedLogo(path) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (res.status >= 500) {
        serverMessage(
          "error",
          `Der Webserver liefert die Logos nicht aus (Fehler ${res.status}). Bitte die Serverkonfiguration prüfen.`,
          `Fehler ${res.status}: Vermutlich erlaubt der Webserver die Datei custom_images/.htaccess nicht – bitte per FTP löschen.`
        );
      }
    } catch (err) {
      /* offline o. Ä.: nichts zu melden */
    }
  }

  $("setupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = $("setupSubmit");
    if (submit.dataset.idleLabel) return;
    const state = setupState();
    if (!state.valid) {
      setupMessage("error", state.text);
      updateSetupState();
      (state.passwordInvalid || !state.repeatInvalid ? $("setupPassword") : $("setupRepeat")).focus();
      return;
    }
    const password = $("setupPassword").value;
    setupMessage("", "");
    setBusy(submit, true, "Erzeuge Datei …");
    try {
      const body = await api("hash", { password });
      download(new Blob([body.file], { type: "application/x-php" }), "custom_editor.php");
      $("setupPassword").value = "";
      $("setupRepeat").value = "";
      setupMessage(
        "ok",
        "Zugangsdatei custom_editor.php wurde heruntergeladen. Per FTP in denselben Ordner wie " +
          "index.html legen und diese Seite neu laden."
      );
      announce("Zugangsdatei heruntergeladen");
    } catch (err) {
      setupMessage("error", err.message);
    } finally {
      setBusy(submit, false);
      updateSetupState();
    }
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = $("loginPassword");
    const submit = $("loginSubmit");
    if (submit.dataset.idleLabel) return;
    setBusy(submit, true, "Melde an …");
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
    try {
      const body = await api("login", { password: field.value });
      field.value = "";
      server.authenticated = true;
      server.token = body.token;
      serverMessage("", "");
      await checkServer();
      announce("Angemeldet");
      focusAfterRender(["#serverSave"]);
    } catch (err) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", "serverMessage");
      const presented = presentServerError(err.message);
      serverMessage("error", presented.text, presented.details);
      announce("Anmeldung fehlgeschlagen");
      field.select();
      field.focus();
    } finally {
      setBusy(submit, false);
    }
  });

  $("logoutButton").addEventListener("click", async () => {
    const button = $("logoutButton");
    if (saving || button.dataset.idleLabel) return;
    setBusy(button, true, "Melde ab …");
    try {
      await api("logout");
    } catch (err) {
      /* abgelaufen ist auch abgemeldet */
    } finally {
      setBusy(button, false);
    }
    server.authenticated = false;
    server.token = "";
    serverMessage("", "");
    renderServer();
    updateButtons();
    loadServerLogos(); // leert die Liste
    announce("Abgemeldet");
    focusAfterRender(["#loginPassword"]);
  });

  $("serverSave").addEventListener("click", () => saveToServer(false));

  $("actionPrimary").addEventListener("click", () => {
    if ($("actionPrimary").dataset.idleLabel) return;
    if (mode === "web") saveToServer(false);
    else if (attachedLogos().length) $("downloadZip").click();
    else $("downloadYaml").click();
  });

  $("actionIssues").addEventListener("click", () => {
    $("hIssues").setAttribute("tabindex", "-1");
    $("hIssues").focus();
    $("hIssues").scrollIntoView({ block: "start" });
  });

  $("backupRetry").addEventListener("click", () => loadBackups($("backupRetry")));

  $("backupLoad").addEventListener("click", async () => {
    const button = $("backupLoad");
    if (saving || button.dataset.idleLabel) return;
    const name = $("backupSelect").value;
    if (!name || !confirmDiscard()) return;
    const token = focusTokenFor(document.activeElement);
    setBusy(button, true, "Lade Sicherung …");
    try {
      const body = await api("load", { backup: name });
      if (loadText(body.yaml, "Sicherung")) {
        markDirty(); // noch nicht wiederhergestellt
        updateButtons();
        serverMessage(
          "ok",
          "Sicherung in den Editor geladen. Noch nicht gespeichert – mit „Speichern“ übernehmen."
        );
        announce("Sicherung in den Editor geladen. Noch nicht gespeichert.");
      }
    } catch (err) {
      if (err.status === 401) expireSession();
      else {
        const presented = presentServerError(err.message);
        serverMessage("error", presented.text, presented.details);
      }
    } finally {
      setBusy(button, false);
      updateButtons();
      focusAfterRender([token || "#backupLoad"]);
    }
  });

  /* ----------------------------------------------------------------- Start */

  const remote = location.protocol === "http:" || location.protocol === "https:";
  initialLoading = remote;
  if (!remote) document.body.classList.remove("ed-loading");

  placeServerPanel();
  applyMode();
  renderSetup();
  renderAll();

  // Auf einer ausgelieferten Instanz erst Status klären, dann die Konfiguration
  // laden – bis dahin zeigt die Seite einen Ladezustand statt eines leeren Modells.
  if (remote) {
    checkServer()
      .finally(async () => {
        await loadFromServer();
        initialLoading = false;
        document.body.classList.remove("ed-loading");
        renderAll();
      });
  }
})();
