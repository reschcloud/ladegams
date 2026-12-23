/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Logos im Konfigurations-Editor: anhängen, SVG bereinigen, vorhandene wählen
 * (Dialog) und auf dem Server prüfen.
 */

(function () {
  "use strict";

  const E = window.EditorApp;
  if (!E) return; // im fremden Rahmen (editor-core.js)
  const {
    S, L, $, logoFiles, logoStatus, logoErrors, server, esc, setBusy, entryDisplayName,
    cardLabel, plural, announce, focusAfterRender, captureAndRender, plainView
  } = E;

  let previewUrls = [];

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
    const paths = L.logoReferences(S.model);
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
    S.model.operators.forEach((op, i) => add(op.logo, op.name || `Ladestation ${i + 1}`));
    S.model.cards.forEach((card) => add(card.logo, cardLabel(card)));
    if (plainView()) S.serverLogos.forEach((path) => add(path, ""));
    return [...byPath.values()].filter((choice) => L.isLocalPath(choice.path));
  }
  let serverLogosError = "";
  let logoTarget = null; // { kind, index } des Eintrags, für den gewählt wird
  let shownChoices = [];
  let logoDialogFilter = "all";

  async function loadServerLogos() {
    let next = [];
    let error = "";
    if (plainView() && server.authenticated) {
      try {
        next = ((await E.api("logos")).logos || []).map((name) => L.CARD_LOGO_DIR + name);
      } catch (err) {
        next = [];
        error = "Vorhandene Logos konnten nicht vom Server geladen werden.";
      }
    }
    const changed = next.join("\n") !== S.serverLogos.join("\n");
    S.serverLogos = next;
    serverLogosError = error;
    // Nur neu aufbauen, wenn sich etwas ändert – sonst verlöre ein Feld den Fokus.
    if (changed) {
      captureAndRender(() => {
        E.renderCards();
        E.renderOperators();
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
      logoTarget.kind === "cards" ? S.model.cards[logoTarget.index] : S.model.operators[logoTarget.index];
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
    const entry = kind === "cards" ? S.model.cards[index] : S.model.operators[index];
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

  $("logoCheckButton").addEventListener("click", () => checkLogos($("logoCheckButton")));

  async function checkLogos(button) {
    if (button) setBusy(button, true, "Prüfe Logos …");
    logoStatus.clear();
    logoErrors.clear();
    const paths = new Set();
    for (const card of S.model.cards) if (card.logo) paths.add(card.logo);
    for (const op of S.model.operators) if (op.logo) paths.add(op.logo);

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
      E.renderCards();
      E.renderOperators();
      E.renderIssues();
    });
    E.autoGrowAll();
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

  // Ausgewählte Datei prüfen und an den Eintrag hängen (Auswahlfeld aus logoRow).
  function attachLogoFile(input) {
    const file = input.files && input.files[0];
    if (!file) return;

    const kind = input.getAttribute("data-logo");
    const index = Number(input.getAttribute("data-index"));
    const entry = kind === "cards" ? S.model.cards[index] : S.model.operators[index];
    if (!entry) return;

    input.value = "";
    const errorKey = `${kind}:${index}`;
    const setLogoError = (text) => {
      logoErrors.set(errorKey, text);
      captureAndRender(() => {
        E.renderCards();
        E.renderOperators();
      });
      announce(text);
    };
    if (file.size > S.logoMaxBytes) {
      setLogoError(`Logo „${file.name}“ ist größer als ${megabytes(S.logoMaxBytes)}. Bitte verkleinern.`);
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
      const path = L.uniqueLogoPath(S.model, logoFiles.keys(), name, entry);
      logoFiles.set(path, { name: file.name, bytes, removed, type: type === ".svg" ? "image/svg+xml" : "" });
      logoStatus.delete(path);
      entry.logo = path;
      E.markDirty();
      E.renderAll();
      focusAfterRender([
        `[data-action="logo-pick"][data-kind="${kind}"][data-index="${index}"]`,
        `[data-action="logo-choose"][data-kind="${kind}"][data-index="${index}"]`
      ]);
      announce(plainView() ? "Logo angehängt" : `Logo „${file.name}“ angehängt`);
    };
    reader.onerror = () => setLogoError(`Logo „${file.name}“ konnte nicht gelesen werden.`);
    reader.readAsArrayBuffer(file);
  }

  // Auswahl im Dialog übernehmen: schließt ihn und liefert Logo und Zieleintrag.
  function takeLogoChoice(index) {
    const choice = shownChoices[index];
    $("logoDialog").close();
    return { choice, target: logoTarget };
  }

  Object.assign(E, {
    releasePreviewUrls, logoSrc, attachedLogos, loadServerLogos, openLogoDialog,
    logoRow, thumb, checkLogos, attachLogoFile, takeLogoChoice
  });
})();
