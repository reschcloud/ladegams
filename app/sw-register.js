/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Registriert den Service Worker (sw.js) und macht die App damit offline-fähig.
 * Wird von index.html und info.html eingebunden.
 */

(function () {
  if (!("serviceWorker" in navigator)) return;

  window.addEventListener("load", function () {
    // Relativer Pfad: wird gegen die Adresse der Seite aufgelöst.
    // Der Gültigkeitsbereich (Scope) ergibt sich aus dem Ablageort von sw.js.
    navigator.serviceWorker
      .register("sw.js", { updateViaCache: "none" })
      .catch(function (err) {
        console.warn("[pwa] Service Worker nicht registriert:", err);
      });
  });
})();
