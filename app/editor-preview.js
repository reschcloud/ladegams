/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Vorschau des Konfigurations-Editors: So sieht die Ladestation in der App aus.
 */

(function () {
  "use strict";

  const E = window.EditorApp;
  if (!E) return; // im fremden Rahmen (editor-core.js)
  const { S, $, esc } = E;

  function renderPreviewSelect() {
    const select = $("previewSelect");
    if (S.previewIndex >= S.model.operators.length) S.previewIndex = 0;

    select.innerHTML = S.model.operators.length
      ? S.model.operators
          .map(
            (op, index) =>
              `<option value="${index}"${index === S.previewIndex ? " selected" : ""}>${esc(
                op.name || `Ladestation ${index + 1}`
              )}</option>`
          )
          .join("")
      : `<option value="">— keine Ladestation —</option>`;
    select.disabled = !S.model.operators.length;
  }

  function previewCard(slot) {
    const card = S.model.cards.find((entry) => entry.key === slot.card);
    if (!card) {
      return `<div class="ed-empty ed-empty--preview">Keine Karte gewählt – bitte in der Ladestation zuordnen.</div>`;
    }

    const logo = card.logo
      ? `<img class="logo" src="${esc(E.logoSrc(card.logo))}" alt="${esc(card.name || "Logo")}">`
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
    const op = S.model.operators[S.previewIndex];

    if (!op) {
      box.innerHTML = `<p class="ed-empty">Sobald eine Ladestation existiert, erscheint hier die Vorschau.</p>`;
      return;
    }

    const logo = op.logo
      ? `<img class="operator-logo" src="${esc(E.logoSrc(op.logo))}" alt="">`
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

  Object.assign(E, { renderPreviewSelect, renderPreview });
})();
