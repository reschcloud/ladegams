/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Service Worker für LADEGAMS – macht die App offline-fähig.
 *
 * Strategie:
 *  - Beim Installieren werden App-Shell, Schriften, Icons und die
 *    Konfiguration (custom_data.yaml) vorgeladen.
 *  - Seitenaufrufe (index.html / info.html) und die YAML werden zuerst aus
 *    dem Netz geholt, damit Änderungen sofort ankommen. Ohne Verbindung
 *    wird die zuletzt gecachte Fassung ausgeliefert.
 *  - Alle übrigen Dateien (CSS, JS, Logos, Bilder, Schriften) kommen aus dem
 *    Cache und werden im Hintergrund aktualisiert.
 *
 * Fehlt custom_data.yaml (frische Installation), zeigt die App das Beispiel
 * custom_data.example.yaml. Logos aus custom_images/ und example_images/
 * werden zusätzlich nach dem Laden der YAML über eine Nachricht der Seite
 * (app.js) in den Cache gelegt, damit sie auch offline zur Verfügung stehen.
 *
 * GRUNDREGEL: Der Service Worker darf die App niemals kaputt machen. Schlägt
 * irgendetwas intern fehl (kein Cache-Speicher, privater Modus, Fehler im
 * Handler), wird die Anfrage einfach normal ans Netz weitergereicht.
 *
 * WICHTIG: Wenn sich die Dateien der App inhaltlich ändern, CACHE_VERSION
 * erhöhen (z. B. "v1" -> "v2"). Damit wird der alte Cache verworfen.
 */

const CACHE_VERSION = "3.7.0";
const PRECACHE = `ladegams-precache-${CACHE_VERSION}`;
const RUNTIME = `ladegams-runtime-${CACHE_VERSION}`;

// Pfade werden relativ zum Ablageort dieses Service Workers aufgelöst,
// damit auch Installationen in Unterverzeichnissen funktionieren.
const SCOPE = self.registration.scope;
const abs = (path) => new URL(path, SCOPE).href;

const PRECACHE_URLS = [
  "./",
  "index.html",
  "info.html",
  "style.css",
  "app.js",
  "info.js",
  "footer.js",
  "version.js",
  "update-check.js",
  "sw-register.js",
  "manifest.webmanifest",
  "js-yaml/js-yaml.min.js",
  "custom_data.yaml",
  "custom_data.example.yaml",
  "images/logo.svg",
  "images/favicon.svg",
  "images/favicon-16.png",
  "images/favicon-32.png",
  "images/apple-touch-icon.png",
  "images/pwa-192.png",
  "images/pwa-512.png",
  "images/og-image.png",
  "fonts/suse/SUSE[wght].ttf",
  "fonts/suse/SUSE-Italic[wght].ttf"
];

/* ---------------------------------------------------------------- Helpers */

// Cache-Speicher ist z. B. im privaten Modus von Safari/Firefox gesperrt.
// Dann arbeitet der Service Worker einfach ohne Cache weiter.
const CACHES_AVAILABLE = typeof caches !== "undefined";

async function openCache(name) {
  if (!CACHES_AVAILABLE) return null;
  try {
    return await caches.open(name);
  } catch (err) {
    console.warn("[sw] Cache nicht verfügbar:", name, err);
    return null;
  }
}

async function readCache(name, target) {
  const cache = await openCache(name);
  if (!cache) return null;
  try {
    return (await cache.match(target)) || null;
  } catch (err) {
    return null;
  }
}

// Laufzeit-Cache (aktuelle Fassung) zuerst, danach der Vorab-Cache.
// caches.match() würde die Caches in Erstellungsreihenfolge durchsuchen und
// damit die veraltete Kopie liefern.
async function matchAny(target) {
  return (await readCache(RUNTIME, target)) || (await readCache(PRECACHE, target));
}

function isCacheable(res) {
  return !!res && res.ok && res.type !== "opaque" && res.status !== 206;
}

// Serverfehler (5xx) werden wie "keine Verbindung" behandelt: dann lieber
// die gespeicherte Fassung ausliefern. Andere Fehler (z. B. 404) bleiben.
function isServerError(res) {
  return !!res && !res.ok && res.status >= 500;
}

async function putIn(cacheName, url, res) {
  if (!isCacheable(res)) return;
  const cache = await openCache(cacheName);
  if (!cache) return;
  try {
    await cache.put(url, res);
  } catch (err) {
    // Speicher voll oder Eintrag nicht cachebar – für die App unerheblich.
  }
}

// Hintergrundarbeit anmelden, ohne dass ein Fehler den Request abbricht.
function background(event, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  try {
    event.waitUntil(safe);
  } catch (err) {
    // Event war bereits beendet – die Arbeit ist dann nur "best effort".
  }
}

/* ---------------------------------------------------------------- Install */

self.addEventListener("install", (event) => {
  background(
    event,
    (async () => {
      const cache = await openCache(PRECACHE);

      if (cache) {
        // Einzeln laden, damit eine fehlende Datei die Installation nicht verhindert.
        await Promise.all(
          PRECACHE_URLS.map(async (path) => {
            const target = abs(path);
            try {
              const res = await fetch(target, { cache: "reload" });
              if (isCacheable(res)) await cache.put(target, res);
              else console.warn("[sw] Nicht cachebar:", target, res && res.status);
            } catch (err) {
              console.warn("[sw] Konnte nicht vorgeladen werden:", target, err);
            }
          })
        );
      }

      await self.skipWaiting();
    })()
  );
});

/* --------------------------------------------------------------- Activate */

self.addEventListener("activate", (event) => {
  background(
    event,
    (async () => {
      // Alte Cache-Versionen dieses Projekts entfernen.
      if (CACHES_AVAILABLE) {
        try {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter(
                (key) =>
                  key.startsWith("ladegams-") && key !== PRECACHE && key !== RUNTIME
              )
              .map((key) => caches.delete(key))
          );
        } catch (err) {
          /* Aufräumen ist optional */
        }
      }

      await self.clients.claim();
    })()
  );
});

/* ---------------------------------------------------------------- Fetch */

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Nur lesende Anfragen und nur eigene Dateien behandeln.
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Der Editor (editor.html, editor.js, editor-lib.js, editor-api.php) ist ein
  // Wartungswerkzeug: nie zwischenspeichern, immer frisch vom Server.
  if (url.pathname.endsWith(".php") || /\/editor(-lib)?\.(html|js)$/.test(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event, request, url));
    return;
  }

  if (url.pathname.endsWith(".yaml")) {
    event.respondWith(networkFirst(event, request, url));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, request, url));
});

// Seiten: Netz zuerst, sonst Cache, sonst Startseite.
async function handleNavigation(event, request, url) {
  let res = null;

  try {
    res = await fetch(request);
    if (isCacheable(res)) {
      background(event, putIn(RUNTIME, url.href, res.clone()));
      return res;
    }
    if (!isServerError(res)) return res;
  } catch (err) {
    /* keine Verbindung -> unten aus dem Cache bedienen */
  }

  const cached = (await matchAny(request)) || (await matchAny(url.href));
  if (cached) return cached;

  const start = await matchAny(abs("index.html"));
  if (start) return start;

  if (res) return res;

  return new Response("Offline", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

// Konfiguration: Netz zuerst, damit Änderungen sofort sichtbar sind.
async function networkFirst(event, request, url) {
  try {
    const res = await fetch(request);
    if (isCacheable(res)) {
      background(event, putIn(RUNTIME, url.href, res.clone()));
      return res;
    }
    if (!isServerError(res)) return res;

    return (await matchAny(url.href)) || res;
  } catch (err) {
    const cached = await matchAny(url.href);
    if (cached) return cached;
    throw err;
  }
}

// Statische Dateien: sofort aus dem Cache, parallel im Hintergrund erneuern.
async function staleWhileRevalidate(event, request, url) {
  try {
    const cached = await matchAny(url.href);

    if (cached) {
      background(
        event,
        fetch(request).then((res) => putIn(RUNTIME, url.href, res))
      );
      return cached;
    }

    const res = await fetch(request);
    if (isCacheable(res)) {
      background(event, putIn(RUNTIME, url.href, res.clone()));
    }
    return res;
  } catch (err) {
    // Letzter Ausweg für Bilder: neutraler Platzhalter statt kaputtem Bild.
    if (request.destination === "image") {
      return new Response("", { status: 504, statusText: "Offline" });
    }
    throw err;
  }
}

/* --------------------------------------------------------------- Message */

// Die Seite meldet nach dem Laden der YAML alle verwendeten Logo-Pfade,
// damit diese für den Offline-Betrieb vorgeladen werden.
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "cache-urls" || !Array.isArray(data.urls)) return;

  const targets = [];
  for (const value of data.urls) {
    if (typeof value !== "string" || !value.trim()) continue;
    try {
      const target = new URL(value, SCOPE);
      if (target.origin === self.location.origin) targets.push(target.href);
    } catch (err) {
      /* ungültige URL ignorieren */
    }
  }
  if (!targets.length) return;

  background(
    event,
    (async () => {
      const cache = await openCache(RUNTIME);
      if (!cache) return;

      await Promise.all(
        targets.map(async (target) => {
          try {
            if (await cache.match(target)) return; // bereits vorhanden
            const res = await fetch(target, { cache: "reload" });
            if (isCacheable(res)) await cache.put(target, res);
          } catch (err) {
            /* offline: beim nächsten Mal erneut versuchen */
          }
        })
      );
    })()
  );
});
