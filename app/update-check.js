/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Update-Check für die LADEGAMS (reschcloud-Standard, Abschnitt 4).
 *
 * Höchstens eine Anfrage pro 24 Stunden, still wenn offline, ohne Daten über
 * die Installation. Entwicklungsstände (Version nicht X.Y.Z) prüfen nie.
 *
 *   const update = await UpdateCheck.check(APP_VERSION);  // null oder { version, url }
 *   UpdateCheck.dismiss(update.version);                  // Hinweis für diese Version ausblenden
 *   UpdateCheck.setEnabled(false);                        // Prüfung abschalten
 */

(function (global) {
  "use strict";

  const REPOSITORY = "reschcloud/ladegams";
  const KEY = "ladegams.update"; // { checkedAt, version, url }
  const DISMISSED = "ladegams.update.dismissed";
  const ENABLED = "ladegams.update.enabled";
  const INTERVAL_MS = 24 * 60 * 60 * 1000;
  const TIMEOUT_MS = 5000;

  const parse = (v) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim());
    return m ? m.slice(1).map(Number) : null;
  };

  const newer = (a, b) => {
    const x = parse(a);
    const y = parse(b);
    if (!x || !y) return false;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  };

  const load = (k) => {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch (err) {
      return null;
    }
  };

  const save = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch (err) {
      /* privater Modus: dann eben ohne Gedächtnis */
    }
  };

  async function fetchLatest() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(
        `https://api.github.com/repos/${REPOSITORY}/releases/latest`,
        {
          headers: { Accept: "application/vnd.github+json" },
          signal: ctrl.signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store"
        }
      );
      if (!res.ok) return null;

      const body = await res.json();
      const version = parse(body.tag_name);
      return version ? { version: version.join("."), url: String(body.html_url || "") } : null;
    } catch (err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function check(current, options) {
    const force = !!(options && options.force);

    if (!parse(current) || load(ENABLED) === false) return null;

    let cached = load(KEY);
    if (force || !cached || !(Date.now() - cached.checkedAt <= INTERVAL_MS)) {
      if (navigator.onLine !== false) {
        const latest = await fetchLatest();
        // Auch einen Fehlversuch (offline, Rate-Limit) merken: höchstens eine Anfrage
        // pro Tag. Die zuletzt bekannte Version bleibt dabei erhalten.
        cached = Object.assign({}, cached, latest, { checkedAt: Date.now() });
        save(KEY, cached);
      }
    }

    if (!cached || !newer(cached.version, current)) return null;
    if (!force && load(DISMISSED) === cached.version) return null;

    return { version: cached.version, url: cached.url };
  }

  global.UpdateCheck = {
    check,
    dismiss: (version) => save(DISMISSED, version),
    setEnabled: (on) => save(ENABLED, !!on),
    isEnabled: () => load(ENABLED) !== false,
    newer
  };
})(window);
