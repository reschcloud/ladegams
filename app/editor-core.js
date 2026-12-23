/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Gemeinsame Grundlage des Konfigurations-Editors: Zustand, Symbole und Helfer.
 *
 * Der Editor besteht aus mehreren klassischen Skripten (ADR 0014), die sich das
 * Objekt window.EditorApp teilen; editor.html lädt sie in dieser Reihenfolge:
 *   editor-core.js     Zustand und Helfer
 *   editor-preview.js  Vorschau
 *   editor-logos.js    Logos anhängen, wählen, prüfen
 *   editor-server.js   Betriebsart, Anmelden, Speichern, Sicherungen
 *   editor.js          Formulare, Prüfung, Laden, Dateien, Start
 *
 * Was hier steht, holen sich die anderen Dateien am Anfang per Destrukturierung.
 * Alles Übrige rufen sie über E auf (E.renderAll()), also erst, wenn alle Dateien geladen sind.
 */

(function () {
  "use strict";

  // Nie in einem fremden Rahmen arbeiten (Clickjacking): Die Seite bleibt leer.
  // Ohne window.EditorApp beenden sich auch die übrigen Dateien sofort.
  if (window.top !== window.self) {
    document.documentElement.hidden = true;
    return;
  }

  const L = window.EditorLib;
  const $ = (id) => document.getElementById(id);

  // Veränderlicher Zustand, den mehrere Dateien brauchen – immer über S lesen
  // und schreiben, nie in eine eigene Variable herausziehen.
  const S = {
    model: L.emptyModel(),
    loadError: "",
    loadFailed: false, // das Laden vom Server ist gescheitert: "Erneut laden" anbieten
    initialLoading: document.body.classList.contains("ed-loading"),
    dirty: false, // ungespeicherte Änderungen
    changes: 0, // zählt jede Änderung; so fällt auf, was während des Speicherns dazukam
    saving: false, // Speichern auf dem Server läuft
    previewIndex: 0,
    manualMessageKind: "",
    serverSaveNotice: false,
    serverVersion: null, // Version der zuletzt vom Server geladenen YAML
    serverLogos: [], // Pfade der Logos in custom_images/ laut Server
    // Höchstgröße je Logo; der Server meldet sein tatsächliches Limit
    // (post_max_size kann kleiner sein).
    logoMaxBytes: 2 * 1024 * 1024,
    /*
     * Betriebsart der Installation (ADR 0009). "manual": die YAML wird als Datei
     * gepflegt – öffnen, bearbeiten, herunterladen. "web": der Editor speichert auf
     * dem Server. Web-verwaltet ist eine Installation genau dann, wenn dort eine
     * Zugangsdatei custom_editor.php liegt; umschalten geht also nur per FTP.
     * "unknown": Der Server hat die Frage danach nicht beantwortet (Störung). Dann
     * weder Downloads noch Speichern anbieten, sondern den Fehler zeigen (ADR 0012).
     */
    mode: "manual"
  };

  const logoFiles = new Map(); // Zielpfad → { name, bytes }
  const logoStatus = new Map(); // Zielpfad → "ok" | "missing"
  const logoErrors = new Map(); // "kind:index" → Meldung am Logo-Eintrag

  // Was der Endpunkt über sich und die Anmeldung meldet (editor-server.js).
  const server = {
    available: false,
    configured: false,
    https: false,
    authenticated: false,
    writable: true,
    token: ""
  };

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

  function entryDisplayName(kind, index) {
    const entry = kind === "cards" ? S.model.cards[index] : S.model.operators[index];
    if (!entry) return "";
    return entry.name || (kind === "cards" ? `Karte ${index + 1}` : `Ladestation ${index + 1}`);
  }

  // Anzeigename einer Karte; ohne Namen "Karte <n>" statt des internen Schlüssels.
  function cardLabel(card) {
    return card.name || `Karte ${S.model.cards.indexOf(card) + 1}`;
  }

  function plural(count, singular, pluralForm) {
    return count === 1 ? singular : pluralForm;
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

  // Web-verwaltet zeigt keine IDs und Dateipfade (plainView): Der Editor vergibt
  // IDs selbst, repariert ungültige und prüft die Logos von sich aus.
  function plainView() {
    return S.mode !== "manual";
  }

  window.EditorApp = {
    S, L, $, logoFiles, logoStatus, logoErrors, server, icon, esc, download, setBusy,
    entryDisplayName, cardLabel, plural, announce, focusTokenFor, focusAfterRender,
    captureAndRender, plainView
  };
})();
