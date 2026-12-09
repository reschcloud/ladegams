/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Oberfläche des Konfigurations-Editors. Die Logik (YAML, ZIP, Prüfungen)
 * steckt in editor-lib.js; hier geht es nur um DOM und Dateien.
 *
 * Nichts wird hochgeladen: Dateien werden im Browser gelesen, das Ergebnis
 * wird als Download angeboten.
 */

(function () {
  "use strict";

  const L = window.EditorLib;
  const $ = (id) => document.getElementById(id);

  let model = L.emptyModel();
  let logoFiles = new Map(); // Zielpfad → { name, bytes }
  let logoStatus = new Map(); // Zielpfad → "ok" | "missing"
  let loadError = "";
  let previewUrls = [];
  let previewIndex = 0;

  /* ------------------------------------------------------------- Helfer */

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

  // Angehängte Datei als Objekt-URL, sonst der Pfad aus der Konfiguration.
  function logoSrc(path) {
    const file = logoFiles.get(path);
    if (!file) return path;
    const url = URL.createObjectURL(new Blob([file.bytes]));
    previewUrls.push(url);
    return url;
  }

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
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "");
    return (clean || "logo") + (ext || "");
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
    const note = file
      ? `angehängt: ${esc(file.name)}`
      : status === "ok"
        ? "auf dem Server vorhanden"
        : status === "missing"
          ? "auf dem Server nicht gefunden"
          : "";

    return `
      <div class="ed-row ed-row--wrap ed-logo">
        <label class="ed-button ed-button--small">
          <input type="file" accept=".svg,.png,.jpg,.jpeg,.webp,image/*"
                 data-logo="${kind}" data-index="${index}" hidden>
          Logo-Datei …
        </label>
        <span class="ed-fileinfo ${status === "missing" ? "ed-fileinfo--bad" : ""}">${note}</span>
      </div>
    `;
  }

  function itemHead(kind, index, title, subtitle, open) {
    return `
      <div class="ed-item-head">
        <button type="button" class="ed-item-toggle" data-action="toggle-${kind}"
                data-index="${index}" aria-expanded="${open ? "true" : "false"}">
          <span class="ed-item-chevron">${open ? "▾" : "▸"}</span>
          <span class="ed-item-title">${esc(title)}</span>
          <span class="ed-item-sub">${esc(subtitle)}</span>
        </button>
        <div class="ed-item-actions">
          <button type="button" data-action="${kind}-up" data-index="${index}" title="nach oben">↑</button>
          <button type="button" data-action="${kind}-down" data-index="${index}" title="nach unten">↓</button>
          <button type="button" data-action="${kind}-remove" data-index="${index}" title="löschen">✕</button>
        </div>
      </div>
    `;
  }

  function renderCards() {
    const list = $("cardsList");
    if (!model.cards.length) {
      list.innerHTML = `<p class="ed-empty">Noch keine Karte angelegt.</p>`;
      return;
    }

    list.innerHTML = model.cards
      .map((card, index) => {
        const open = card._open !== false;
        const subtitle = card.logo ? card.logo : "kein Logo";
        return `
      <div class="ed-item${open ? " ed-item--open" : ""}">
        ${itemHead("card", index, card.name || `Karte ${index + 1}`, subtitle, open)}
        <div class="ed-item-body${open ? "" : " hidden"}">
          <div class="ed-grid">
            <label class="ed-field">
              <span>Name</span>
              <input type="text" data-bind="cards.${index}.name" value="${esc(card.name)}">
            </label>
            <label class="ed-field">
              <span>Logo-Pfad</span>
              <input type="text" data-bind="cards.${index}.logo" value="${esc(card.logo)}"
                     placeholder="./custom_images/karte.svg">
            </label>
          </div>
          ${logoRow("cards", index, card.logo)}
        </div>
      </div>
    `;
      })
      .join("");
  }

  function cardOptions(selected) {
    const options = [`<option value="">— keine —</option>`];
    for (const card of model.cards) {
      options.push(
        `<option value="${esc(card.key)}"${card.key === selected ? " selected" : ""}>${esc(
          card.name || card.key
        )}</option>`
      );
    }
    return options.join("");
  }

  function renderOperators() {
    const list = $("operatorsList");
    if (!model.operators.length) {
      list.innerHTML = `<p class="ed-empty">Noch keine Ladestation angelegt.</p>`;
      return;
    }

    list.innerHTML = model.operators
      .map((op, index) => {
        const open = op._open === true;
        const cards = [op.preferred.card, op.fallback.card]
          .map((key) => {
            const card = model.cards.find((entry) => entry.key === key);
            return card ? card.name || card.key : "—";
          })
          .join(" / ");

        return `
      <div class="ed-item${open ? " ed-item--open" : ""}">
        ${itemHead("op", index, op.name || `Ladestation ${index + 1}`, cards, open)}
        <div class="ed-item-body${open ? "" : " hidden"}">

        <div class="ed-grid">
          <label class="ed-field">
            <span>Name</span>
            <input type="text" data-bind="operators.${index}.name" value="${esc(op.name)}">
          </label>
          <label class="ed-field">
            <span>ID (intern, eindeutig)</span>
            <input type="text" data-bind="operators.${index}.id" value="${esc(op.id)}">
          </label>
        </div>

        <div class="ed-grid">
          <label class="ed-field">
            <span>Logo-Pfad</span>
            <input type="text" data-bind="operators.${index}.logo" value="${esc(op.logo)}"
                   placeholder="./custom_images/betreiber.svg">
          </label>
          <label class="ed-field">
            <span>Betreiber-Info (erscheint als Hinweis)</span>
            <textarea rows="3" data-bind="operators.${index}.operator_info"
                      placeholder="Zeilenumbrüche sind möglich">${esc(op.operator_info)}</textarea>
          </label>
        </div>
        ${logoRow("operators", index, op.logo)}

        <div class="ed-row ed-row--wrap ed-swap">
          <button type="button" class="ed-button ed-button--small ed-button--ghost"
                  data-action="op-swap" data-index="${index}">
            ⇄ Empfohlene und alternative Karte tauschen
          </button>
        </div>

        <fieldset class="ed-slot">
          <legend>Empfohlene Karte</legend>
          <div class="ed-grid ed-grid--3">
            <label class="ed-field">
              <span>Karte</span>
              <select data-bind="operators.${index}.preferred.card">
                ${cardOptions(op.preferred.card)}
              </select>
            </label>
            <label class="ed-field">
              <span>Preis</span>
              <textarea rows="2" data-bind="operators.${index}.preferred.price"
                        placeholder="0,45 €/kWh">${esc(op.preferred.price)}</textarea>
            </label>
            <label class="ed-field">
              <span>Hinweis</span>
              <textarea rows="2" data-bind="operators.${index}.preferred.info">${esc(
                op.preferred.info
              )}</textarea>
            </label>
          </div>
        </fieldset>

        <fieldset class="ed-slot">
          <legend>Alternative</legend>
          <div class="ed-grid ed-grid--3">
            <label class="ed-field">
              <span>Karte</span>
              <select data-bind="operators.${index}.fallback.card">
                ${cardOptions(op.fallback.card)}
              </select>
            </label>
            <label class="ed-field">
              <span>Preis</span>
              <textarea rows="2" data-bind="operators.${index}.fallback.price">${esc(
                op.fallback.price
              )}</textarea>
            </label>
            <label class="ed-field">
              <span>Hinweis</span>
              <textarea rows="2" data-bind="operators.${index}.fallback.info">${esc(
                op.fallback.info
              )}</textarea>
            </label>
          </div>
        </fieldset>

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
    releasePreviewUrls();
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
    const issues = L.validate(model);
    const errors = issues.filter((issue) => issue.level === "error").length;
    const warnings = issues.length - errors;

    if (!loadError && !issues.length) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }

    const rows = [];
    if (loadError) {
      rows.push(`<div class="ed-issue ed-issue--error">${esc(loadError)}</div>`);
    }
    for (const issue of issues) {
      rows.push(
        `<div class="ed-issue ed-issue--${issue.level}">` +
          `<strong>${esc(issue.where)}:</strong> ${esc(issue.message)}</div>`
      );
    }

    box.classList.remove("hidden");
    box.innerHTML =
      `<div class="ed-issue-head">${errors} Fehler, ${warnings} Hinweise</div>` +
      rows.join("");
  }

  function renderYaml() {
    $("yamlOutput").textContent = L.toYaml(model);
  }

  function updateButtons() {
    const issues = L.validate(model);
    const errors = issues.some((issue) => issue.level === "error");
    const withLogos = logoFiles.size > 0;

    $("downloadYaml").disabled = errors;
    $("downloadZip").disabled = errors || !withLogos;
    $("downloadZip").textContent = withLogos
      ? `ZIP herunterladen (${logoFiles.size} Logo${logoFiles.size === 1 ? "" : "s"})`
      : "ZIP herunterladen";

    $("saveHint").innerHTML = withLogos
      ? `Das ZIP enthält <code>custom_data.yaml</code> und ${logoFiles.size} Logo-Datei(en) ` +
        `unter <code>custom_images/</code>.`
      : `Ohne hochgeladene Logos entsteht nur die YAML-Datei. Mit Logos entsteht ein ZIP, ` +
        `das <code>custom_data.yaml</code> und <code>custom_images/</code> zusammen enthält.`;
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
      logoFiles.clear();
      logoStatus.clear();
      previewIndex = 0;
      $("fileInfo").textContent = name ? `geöffnet: ${name}` : "";
      renderAll();
    } catch (err) {
      loadError = `Datei nicht lesbar: ${err.message}`;
      renderIssues();
    }
  }

  function loadFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadText(String(reader.result || ""), file.name);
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

    if (path.endsWith(".card")) {
      renderPreviewSelect();
      renderPreview();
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

      const reader = new FileReader();
      reader.onload = () => {
        const name = sanitizeFileName(file.name);
        const path = `${L.CARD_LOGO_DIR}${name}`;
        logoFiles.set(path, { name, bytes: new Uint8Array(reader.result) });
        logoStatus.delete(path);
        entry.logo = path;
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

    if (action === "add-card") {
      model.cards.push({
        key: L.slugify(`karte${model.cards.length + 1}`, "karte"),
        name: "",
        logo: "",
        extra: {},
        _open: true
      });
    } else if (action === "toggle-card") {
      const card = model.cards[index];
      card._open = card._open === false;
      renderCards();
      renderPreview();
      return;
    } else if (action === "card-up") move(model.cards, index, index - 1);
    else if (action === "card-down") move(model.cards, index, index + 1);
    else if (action === "card-remove") model.cards.splice(index, 1);
    else if (action === "add-operator") {
      model.operators.push({
        id: `station${model.operators.length + 1}`,
        name: "",
        logo: "",
        operator_info: "",
        preferred: { card: "", price: "", info: "" },
        fallback: { card: "", price: "", info: "" },
        extra: {},
        _open: true
      });
    } else if (action === "toggle-op") {
      const op = model.operators[index];
      op._open = op._open !== true;
      renderOperators();
      renderPreviewSelect();
      renderPreview();
      return;
    } else if (action === "op-swap") {
      const op = model.operators[index];
      const preferred = op.preferred;
      op.preferred = op.fallback;
      op.fallback = preferred;
      renderOperators();
      renderPreview();
      renderYaml();
      renderIssues();
      updateButtons();
      return;
    } else if (action === "op-up") move(model.operators, index, index - 1);
    else if (action === "op-down") move(model.operators, index, index + 1);
    else if (action === "op-remove") model.operators.splice(index, 1);
    else return;

    renderAll();
  });

  /* ------------------------------------------------------------- Dateien */

  $("fileInput").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    loadFile(file);
    event.target.value = "";
  });

  $("exampleButton").addEventListener("click", async () => {
    loadError = "";
    try {
      const res = await fetch("./custom_data.yaml", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      loadText(await res.text(), "custom_data.yaml (vom Server)");
    } catch (err) {
      loadError =
        "Die Datei konnte nicht vom Server geladen werden. Wenn die Seite lokal per " +
        "file:// geöffnet ist, bitte die Datei über „Datei öffnen“ auswählen.";
      renderIssues();
    }
  });

  $("newButton").addEventListener("click", () => {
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
    logoFiles.clear();
    logoStatus.clear();
    previewIndex = 0;
    loadError = "";
    $("fileInfo").textContent = "neue Konfiguration";
    renderAll();
  });

  $("logoCheckButton").addEventListener("click", async () => {
    logoStatus.clear();
    const paths = new Set();
    for (const card of model.cards) if (card.logo) paths.add(card.logo);
    for (const op of model.operators) if (op.logo) paths.add(op.logo);

    await Promise.all(
      [...paths].map(async (path) => {
        if (logoFiles.has(path)) return;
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
  });

  $("toggleYaml").addEventListener("click", () => {
    const output = $("yamlOutput");
    output.classList.toggle("hidden");
    $("toggleYaml").textContent = output.classList.contains("hidden")
      ? "YAML anzeigen"
      : "YAML ausblenden";
  });

  $("downloadYaml").addEventListener("click", () => {
    const blob = new Blob([L.toYaml(model)], { type: "text/yaml;charset=utf-8" });
    download(blob, "custom_data.yaml");
  });

  $("downloadZip").addEventListener("click", () => {
    const files = [{ name: "custom_data.yaml", data: L.toYaml(model) }];
    for (const [path, file] of logoFiles) {
      files.push({ name: zipPathFor(path), data: file.bytes });
    }
    const zip = L.createZip(files);
    download(new Blob([zip], { type: "application/zip" }), "ladegams-konfiguration.zip");
  });

  /* --------------------------------------------------------- Ziehen & Ablegen */

  ["dragenter", "dragover"].forEach((type) =>
    document.addEventListener(type, (event) => {
      event.preventDefault();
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
    if (file) loadFile(file);
  });

  /* ----------------------------------------------------------------- Start */

  renderAll();

  // Auf einer ausgelieferten Instanz direkt das Beispiel anbieten.
  if (location.protocol === "http:" || location.protocol === "https:") {
    $("exampleButton").click();
  }
})();
