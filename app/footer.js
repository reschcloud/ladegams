/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

// Gemeinsamer Footer von Info-Seite und Konfiguration: Datenschutz und
// Impressum aus der Konfiguration, installierte Version, Update-Hinweis.

// safeLink und loadConfig stehen in config.js.

// Datenschutz und Impressum nur zeigen, wenn befüllt; den Footer immer
// (LADEGAMS.app und die Version stehen immer darin).
function fillFooterLinks(meta) {
  const footer = document.getElementById("infoFooter");
  const privacy = document.getElementById("privacyLink");
  const imprint = document.getElementById("imprintLink");
  const sep = document.getElementById("linksSep1");
  if (!footer) return;

  const ds = safeLink(meta && meta.info_page_datenschutz_url);
  const im = safeLink(meta && meta.info_page_impressum_url);

  if (privacy) {
    if (ds) privacy.href = ds;
    privacy.classList.toggle("hidden", !ds);
  }
  if (imprint) {
    if (im) imprint.href = im;
    imprint.classList.toggle("hidden", !im);
  }
  if (sep) sep.classList.toggle("hidden", !(ds && im));

  footer.classList.remove("hidden");
  markNewTabLinks();
}

function markNewTabLinks() {
  const footer = document.getElementById("infoFooter");
  if (!footer) return;
  for (const link of footer.querySelectorAll('a[target="_blank"]')) {
    if (link.querySelector(".sr-only")) continue;
    const suffix = document.createElement("span");
    suffix.className = "sr-only";
    suffix.textContent = " (öffnet in neuem Tab)";
    link.appendChild(suffix);
  }
}

function announceFooter(text) {
  let status = document.getElementById("footerStatus");
  if (!status) {
    status = document.createElement("p");
    status.id = "footerStatus";
    status.className = "sr-only";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    document.body.appendChild(status);
  }
  status.textContent = "";
  setTimeout(() => {
    status.textContent = text;
  }, 50);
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
    const suffix = document.createElement("span");
    suffix.className = "sr-only";
    suffix.textContent = " (öffnet in neuem Tab)";
    link.replaceChildren(document.createTextNode(`Version ${update.version} ist verfügbar`), suffix);
    link.href = safeLink(update.url) || "#";
    if (versionLabel) versionLabel.textContent = update.version;
    hint.classList.remove("hidden");
    dot.classList.remove("hidden");
    announceFooter(`Version ${update.version} ist verfügbar`);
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
    if (toggle) toggle.focus();
  });

  UpdateCheck.check(APP_VERSION)
    .then((update) => {
      if (update) showHint(update);
    })
    .catch(() => {});
}

showVersion();
setUpUpdateCheck();

// Seiten ohne eigenes Laden der Konfiguration (die Konfiguration selbst) holen
// die Links hier; die Info-Seite ruft fillFooterLinks nach ihrem Laden auf.
if (document.getElementById("infoFooter")?.dataset.loadLinks === "true") {
  loadConfig()
    .then((data) => {
      fillFooterLinks(data.meta || {});
      markNewTabLinks();
    })
    .catch(() => {
      fillFooterLinks({});
      markNewTabLinks();
    });
}
