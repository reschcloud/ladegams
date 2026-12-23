/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Oberfläche des Konfigurations-Editors: Formulare, Prüfung, Laden, Dateien und
 * Start. Die Logik (YAML, ZIP, Prüfungen) steckt in editor-lib.js, die übrigen Teile
 * der Oberfläche in editor-core.js, -preview.js, -logos.js und -server.js.
 *
 * Ohne PHP wird nichts hochgeladen: Dateien werden im Browser gelesen, das
 * Ergebnis wird als Download angeboten. Mit PHP speichert editor-api.php.
 */

(function () {
  "use strict";

  const E = window.EditorApp;
  if (!E) return; // im fremden Rahmen (editor-core.js)
  const {
    S, L, $, logoFiles, logoStatus, logoErrors, server, icon, esc, download, setBusy,
    entryDisplayName, cardLabel, plural, announce, focusAfterRender, captureAndRender,
    plainView
  } = E;

  const usedCardKeys = new Set(); // einmal vergebene Kartenschlüssel dieser Sitzung

  function setPath(path, value) {
    const parts = path.split(".");
    let target = S.model;
    for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]];
    target[parts[parts.length - 1]] = value;
  }

  function move(list, from, to) {
    if (to < 0 || to >= list.length) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
  }

  function markDirty() {
    S.dirty = true;
    S.changes += 1;
    if (S.serverSaveNotice) E.serverMessage("", "");
    if (S.manualMessageKind === "ok" || S.manualMessageKind === "info") E.manualMessage("", "");
    showDirty();
  }

  function confirmDiscard() {
    if (!S.dirty) return true;
    const action =
      S.mode === "web"
        ? "zuerst „Speichern“ oder „Als YAML exportieren (Sicherungskopie)“"
        : S.mode === "manual"
          ? "zuerst „ZIP mit Logos …“ oder „Nur YAML“ herunterladen"
          : "zuerst „Als YAML exportieren (Sicherungskopie)“";
    return window.confirm(`Es gibt ungespeicherte Änderungen. Verwerfen? (Abbrechen: ${action}.)`);
  }

  window.addEventListener("beforeunload", (event) => {
    if (!S.dirty) return;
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
      input.value = S.model.meta[path] || "";
    });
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
            ${E.thumb(logo)}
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
    if (!S.model.cards.length) {
      list.innerHTML = `
        <div class="ed-empty">
          <p>Noch keine Karte.</p>
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-card">${icon("plus")}Karte hinzufügen</button>
        </div>`;
      return;
    }

    list.innerHTML = S.model.cards
      .map((card, index) => {
        const title = card.name || `Karte ${index + 1}`;
        const open = card._open === true;
        return `
      <section class="ed-item ed-item--card${open ? " ed-item--open" : ""}"
               aria-labelledby="cardTitle${index}">
        ${itemHead("card", index, S.model.cards.length, title, "", card.logo, open)}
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
          ${E.logoRow("cards", index, card.logo)}
        </div>
      </section>
    `;
      })
      .join("");
  }

  function cardOptions(selected) {
    const options = [`<option value="">— keine —</option>`];
    for (const card of S.model.cards) {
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
        const card = S.model.cards.find((entry) => entry.key === key);
        return card ? cardLabel(card) : "—";
      })
      .join(" / ");
  }

  function renderOperators() {
    const list = $("operatorsList");
    if (!S.model.operators.length) {
      list.innerHTML = `
        <div class="ed-empty">
          <p>Noch keine Ladestation.</p>
          <button type="button" class="ed-button ed-button--small ed-button--icon" data-action="add-operator">${icon("plus")}Ladestation hinzufügen</button>
        </div>`;
      return;
    }

    list.innerHTML = S.model.operators
      .map((op, index) => {
        const open = op._open === true;
        const title = op.name || `Ladestation ${index + 1}`;

        return `
      <section class="ed-item${open ? " ed-item--open" : ""}" aria-labelledby="opTitle${index}">
        ${itemHead("op", index, S.model.operators.length, title, operatorSubtitle(op), op.logo, open)}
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
            ${E.logoRow("operators", index, op.logo)}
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
    if (S.initialLoading) {
      summary.textContent = "Wird geprüft …";
      summary.className = "ed-status-pill";
      box.innerHTML = "";
      applyFieldErrors([]);
      return;
    }

    $("loadRetry").classList.toggle("hidden", !S.loadFailed);

    const issues = checkModel();
    const errors = issues.filter((issue) => issue.level === "error").length + (S.loadError ? 1 : 0);
    const warnings = issues.filter((issue) => issue.level === "warn").length;

    announceIssues(issues, S.loadError);
    applyFieldErrors(issues);

    summary.textContent = countText(errors, warnings);
    summary.className =
      "ed-status-pill " +
      (errors ? "ed-status-pill--error" : warnings ? "ed-status-pill--warn" : "ed-status-pill--ok");

    if (!S.loadError && !issues.length) {
      box.innerHTML = `<div class="ed-issue ed-issue--ok">Alles in Ordnung.</div>`;
      return;
    }

    // Schwere auch als Wort, nicht nur als Farbe.
    const word = (level) => (level === "error" ? "Fehler" : "Hinweis");
    const rows = [];
    if (S.loadError) {
      rows.push(
        `<li class="ed-issue ed-issue--error"><span class="ed-issue-kind">Fehler</span> ${esc(S.loadError)}</li>`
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
      const entry = kind === "card" ? S.model.cards[index] : S.model.operators[index];
      if (entry && !entry._open) {
        const list = kind === "card" ? S.model.cards : S.model.operators;
        for (const other of list) other._open = false;
        entry._open = true;
        if (kind === "op") {
          S.previewIndex = index;
          renderOperators();
          E.renderPreviewSelect();
          E.renderPreview();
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
    $("yamlOutput").textContent = L.toYaml(S.model);
  }

  function updateButtons() {
    const issues = checkModel();
    const errorCount = issues.filter((issue) => issue.level === "error").length;
    const errors = errorCount > 0;
    const logoCount = E.attachedLogos().length;
    const withLogos = logoCount > 0;
    const reason = errors
      ? `${errorCount} ${plural(errorCount, "Fehler", "Fehler")} – zuerst in der Prüfung beheben.`
      : "";

    $("serverSave").disabled = errors || S.saving;
    $("serverSave").textContent = S.saving ? "Speichert …" : "Speichern";
    $("serverSave").setAttribute("aria-busy", String(S.saving));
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
    const serverMode = S.mode === "web";
    $("downloadZip").classList.toggle("ed-button--primary", !serverMode && withLogos);
    $("downloadYaml").classList.toggle("ed-button--primary", !serverMode && !withLogos);

    $("saveHint").innerHTML = withLogos
      ? `ZIP mit <code>custom_data.yaml</code> und ${logoCount} Logo-${plural(logoCount, "Datei", "Dateien")} für ` +
        `<code>custom_images/</code> – im Webroot entpacken.`
      : `<code>custom_data.yaml</code> neben <code>index.html</code> legen. Ein ZIP gibt es, ` +
        `sobald Logos angehängt sind.`;

    const canPrimary = serverMode
      ? server.https && server.configured && server.authenticated
      : S.mode === "manual";
    const actionPrimary = $("actionPrimary");
    actionPrimary.classList.toggle("hidden", !canPrimary);
    if (serverMode) {
      actionPrimary.textContent = S.saving ? "Speichert …" : "Speichern";
      actionPrimary.disabled = errors || S.saving;
      actionPrimary.setAttribute("aria-busy", String(S.saving));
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
      note.classList.toggle("hidden", !S.dirty);
      if (note.id === "docState") note.textContent = S.dirty ? "Ungespeichert" : "";
    });
  }

  function renderAll() {
    captureAndRender(() => {
      renderMeta();
      renderCards();
      renderOperators();
      E.renderPreviewSelect();
      E.renderPreview();
      renderIssues();
      renderYaml();
      updateButtons();
      autoGrowAll();
    });
  }

  function refresh() {
    E.renderPreviewSelect();
    E.renderPreview();
    renderIssues();
    renderYaml();
    updateButtons();
  }

  /* ------------------------------------------------------------- Laden */

  function loadText(text, name) {
    S.loadError = "";
    S.loadFailed = false;
    try {
      const data = jsyaml.load(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Die Datei enthält keine LADEGAMS-Konfiguration.");
      }
      S.model = L.toModel(data);
      S.model.cards.forEach((card, index) => {
        usedCardKeys.add(card.key);
        card._open = index === 0;
      });
      E.releasePreviewUrls();
      logoFiles.clear();
      logoStatus.clear();
      logoErrors.clear();
      S.previewIndex = 0;
      S.dirty = false;
      showDirty();
      $("fileInfo").textContent = name || "";
      E.prepareWebView();
      renderAll();
      announce(`${name || "Konfiguration"} geladen`);
      return true;
    } catch (err) {
      S.loadError = `Datei nicht lesbar: ${err.message}`;
      renderIssues();
      return false;
    }
  }

  function loadFile(file) {
    if (!file || !confirmDiscard()) return;
    const reader = new FileReader();
    reader.onload = () => {
      // Nicht vom Server geladen: Speichern fragt vor dem Überschreiben nach.
      if (loadText(String(reader.result || ""), file.name)) S.serverVersion = null;
    };
    reader.onerror = () => {
      S.loadError = `Datei konnte nicht gelesen werden: ${file.name}`;
      renderIssues();
    };
    reader.readAsText(file);
  }

  /* ------------------------------------------------------------- Aktionen */

  function updateEntryMenuLabels(kind, index, title) {
    const list = kind === "card" ? "#cardsList" : "#operatorsList";
    const entry = kind === "card" ? S.model.cards[index] : S.model.operators[index];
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
      E.renderPreviewSelect();
      E.renderPreview();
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
      E.attachLogoFile(input);
      return;
    }

    if (input.id === "previewSelect") {
      S.previewIndex = Number(input.value);
      E.renderPreview();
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
    const listOf = kindOf === "card" ? S.model.cards : S.model.operators;
    const nameOf = (entry, i) =>
      (entry && entry.name) || (kindOf === "card" ? `Karte ${i + 1}` : `Ladestation ${i + 1}`);

    if (action === "logo-pick") {
      const input = button.parentElement.querySelector("input[type=file]");
      if (input) input.click();
      return;
    }

    if (action === "logo-choose") {
      E.openLogoDialog(button.getAttribute("data-kind"), index);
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
      const key = L.newCardKey(S.model, usedCardKeys);
      usedCardKeys.add(key);
      for (const card of S.model.cards) card._open = false;
      S.model.cards.push({
        key,
        name: "",
        logo: "",
        extra: {},
        _open: true
      });
      message = "Karte hinzugefügt";
      focus = [`[data-bind="cards.${S.model.cards.length - 1}.name"]`];
    } else if (action === "toggle-card") {
      const card = S.model.cards[index];
      const open = card._open !== true;
      for (const other of S.model.cards) other._open = false;
      card._open = open;
      renderCards();
      E.renderPreview();
      autoGrowAll();
      focusAfterRender([`[data-action="toggle-card"][data-index="${index}"]`]);
      if (open) {
        const item = document.querySelector(`[data-action="toggle-card"][data-index="${index}"]`);
        if (item) item.closest(".ed-item").scrollIntoView({ block: "nearest" });
      }
      return;
    } else if (action === "card-up") move(S.model.cards, index, index - 1);
    else if (action === "card-down") move(S.model.cards, index, index + 1);
    else if (action === "card-remove") {
      // Verweise der Stationen mit entfernen – eine später neu angelegte Karte
      // darf nicht stillschweigend an ihre Stelle treten.
      const card = S.model.cards[index];
      const users = S.model.operators.filter(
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
      S.model.cards.splice(index, 1);
    } else if (action === "logo-detach") {
      const kind = button.getAttribute("data-kind");
      const entry = kind === "cards" ? S.model.cards[index] : S.model.operators[index];
      if (!entry) return;
      const path = entry.logo;
      entry.logo = "";
      logoErrors.delete(`${kind}:${index}`);
      // Teilt ein anderer Eintrag den Anhang, bleibt er für diesen erhalten.
      if (!L.logoReferences(S.model).has(path)) logoFiles.delete(path);
      focus = [
        `[data-action="logo-choose"][data-kind="${kind}"][data-index="${index}"]`,
        `[data-action="logo-pick"][data-kind="${kind}"][data-index="${index}"]`
      ];
      message = "Logo entfernt";
    } else if (action === "logo-use") {
      const { choice, target } = E.takeLogoChoice(Number(button.getAttribute("data-choice")));
      if (!choice || !target) return;
      const entry = target.kind === "cards" ? S.model.cards[target.index] : S.model.operators[target.index];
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
      const entry = kind === "cards" ? S.model.cards[index] : S.model.operators[index];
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
      S.model.operators.push({
        id: L.newOperatorId(S.model),
        name: "",
        logo: "",
        operator_info: "",
        preferred: { card: "", price: "", info: "" },
        fallback: { card: "", price: "", info: "" },
        extra: {},
        _open: true
      });
      for (const other of S.model.operators.slice(0, -1)) other._open = false;
      S.previewIndex = S.model.operators.length - 1;
      message = "Ladestation hinzugefügt";
      focus = [`[data-bind="operators.${S.model.operators.length - 1}.name"]`];
    } else if (action === "toggle-op") {
      // Immer nur eine Station offen; die Vorschau zeigt die geöffnete.
      const op = S.model.operators[index];
      const open = op._open !== true;
      for (const other of S.model.operators) other._open = false;
      op._open = open;
      if (open) S.previewIndex = index;
      renderOperators();
      autoGrowAll();
      E.renderPreviewSelect();
      E.renderPreview();
      focusAfterRender([`[data-action="toggle-op"][data-index="${index}"]`]);
      if (open) {
        const item = document.querySelector(`[data-action="toggle-op"][data-index="${index}"]`);
        if (item) item.closest(".ed-item").scrollIntoView({ block: "nearest" });
      }
      return;
    } else if (action === "op-swap") {
      const op = S.model.operators[index];
      const preferred = op.preferred;
      op.preferred = op.fallback;
      op.fallback = preferred;
      markDirty();
      renderOperators();
      autoGrowAll();
      E.renderPreview();
      renderYaml();
      renderIssues();
      updateButtons();
      focusAfterRender([`[data-action="op-swap"][data-index="${index}"]`]);
      announce("Karten getauscht");
      return;
    } else if (action === "op-up") move(S.model.operators, index, index - 1);
    else if (action === "op-down") move(S.model.operators, index, index + 1);
    else if (action === "op-remove") {
      if (!window.confirm(`„${nameOf(S.model.operators[index], index)}“ löschen?`)) return;
      S.model.operators.splice(index, 1);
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
    S.loadError = "";
    S.loadFailed = false;
    try {
      // Über den Endpunkt kommt die Version mit, gegen die später gespeichert wird.
      if (S.mode === "web") {
        const body = await E.api("load");
        if (loadText(body.yaml, loadedLabel(body.example))) S.serverVersion = body.version;
        E.serverMessage("", "");
        return;
      }
      // Ohne Endpunkt: eigene Datei, sonst das Beispiel (config.js).
      const { text, example } = await fetchConfig();
      if (loadText(text, loadedLabel(example))) {
        S.serverVersion = null;
        E.manualMessage("", "");
      }
    } catch (err) {
      S.loadFailed = true;
      if (S.mode === "manual") {
        S.loadError =
          `Die Konfiguration konnte nicht vom Server geladen werden (${err.message}). Wenn die ` +
          "Seite lokal per file:// geöffnet ist, bitte die Datei über „Datei öffnen“ auswählen.";
      } else {
        S.loadError =
          "Die Konfiguration konnte nicht vom Server geladen werden. Bitte die Verbindung " +
          "prüfen und erneut laden.";
      }
      renderIssues();
      announce(S.loadError);
    } finally {
      if (button) setBusy(button, false);
      updateButtons();
    }
  }

  // "Erneut laden" in der Prüfung: erst die Betriebsart klären, falls sie offen ist.
  $("loadRetry").addEventListener("click", async () => {
    const button = $("loadRetry");
    if (S.saving || button.dataset.idleLabel || !confirmDiscard()) return;
    setBusy(button, true, "Lädt …");
    if (S.mode === "unknown") await E.checkServer();
    setBusy(button, false);
    await loadFromServer(button);
    renderIssues();
  });

  // Manuell in der Datei-Leiste, web-verwaltet in der Karte "Auf dem Server speichern"
  ["exampleButton", "serverReload"].forEach((id) => {
    const button = $(id);
    button.addEventListener("click", () => {
      if (!S.saving && confirmDiscard()) loadFromServer(button);
    });
  });

  $("newButton").addEventListener("click", () => {
    if (!confirmDiscard()) return;
    usedCardKeys.add("karte1");
    S.serverVersion = null;
    S.dirty = false;
    showDirty();
    S.model = L.emptyModel();
    S.model.cards.push({ key: "karte1", name: "", logo: "", extra: {}, _open: true });
    S.model.operators.push({
      id: "station1",
      name: "",
      logo: "",
      operator_info: "",
      preferred: { card: "karte1", price: "", info: "" },
      fallback: { card: "karte1", price: "", info: "" },
      extra: {},
      _open: true
    });
    E.releasePreviewUrls();
    logoFiles.clear();
    logoStatus.clear();
    logoErrors.clear();
    S.previewIndex = 0;
    S.loadError = "";
    S.loadFailed = false;
    E.manualMessage("", "");
    E.serverMessage("", "");
    $("fileInfo").textContent = "neue Konfiguration";
    renderAll();
    announce("Neue Konfiguration begonnen");
  });

  $("toggleYaml").addEventListener("click", () => {
    const output = $("yamlOutput");
    output.classList.toggle("hidden");
    $("toggleYaml").textContent = output.classList.contains("hidden")
      ? "YAML anzeigen"
      : "YAML ausblenden";
    $("toggleYaml").setAttribute("aria-expanded", String(!output.classList.contains("hidden")));
  });

  function exportYaml() {
    const yaml = L.toYaml(S.model);
    const problem = yamlProblem(yaml);
    if (problem) {
      S.loadError = problem;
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
    const logos = E.attachedLogos().length;
    $("exportMessage").textContent =
      "Sicherungskopie heruntergeladen. Auf dem Server ändert sich dadurch nichts." +
      (logos ? " Neue, noch nicht gespeicherte Logos sind nicht enthalten." : "");
  });

  $("downloadYaml").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const logos = E.attachedLogos().length;
    download(new Blob([yaml], { type: "text/yaml;charset=utf-8" }), "custom_data.yaml");
    if (logos) {
      S.dirty = true;
      showDirty();
      E.manualMessage(
        "info",
        `Nur YAML heruntergeladen: ${logos} angehängte ${plural(logos, "Logo-Datei ist", "Logo-Dateien sind")} ` +
          "nicht enthalten. Dafür das ZIP herunterladen."
      );
      announce(`YAML heruntergeladen. ${logos} angehängte Logos sind nicht enthalten.`);
    } else {
      S.dirty = false;
      showDirty();
      E.manualMessage("ok", "YAML heruntergeladen.");
      announce("YAML heruntergeladen");
    }
    updateButtons();
  });

  $("downloadZip").addEventListener("click", () => {
    const yaml = exportYaml();
    if (yaml === null) return;
    const files = [{ name: "custom_data.yaml", data: yaml }];
    for (const [path, file] of E.attachedLogos()) {
      files.push({ name: zipPathFor(path), data: file.bytes });
    }
    const zip = L.createZip(files);
    download(new Blob([zip], { type: "application/zip" }), "ladegams-konfiguration.zip");
    S.dirty = false;
    showDirty();
    E.manualMessage("ok", "ZIP mit Konfiguration und Logos heruntergeladen.");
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
      if (S.mode !== "manual" || !hasDraggedFiles(event)) return;
      event.preventDefault();
      document.body.classList.add("ed-dragging");
    })
  );

  document.addEventListener("dragleave", (event) => {
    if (event.relatedTarget) return;
    document.body.classList.remove("ed-dragging");
  });
  document.addEventListener("drop", (event) => {
    if (S.mode !== "manual" || !hasDraggedFiles(event)) return;
    event.preventDefault();
    document.body.classList.remove("ed-dragging");
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) loadFile(file);
  });
  window.addEventListener("blur", () => document.body.classList.remove("ed-dragging"));

  function checkModel() {
    return L.validate(S.model, { plain: plainView() });
  }

  $("actionPrimary").addEventListener("click", () => {
    if ($("actionPrimary").dataset.idleLabel) return;
    if (S.mode === "web") E.saveToServer(false);
    else if (E.attachedLogos().length) $("downloadZip").click();
    else $("downloadYaml").click();
  });

  $("actionIssues").addEventListener("click", () => {
    $("hIssues").setAttribute("tabindex", "-1");
    $("hIssues").focus();
    $("hIssues").scrollIntoView({ block: "start" });
  });

  // Vor dem Start: Ab dort rufen die anderen Dateien hierher zurück.
  Object.assign(E, {
    markDirty, confirmDiscard, yamlProblem, renderCards, renderOperators, renderIssues,
    autoGrowAll, updateButtons, showDirty, renderAll, loadText, loadFromServer,
    checkModel
  });

  /* ----------------------------------------------------------------- Start */

  const remote = location.protocol === "http:" || location.protocol === "https:";
  S.initialLoading = remote;
  if (!remote) document.body.classList.remove("ed-loading");

  E.placeServerPanel();
  E.applyMode();
  E.renderSetup();
  renderAll();

  // Auf einer ausgelieferten Instanz erst Status klären, dann die Konfiguration
  // laden – bis dahin zeigt die Seite einen Ladezustand statt eines leeren Modells.
  if (remote) {
    E.checkServer()
      .finally(async () => {
        await loadFromServer();
        S.initialLoading = false;
        document.body.classList.remove("ed-loading");
        renderAll();
      });
  }
})();
