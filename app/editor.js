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
  let loadError = "";
  let previewUrls = [];
  let previewIndex = 0;
  let dirty = false; // ungespeicherte Änderungen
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

  // Genau ein Punkt vor der Endung: editor-api.php lehnt "logo.php.png" ab,
  // weil manche Server solche Namen als PHP ausführen würden.
  function sanitizeFileName(name) {
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
    const clean = base
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/Ä/g, "Ae")
      .replace(/Ö/g, "Oe")
      .replace(/Ü/g, "Ue")
      .replace(/ß/g, "ss")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "")
      .slice(0, 80);
    return (clean || "logo") + ext;
  }

  // Tatsächlicher Bildtyp nach den ersten Bytes – die Endung lügt manchmal
  // (PNG, das .jpg heißt). Der Server prüft dasselbe und lehnt sonst ab.
  function detectImageType(bytes) {
    const starts = (...values) => values.every((value, index) => bytes[index] === value);
    if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return ".png";
    if (starts(0xff, 0xd8, 0xff)) return ".jpg";
    if (
      starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return ".webp";
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 4096));
    if (/<svg[\s>]/i.test(head)) return ".svg";
    return null;
  }

  // Angehängte Logos, auf die das Modell noch verweist (verwaiste fallen weg).
  function attachedLogos() {
    const paths = referencedPaths();
    return [...logoFiles].filter(([path]) => paths.has(path));
  }

  // Pfade, auf die das Modell gerade verweist.
  function referencedPaths() {
    const paths = new Set();
    for (const card of model.cards) if (card.logo) paths.add(card.logo);
    for (const op of model.operators) if (op.logo) paths.add(op.logo);
    return paths;
  }

  // Ein neues Logo bekommt einen Namen, den weder ein anderer Anhang noch ein
  // anderer Eintrag benutzt – sonst zeigten zwei Karten dasselbe Bild.
  function uniqueLogoPath(name, entry) {
    const taken = new Set(logoFiles.keys());
    for (const card of model.cards) if (card !== entry && card.logo) taken.add(card.logo);
    for (const op of model.operators) if (op !== entry && op.logo) taken.add(op.logo);

    const dot = name.lastIndexOf(".");
    const base = name.slice(0, dot);
    const ext = name.slice(dot);
    let path = `${L.CARD_LOGO_DIR}${name}`;
    for (let n = 2; taken.has(path); n++) {
      path = `${L.CARD_LOGO_DIR}${base.slice(0, 76)}-${n}${ext}`;
    }
    return path;
  }

  // Angehängter Logo-Pfad an allen Stellen umbenennen (nach Namenskonflikt auf dem Server).
  function renameAttachment(from, to) {
    const file = logoFiles.get(from);
    logoFiles.delete(from);
    logoFiles.set(to, file);
    for (const card of model.cards) if (card.logo === from) card.logo = to;
    for (const op of model.operators) if (op.logo === from) op.logo = to;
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

  async function loadServerLogos() {
    let next = [];
    if (plainView() && server.authenticated) {
      try {
        next = ((await api("logos")).logos || []).map((name) => L.CARD_LOGO_DIR + name);
      } catch (err) {
        next = [];
      }
    }
    // Nur neu aufbauen, wenn sich etwas ändert – sonst verlöre ein Feld den Fokus.
    if (next.join("\n") === serverLogos.join("\n")) return;
    serverLogos = next;
    renderCards();
    renderOperators();
  }

  let logoTarget = null; // { kind, index } des Eintrags, für den gewählt wird
  let shownChoices = [];

  function openLogoDialog(kind, index) {
    const entry = kind === "cards" ? model.cards[index] : model.operators[index];
    if (!entry) return;
    logoTarget = { kind, index };
    shownChoices = logoChoices();
    const web = plainView();
    $("logoChoices").innerHTML = shownChoices
      .map((choice, i) => {
        const current = choice.path === entry.logo;
        const missing = logoStatus.get(choice.path) === "missing";
        return `
        <button type="button" class="ed-logo-choice" data-action="logo-use" data-choice="${i}"
                ${current ? "disabled aria-current=\"true\"" : ""}>
          <img src="${esc(logoSrc(choice.path))}" alt="">
          <span class="ed-logo-choice-users">${choice.users.length
            ? esc(choice.users.join(", "))
            : `<span class="ed-logo-choice-note">nicht verwendet</span>`}</span>
          ${current ? `<span class="ed-logo-choice-note">aktuelles Logo</span>` : ""}
          ${missing ? `<span class="ed-logo-choice-note ed-fileinfo--bad">fehlt auf dem Server</span>` : ""}
          ${web ? "" : `<span class="ed-logo-choice-note">${esc(choice.path)}</span>`}
        </button>`;
      })
      .join("");
    $("logoDialog").showModal();
  }

  $("logoDialogClose").addEventListener("click", () => $("logoDialog").close());
  // Klick neben den Inhalt (auf den Hintergrund) schließt ebenfalls.
  $("logoDialog").addEventListener("click", (event) => {
    if (event.target === $("logoDialog")) $("logoDialog").close();
  });

  function markDirty() {
    dirty = true;
  }

  function confirmDiscard() {
    return (
      !dirty ||
      window.confirm(
        "Es gibt ungespeicherte Änderungen. Verwerfen? (Abbrechen: zuerst speichern oder " +
          "„Nur YAML herunterladen“.)"
      )
    );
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

  function logoRow(kind, index, value) {
    const file = logoFiles.get(value);
    const status = logoStatus.get(value);
    const web = plainView();
    const note = file
      ? web
        ? `neu: ${esc(file.name)} – wird beim Speichern hochgeladen`
        : `angehängt: ${esc(file.name)}`
      : status === "ok"
        ? web ? "" : "auf dem Server vorhanden"
        : status === "missing"
          ? web ? "Logo fehlt auf dem Server – bitte neu hochladen" : "auf dem Server nicht gefunden"
          : "";
    const pickLabel = web ? (value ? "Logo ersetzen …" : "Logo hochladen …") : "Logo-Datei …";
    const canChoose = logoChoices().some((choice) => choice.path !== value);

    // Ein echter Button öffnet die (unsichtbare) Dateiauswahl – so geht es auch
    // mit der Tastatur.
    return `
      <div class="ed-row ed-row--wrap ed-logo">
        <input type="file" class="sr-only" tabindex="-1" aria-hidden="true"
               accept="${LOGO_EXTENSIONS.join(",")}" data-logo="${kind}" data-index="${index}">
        <button type="button" class="ed-button ed-button--small" data-action="logo-pick"
                data-kind="${kind}" data-index="${index}">${pickLabel}</button>
        ${canChoose
          ? `<button type="button" class="ed-button ed-button--small" data-action="logo-choose"
                     data-kind="${kind}" data-index="${index}">Vorhandenes …</button>`
          : ""}
        <span class="ed-fileinfo ${status === "missing" ? "ed-fileinfo--bad" : ""}">${note}</span>
        ${file
          ? `<button type="button" class="ed-button ed-button--small ed-button--ghost"
                     data-action="logo-detach" data-kind="${kind}" data-index="${index}">
               Anhang entfernen
             </button>`
          : web && value
            ? `<button type="button" class="ed-button ed-button--small ed-button--ghost"
                       data-action="logo-clear" data-kind="${kind}" data-index="${index}">
                 Logo entfernen
               </button>`
            : ""}
      </div>
    `;
  }

  // Kleines Logo in der Zeile: erkennt man schneller als jeden Pfad.
  function thumb(path) {
    const src = path ? logoSrc(path) : "";
    if (!src) return `<span class="ed-thumb ed-thumb--empty" aria-hidden="true"></span>`;
    return `<img class="ed-thumb" src="${esc(src)}" alt="">`;
  }

  // Kopfzeile eines Eintrags. toggle = false: ohne Auf-/Zuklappen (Karten).
  function itemHead(kind, index, count, title, subtitle, logo, open, toggle) {
    const name = esc(title);
    const label = toggle
      ? `<button type="button" class="ed-item-toggle" data-action="toggle-${kind}"
                data-index="${index}" aria-expanded="${open ? "true" : "false"}">
          ${thumb(logo)}
          <span class="ed-item-text">
            <span class="ed-item-title">${name}</span>
            <span class="ed-item-sub">${esc(subtitle)}</span>
          </span>
          <span class="ed-item-chevron">${icon(open ? "chevron-down" : "chevron-right")}</span>
        </button>`
      : `<div class="ed-item-toggle ed-item-toggle--static">
          ${thumb(logo)}
          <span class="ed-item-text"><span class="ed-item-title">${name}</span></span>
        </div>`;
    return `
      <div class="ed-item-head">
        ${label}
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
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-card">${icon("plus")}Karte anlegen</button>
        </div>`;
      return;
    }

    list.innerHTML = model.cards
      .map((card, index) => {
        const title = card.name || `Karte ${index + 1}`;
        return `
      <div class="ed-item ed-item--card">
        ${itemHead("card", index, model.cards.length, title, "", card.logo, true, false)}
        <div class="ed-item-body">
          <div class="ed-grid ed-grid--card${plainView() ? " ed-grid--plain" : ""}">
            <label class="ed-field">
              <span>Name</span>
              <input type="text" data-bind="cards.${index}.name" value="${esc(card.name)}">
            </label>
            ${plainView() ? "" : `<label class="ed-field">
              <span>Logo-Pfad</span>
              <input type="text" data-bind="cards.${index}.logo" value="${esc(card.logo)}"
                     placeholder="./custom_images/karte.svg">
            </label>`}
            ${logoRow("cards", index, card.logo)}
          </div>
        </div>
      </div>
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
                      placeholder="z. B. 0,45 €/kWh">${esc(slot.price)}</textarea>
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
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-operator">${icon("plus")}Ladestation anlegen</button>
        </div>`;
      return;
    }

    list.innerHTML = model.operators
      .map((op, index) => {
        const open = op._open === true;
        const title = op.name || `Ladestation ${index + 1}`;

        return `
      <div class="ed-item${open ? " ed-item--open" : ""}">
        ${itemHead("op", index, model.operators.length, title, operatorSubtitle(op), op.logo, open, true)}
        <div class="ed-item-body${open ? "" : " hidden"}">

        <div class="ed-grid">
          <label class="ed-field">
            <span>Name</span>
            <input type="text" data-bind="operators.${index}.name" value="${esc(op.name)}">
          </label>
          ${plainView() ? "" : `<label class="ed-field">
            <span>ID</span>
            <input type="text" data-bind="operators.${index}.id" value="${esc(op.id)}"
                   aria-describedby="opIdNote${index}">
            <small class="ed-note" id="opIdNote${index}">Intern, muss eindeutig sein.</small>
          </label>`}
        </div>

        <div class="ed-grid">
          <div>
            ${plainView() ? `<span class="ed-field"><span>Logo</span></span>` : `<label class="ed-field">
              <span>Logo-Pfad</span>
              <input type="text" data-bind="operators.${index}.logo" value="${esc(op.logo)}"
                     placeholder="./custom_images/betreiber.svg">
            </label>`}
            ${logoRow("operators", index, op.logo)}
          </div>
          <label class="ed-field">
            <span>Betreiber-Info</span>
            <textarea rows="3" data-bind="operators.${index}.operator_info"
                      placeholder="optional – erscheint beim Auswählen und muss bestätigt werden">${esc(op.operator_info)}</textarea>
          </label>
        </div>

        <div class="ed-slots">
          ${slotFields(index, "preferred", "Empfohlene Karte", op.preferred)}
          <button type="button" class="ed-swap" data-action="op-swap" data-index="${index}"
                  aria-label="Empfohlene und alternative Karte tauschen" title="Tauschen">
            ${icon("swap-horizontal")}
          </button>
          ${slotFields(index, "fallback", "Alternative", op.fallback)}
        </div>

        </div>
      </div>
    `;
      })
      .join("");
  }

  function renderPreviewSelect() {
    const select = $("previewSelect");
    if (previewIndex >= model.operators.length) previewIndex = 0;

    select.innerHTML = model.operators
      .map(
        (op, index) =>
          `<option value="${index}"${index === previewIndex ? " selected" : ""}>${esc(
            op.name || `Ladestation ${index + 1}`
          )}</option>`
      )
      .join("");
    select.disabled = !model.operators.length;
  }

  function previewCard(slot, title) {
    const card = model.cards.find((entry) => entry.key === slot.card);
    if (!card) return `<div class="muted">—</div>`;

    const logo = card.logo
      ? `<img class="logo" src="${esc(logoSrc(card.logo))}" alt="${esc(card.name)} Logo">`
      : `<div class="logo" aria-hidden="true"></div>`;

    const price = slot.price
      ? `<div class="price-pill">${esc(slot.price)}</div>`
      : "";
    const info = slot.info ? `<div class="card-info">${esc(slot.info)}</div>` : "";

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
        <article class="card-shell card-shell--primary">
          <div class="shell-head">
            <div class="shell-title">LADEKARTE</div>
            <div class="chip chip--ok">Empfohlen für ${esc(op.name || "…")}</div>
          </div>
          <div class="card-inner">${previewCard(op.preferred)}</div>
        </article>

        <article class="card-shell card-shell--secondary">
          <div class="shell-head">
            <div class="shell-title">LADEKARTE ALTERNATIV</div>
          </div>
          <div class="card-inner">${previewCard(op.fallback)}</div>
        </article>
      </div>
    `;
  }

  function renderIssues() {
    const box = $("issues");
    const issues = checkModel();
    const errors = issues.filter((issue) => issue.level === "error").length;
    const warnings = issues.length - errors;

    announceIssues(loadError ? errors + 1 : errors, warnings);

    if (!loadError && !issues.length) {
      box.innerHTML = `<div class="ed-issue ed-issue--ok">Keine Probleme gefunden.</div>`;
      return;
    }

    // Schwere auch als Wort, nicht nur als Farbe.
    const word = (level) => (level === "error" ? "Fehler" : "Hinweis");
    const rows = [];
    if (loadError) {
      rows.push(`<li class="ed-issue ed-issue--error"><span class="ed-issue-kind">Fehler</span> ${esc(loadError)}</li>`);
    }
    for (const issue of issues) {
      rows.push(
        `<li class="ed-issue ed-issue--${issue.level}"><span class="ed-issue-kind">${word(issue.level)}</span> ` +
          `<strong>${esc(issue.where)}:</strong> ${esc(issue.message)}</li>`
      );
    }

    const total = loadError ? errors + 1 : errors;
    box.innerHTML =
      `<div class="ed-issue-head">${total} Fehler, ${warnings} Hinweise</div>` +
      `<ul class="ed-issue-list">${rows.join("")}</ul>`;
  }

  // Prüfergebnis ansagen – nur wenn sich die Zahlen ändern, und erst wenn das
  // Tippen kurz ruht (refresh() läuft bei jedem Tastendruck).
  let issueTimer = null;
  let issueSpoken = "";
  function announceIssues(errors, warnings) {
    const text = errors || warnings ? `${errors} Fehler, ${warnings} Hinweise` : "Keine Probleme";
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

  // Nach dem Neuaufbau einer Liste den Fokus wieder an die passende Stelle setzen.
  function focusAfterRender(selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element && !element.disabled) {
        element.focus();
        return;
      }
    }
  }

  function renderYaml() {
    $("yamlOutput").textContent = L.toYaml(model);
  }

  function updateButtons() {
    const issues = checkModel();
    const errors = issues.some((issue) => issue.level === "error");
    const logoCount = attachedLogos().length;
    const withLogos = logoCount > 0;

    $("serverSave").disabled = errors || saving;
    $("downloadYaml").disabled = errors;
    $("downloadZip").disabled = errors || !withLogos;
    $("downloadZip").textContent = withLogos
      ? `ZIP (${logoCount} Logo${logoCount === 1 ? "" : "s"})`
      : "ZIP";

    // Genau ein gefüllter Knopf: mit eingerichtetem Server das Speichern dort,
    // sonst der Download.
    const serverMode = mode === "web";
    $("downloadZip").classList.toggle("ed-button--primary", !serverMode && withLogos);
    $("downloadYaml").classList.toggle("ed-button--primary", !serverMode && !withLogos);

    $("saveHint").innerHTML = withLogos
      ? `ZIP mit <code>custom_data.yaml</code> und ${logoCount} Logo-Datei(en) für ` +
        `<code>custom_images/</code> – im Webroot entpacken.`
      : `<code>custom_data.yaml</code> neben <code>index.html</code> legen. Ein ZIP gibt es, ` +
        `sobald Logos angehängt sind.`;
    showDirty();
  }

  function showDirty() {
    document.querySelectorAll("[data-dirty]").forEach((note) => note.classList.toggle("hidden", !dirty));
  }

  function renderAll() {
    renderMeta();
    renderCards();
    renderOperators();
    renderPreviewSelect();
    renderPreview();
    renderIssues();
    renderYaml();
    updateButtons();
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
    try {
      const data = jsyaml.load(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Die Datei enthält keine LADEGAMS-Konfiguration.");
      }
      model = L.toModel(data);
      for (const card of model.cards) usedCardKeys.add(card.key);
      releasePreviewUrls();
      logoFiles.clear();
      logoStatus.clear();
      previewIndex = 0;
      dirty = false;
      showDirty();
      $("fileInfo").textContent = name || "";
      prepareWebView();
      renderAll();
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

  document.addEventListener("input", (event) => {
    const input = event.target;
    if (input.matches("input[type=file]")) return;

    const path = input.getAttribute("data-bind");
    if (!path) return;

    setPath(path, input.value);
    markDirty();

    if (path.endsWith(".card")) {
      renderPreviewSelect();
      renderPreview();
    }

    // Kartenname: Kopfzeile der Karte und Auswahllisten der Stationen sofort nachziehen.
    const cardName = /^cards\.(\d+)\.name$/.exec(path);
    if (cardName) {
      const index = Number(cardName[1]);
      const title = document.querySelectorAll("#cardsList .ed-item-title")[index];
      if (title) title.textContent = input.value || `Karte ${index + 1}`;
      renderOperators();
    }
    const opName = /^operators\.(\d+)\.name$/.exec(path);
    if (opName) {
      const index = Number(opName[1]);
      const title = document.querySelectorAll("#operatorsList .ed-item-title")[index];
      if (title) title.textContent = input.value || `Ladestation ${index + 1}`;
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
      if (file.size > logoMaxBytes) {
        loadError = `Logo „${file.name}“ ist größer als ${megabytes(logoMaxBytes)}. Bitte verkleinern.`;
        renderIssues();
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        let bytes = new Uint8Array(reader.result);
        let removed = [];
        const type = detectImageType(bytes);
        if (!type) {
          loadError = `Logo „${file.name}“: nur PNG, JPG, WebP oder SVG sind möglich.`;
          renderIssues();
          return;
        }
        if (type === ".svg" && server.available && server.svg === false) {
          loadError =
            `Logo „${file.name}“: Dieser Server kann SVG-Dateien nicht prüfen (PHP-Erweiterung ` +
            "dom fehlt). Bitte das Logo als PNG exportieren.";
          renderIssues();
          return;
        }
        if (type === ".svg") {
          const cleaned = cleanSvg(bytes);
          if (cleaned.problem) {
            loadError = `Logo „${file.name}“ abgelehnt: ${cleaned.problem}. Bitte als PNG exportieren.`;
            renderIssues();
            return;
          }
          bytes = cleaned.bytes;
          removed = cleaned.removed;
        }
        // Endung nach dem tatsächlichen Inhalt (ein PNG namens .jpg wird .png).
        let name = sanitizeFileName(file.name);
        const dot = name.lastIndexOf(".");
        const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
        const sameType = ext === type || (type === ".jpg" && ext === ".jpeg");
        if (!sameType) name = `${dot > 0 ? name.slice(0, dot) : name}${type}`;

        loadError = "";
        const path = uniqueLogoPath(name, entry);
        logoFiles.set(path, { name: file.name, bytes, removed, type: type === ".svg" ? "image/svg+xml" : "" });
        logoStatus.delete(path);
        entry.logo = path;
        markDirty();
        renderAll();
      };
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
      model.cards.push({
        key,
        name: "",
        logo: "",
        extra: {},
        _open: true
      });
      focus = [`[data-bind="cards.${model.cards.length - 1}.name"]`];
    } else if (action === "toggle-card") {
      const card = model.cards[index];
      card._open = card._open === false;
      renderCards();
      renderPreview();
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
          `„${cardLabel(card)}“ ist ${users.length} Ladestation(en) zugeordnet. ` +
            "Trotzdem löschen? Dort steht danach „— keine —“."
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
      // Teilt ein anderer Eintrag den Anhang, bleibt er für diesen erhalten.
      if (!referencedPaths().has(path)) logoFiles.delete(path);
    } else if (action === "logo-use") {
      const choice = shownChoices[Number(button.getAttribute("data-choice"))];
      const target = logoTarget;
      $("logoDialog").close();
      if (!choice || !target) return;
      const entry = target.kind === "cards" ? model.cards[target.index] : model.operators[target.index];
      if (!entry) return;
      entry.logo = choice.path;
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
      focus = [`[data-bind="operators.${model.operators.length - 1}.name"]`];
    } else if (action === "toggle-op") {
      // Immer nur eine Station offen; die Vorschau zeigt die geöffnete.
      const op = model.operators[index];
      const open = op._open !== true;
      for (const other of model.operators) other._open = false;
      op._open = open;
      if (open) previewIndex = index;
      renderOperators();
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

  async function loadFromServer() {
    loadError = "";
    try {
      // Über den Endpunkt kommt die Version mit, gegen die später gespeichert wird.
      if (mode === "web") {
        const body = await api("load");
        const label = body.example
          ? "Beispielkonfiguration (noch keine eigene custom_data.yaml)"
          : "custom_data.yaml (vom Server)";
        if (loadText(body.yaml, label)) serverVersion = body.version;
        return;
      }
      // Ohne PHP: eigene Datei, sonst das Beispiel.
      let res = await fetch("./custom_data.yaml", { cache: "no-store" });
      let label = "custom_data.yaml (vom Server)";
      // Fehlt die Datei (404 oder die Startseite als HTML), das Beispiel laden.
      if (res.status === 404 || (res.ok && /text\/html/i.test(res.headers.get("Content-Type") || ""))) {
        res = await fetch("./custom_data.example.yaml", { cache: "no-store" });
        label = "Beispielkonfiguration (noch keine eigene custom_data.yaml)";
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      loadText(await res.text(), label);
    } catch (err) {
      loadError =
        "Die Datei konnte nicht vom Server geladen werden. Wenn die Seite lokal per " +
        "file:// geöffnet ist, bitte die Datei über „Datei öffnen“ auswählen.";
      renderIssues();
    }
  }

  // Manuell in der Datei-Leiste, web-verwaltet in der Karte "Auf dem Server speichern"
  ["exampleButton", "serverReload"].forEach((id) => {
    $(id).addEventListener("click", () => {
      if (confirmDiscard()) loadFromServer();
    });
  });

  $("newButton").addEventListener("click", () => {
    if (!confirmDiscard()) return;
    usedCardKeys.add("karte1");
    serverVersion = null;
    dirty = false;
    showDirty();
    model = L.emptyModel();
    model.cards.push({ key: "karte1", name: "", logo: "", extra: {} });
    model.operators.push({
      id: "station1",
      name: "",
      logo: "",
      operator_info: "",
      preferred: { card: "karte1", price: "", info: "" },
      fallback: { card: "karte1", price: "", info: "" },
      extra: {}
    });
    releasePreviewUrls();
    logoFiles.clear();
    logoStatus.clear();
    previewIndex = 0;
    loadError = "";
    $("fileInfo").textContent = "neue Konfiguration";
    renderAll();
  });

  $("logoCheckButton").addEventListener("click", () => checkLogos());

  async function checkLogos() {
    logoStatus.clear();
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

    renderCards();
    renderOperators();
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

  // Web-Modus: Kopie der aktuellen Fassung im Editor, nur als Sicherung.
  $("exportYaml").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const stamp = new Date().toISOString().slice(0, 10);
    download(new Blob([yaml], { type: "text/yaml;charset=utf-8" }), `custom_data-${stamp}.yaml`);
  });

  $("downloadYaml").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    download(new Blob([yaml], { type: "text/yaml;charset=utf-8" }), "custom_data.yaml");
    dirty = false;
    showDirty();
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
  });

  /* --------------------------------------------------------- Ziehen & Ablegen */

  // Datei ablegen = Datei öffnen; das gibt es nur im manuellen Modus.
  ["dragenter", "dragover"].forEach((type) =>
    document.addEventListener(type, (event) => {
      event.preventDefault();
      if (mode !== "manual") return;
      document.body.classList.add("ed-dragging");
    })
  );

  ["dragleave", "drop"].forEach((type) =>
    document.addEventListener(type, (event) => {
      event.preventDefault();
      if (type === "dragleave" && event.relatedTarget) return;
      document.body.classList.remove("ed-dragging");
    })
  );

  document.addEventListener("drop", (event) => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file && mode === "manual") loadFile(file);
  });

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
    configInvalid: false,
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
   */
  let mode = "manual";

  function applyMode() {
    document.querySelectorAll("[data-mode]").forEach((element) => {
      element.classList.toggle("hidden", element.getAttribute("data-mode") !== mode);
    });
    const badge = $("modeBadge");
    badge.textContent = mode === "web" ? "Web-verwaltet" : "Manuell (YAML)";
    badge.classList.toggle("ed-mode--web", mode === "web");
    $("modeTip").textContent = MODE_TIPS[mode];
    prepareWebView();
    if (model) renderAll();
  }

  // Web-verwaltet zeigt keine IDs und Dateipfade (plainView): Der Editor vergibt
  // IDs selbst, repariert ungültige und prüft die Logos von sich aus.
  function plainView() {
    return mode === "web";
  }

  function checkModel() {
    return L.validate(model, { plain: plainView() });
  }

  function prepareWebView() {
    if (!plainView() || !model) return;
    if (L.repairOperatorIds(model)) {
      dirty = true;
      showDirty();
    }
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
      "Editor selbst. Zurück zu „Manuell“ geht nur über den Server (FTP)."
  };

  // Tooltip der Betriebsart: Esc blendet ihn aus (WCAG 1.4.13), bis Maus oder
  // Fokus die Plakette verlassen.
  $("modeBadge").addEventListener("keydown", (event) => {
    if (event.key === "Escape") $("modeWrap").classList.add("ed-tip-off");
  });
  ["mouseleave", "focusout"].forEach((type) => {
    $("modeWrap").addEventListener(type, () => $("modeWrap").classList.remove("ed-tip-off"));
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

  function serverMessage(level, text) {
    // Die Meldung bleibt immer im DOM (Live-Region); leer ist sie nur unsichtbar.
    const box = $("serverMessage");
    if (!text) {
      box.className = "ed-issue ed-msg";
      box.textContent = "";
      return;
    }
    box.className = `ed-issue ed-msg ed-issue--${level}`;
    box.textContent = text;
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
        "Die Zugangsdatei <code>custom_editor.php</code> ist beschädigt. Per FTP löschen, " +
        "diese Seite neu laden (dann ist die Installation wieder manuell) und unter " +
        "„Auf Web-Verwaltung umstellen“ eine neue erzeugen.";
      return;
    }

    if (!server.authenticated) {
      showOnly("loginForm");
      hint.textContent = "Mit dem Passwort dieser Installation anmelden.";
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
      "Danach wird die Konfiguration hier im Editor bearbeitet und direkt auf dem Server " +
      "gespeichert, mit Sicherungen. Passwort festlegen, die erzeugte Datei " +
      "<code>custom_editor.php</code> per FTP in denselben Ordner wie <code>index.html</code> " +
      "legen und die Seite neu laden. Der Umweg über FTP stellt sicher, dass nur umstellen " +
      "kann, wer Zugriff auf den Server hat. Zurück zur Datei: <code>custom_editor.php</code> " +
      "löschen oder umbenennen.";
  }

  async function loadBackups() {
    const select = $("backupSelect");
    let names = [];
    try {
      names = (await api("backups")).backups || [];
    } catch (err) {
      names = [];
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
  }

  async function checkServer() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return;
    try {
      const status = await api("status");
      server.available = true;
      server.configured = status.configured === true;
      server.configInvalid = status.configInvalid === true;
      server.https = status.https === true;
      server.authenticated = status.authenticated === true;
      server.writable = status.writable !== false;
      server.svg = !(status.limits && status.limits.svg === false);
      if (status.limits && Number.isFinite(status.limits.logoBytes) && status.limits.logoBytes > 0) {
        logoMaxBytes = Math.min(logoMaxBytes, status.limits.logoBytes);
      }
      server.token = status.token || "";
      mode = status.mode === "web" ? "web" : "manual";
    } catch (err) {
      // Kein PHP, kein Endpunkt oder ein Fehler: Der Editor bleibt beim Download.
      server.available = false;
      mode = "manual";
    }
    applyMode();
    renderServer();
    renderSetup();
    updateButtons();
    if (server.authenticated) loadBackups();
    loadServerLogos();
  }

  function expireSession() {
    server.authenticated = false;
    server.token = "";
    renderServer();
    serverMessage(
      "warn",
      "Die Anmeldung ist abgelaufen. Bitte neu anmelden – die Änderungen bleiben im Editor."
    );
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
        const name = current.split("/").pop();
        const dot = name.lastIndexOf(".");
        const base = name.slice(0, dot).replace(/-\d+$/, "").slice(0, 76);
        const next = `${L.CARD_LOGO_DIR}${base}-${attempt + 2}${name.slice(dot)}`;
        renameAttachment(current, next);
        current = next;
      }
    }
    throw new Error(`Für das Logo „${file.name}“ ließ sich kein freier Dateiname finden.`);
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

    saving = true;
    updateButtons();
    serverMessage("warn", "Speichere …");

    const sent = [];
    const removedParts = new Set();
    const warnings = new Set();
    try {
      // Logos einzeln: So bleibt jede Anfrage unter dem PHP-Limit des Servers.
      for (const [path, file] of attachedLogos()) {
        const stored = await uploadLogo(path, file, removedParts, warnings);
        sent.push(stored);
        logoFiles.delete(stored);
        logoStatus.set(stored, "ok");
      }

      const yaml = L.toYaml(model);
      const problem = yamlProblem(yaml);
      if (problem) throw new Error(problem);

      const body = await api("save", { yaml, base: serverVersion, force: force === true });
      serverVersion = body.version;
      dirty = false;
      showDirty();
      renderAll();

      const parts = [body.unchanged ? "Keine Änderung – nichts zu speichern." : "Gespeichert."];
      if (sent.length) parts.push(`${sent.length} Logo${sent.length === 1 ? "" : "s"} hochgeladen.`);
      if (body.backup) parts.push("Die vorige Fassung liegt als Sicherung bereit.");
      if (removedParts.size) {
        parts.push(`Aus SVG-Logos entfernt (nicht nötig für die Anzeige): ${[...removedParts].join(", ")}.`);
      }
      for (const warning of warnings) parts.push(warning);
      serverMessage(removedParts.size || warnings.size ? "warn" : "ok", parts.join(" "));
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
            "Abbrechen: nichts speichern. Tipp: Erst „Als YAML exportieren“, um die eigenen " +
            "Änderungen zu behalten, dann „Neu vom Server laden“."
        );
        if (overwrite) {
          saving = false;
          await saveToServer(true, retried);
          return;
        }
        serverMessage(
          "error",
          "Nicht gespeichert. Die eigenen Änderungen sind noch im Editor – erst herunterladen, " +
            "dann „Vom Server laden“."
        );
      } else {
        const done = sent.length ? ` (${sent.length} Logo(s) sind schon hochgeladen.)` : "";
        serverMessage("error", `Nicht gespeichert: ${err.message}${done}`);
      }
    } finally {
      saving = false;
      updateButtons();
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
          "Der Webserver liefert die Logos nicht aus (Fehler " + res.status + "). Vermutlich " +
            "erlaubt er die Datei custom_images/.htaccess nicht – bitte per FTP löschen."
        );
      }
    } catch (err) {
      /* offline o. Ä.: nichts zu melden */
    }
  }

  $("setupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = $("setupPassword").value;
    if (password !== $("setupRepeat").value) {
      setupMessage("error", "Die beiden Passwörter stimmen nicht überein.");
      return;
    }
    // Wie der Server: mindestens 16 Zeichen, höchstens 72 Byte (bcrypt).
    if ([...password].length < 16) {
      setupMessage("error", "Das Passwort braucht mindestens 16 Zeichen.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setupMessage(
        "error",
        "Das Passwort ist zu lang (höchstens 72 Byte – Umlaute zählen doppelt, Emojis vierfach)."
      );
      return;
    }
    try {
      const body = await api("hash", { password });
      download(new Blob([body.file], { type: "application/x-php" }), "custom_editor.php");
      $("setupPassword").value = "";
      $("setupRepeat").value = "";
      setupMessage(
        "ok",
        "custom_editor.php wurde heruntergeladen. Per FTP in denselben Ordner wie index.html " +
          "legen und diese Seite neu laden."
      );
    } catch (err) {
      setupMessage("error", err.message);
    }
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = $("loginPassword");
    try {
      const body = await api("login", { password: field.value });
      field.value = "";
      server.authenticated = true;
      server.token = body.token;
      serverMessage("", "");
      await checkServer();
    } catch (err) {
      serverMessage("error", err.message);
      field.select();
    }
  });

  $("logoutButton").addEventListener("click", async () => {
    try {
      await api("logout");
    } catch (err) {
      /* abgelaufen ist auch abgemeldet */
    }
    server.authenticated = false;
    server.token = "";
    serverMessage("", "");
    renderServer();
    loadServerLogos(); // leert die Liste
  });

  $("serverSave").addEventListener("click", () => saveToServer(false));

  $("backupLoad").addEventListener("click", async () => {
    const name = $("backupSelect").value;
    if (!name || !confirmDiscard()) return;
    try {
      const body = await api("load", { backup: name });
      if (loadText(body.yaml, name)) {
        dirty = true; // noch nicht wiederhergestellt
        serverMessage(
          "ok",
          "Sicherung in den Editor geladen. Zum Wiederherstellen „Auf dem Server speichern“."
        );
      }
    } catch (err) {
      if (err.status === 401) expireSession();
      else serverMessage("error", err.message);
    }
  });

  /* ----------------------------------------------------------------- Start */

  applyMode();
  renderSetup();
  renderAll();

  // Auf einer ausgelieferten Instanz direkt die Konfiguration vom Server laden.
  if (location.protocol === "http:" || location.protocol === "https:") {
    checkServer().finally(loadFromServer);
  }
})();
