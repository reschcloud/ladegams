/*
 * SPDX-FileCopyrightText: 2025 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Service Worker für LADEGAMS – macht die App offline-fähig (ADR 0011).
 *
 * Strategie:
 *  - Beim Installieren werden die Kerndateien der App vorgeladen. Fehlt eine
 *    davon, scheitert die Installation, und die bisherige Version bleibt samt
 *    Cache in Betrieb. Bilder, Schriften und Konfiguration sind "wenn möglich".
 *  - Skripte und Styles tragen die Version in der Adresse (app.js?v=X.Y.Z).
 *    Neues HTML holt sich damit nie altes JavaScript aus dem Cache.
 *  - Seiten und YAML kommen zuerst aus dem Netz, damit Änderungen sofort
 *    ankommen. Ohne Verbindung oder nach NETWORK_TIMEOUT_MS kommt die zuletzt
 *    gespeicherte Fassung; die Netzantwort wird im Hintergrund nachgetragen.
 *  - Alle übrigen Dateien kommen aus dem Cache und werden im Hintergrund
 *    aktualisiert.
 *  - Beim Wechsel auf eine neue Version ziehen YAML und Logos mit um.
 *
 * Logos meldet zusätzlich die Seite (app.js) nach dem Laden der YAML.
 *
 * GRUNDREGEL: Der Service Worker darf die App niemals kaputt machen. Schlägt
 * irgendetwas intern fehl (kein Cache-Speicher, privater Modus, Fehler im
 * Handler), wird die Anfrage einfach normal ans Netz weitergereicht.
 *
 * CACHE_VERSION setzt scripts/release.sh; sie entspricht der Version der App.
 */

const CACHE_VERSION = "3.8.1";
const PRECACHE = `ladegams-precache-${CACHE_VERSION}`;
const RUNTIME = `ladegams-runtime-${CACHE_VERSION}`;

// Pfade werden relativ zum Ablageort dieses Service Workers aufgelöst,
// damit auch Installationen in Unterverzeichnissen funktionieren.
const SCOPE = self.registration.scope;
const abs = (path) => new URL(path, SCOPE).href;

// Mit Version in der Adresse, genau so wie in den HTML-Seiten.
const versioned = (path) => `${path}?v=${CACHE_VERSION}`;

// Ohne diese Dateien läuft die App nicht: alle oder keine.
const CORE_URLS = [
  "./",
  "index.html",
  "info.html",
  versioned("style.css"),
  versioned("config.js"),
  versioned("app.js"),
  versioned("info.js"),
  versioned("footer.js"),
  versioned("version.js"),
  versioned("update-check.js"),
  versioned("sw-register.js"),
  versioned("js-yaml/js-yaml.min.js")
];

// Fehlt davon etwas, läuft die App trotzdem.
const EXTRA_URLS = [
  "custom_data.yaml",
  "custom_data.example.yaml",
  "manifest.webmanifest",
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

const PRECACHE_URLS = [...CORE_URLS, ...EXTRA_URLS];

// So lange darf das Netz brauchen, wenn es eine gespeicherte Fassung gibt.
const NETWORK_TIMEOUT_MS = 3000;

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

async function readCache(name, target, options) {
  const cache = await openCache(name);
  if (!cache) return null;
  try {
    return (await cache.match(target, options)) || null;
  } catch (err) {
    return null;
  }
}

// Laufzeit-Cache (aktuelle Fassung) zuerst, danach der Vorab-Cache.
// caches.match() würde die Caches in Erstellungsreihenfolge durchsuchen und
// damit die veraltete Kopie liefern.
async function matchAny(target, options) {
  return (
    (await readCache(RUNTIME, target, options)) || (await readCache(PRECACHE, target, options))
  );
}

function isCacheable(res) {
  return !!res && res.ok && res.type !== "opaque" && res.status !== 206;
}

// Serverfehler (5xx) werden wie "keine Verbindung" behandelt: dann lieber
// die gespeicherte Fassung ausliefern. Andere Fehler (z. B. 404) bleiben.
function isServerError(res) {
  return !!res && !res.ok && res.status >= 500;
}

function isHtml(res) {
  return /text\/html/i.test(res.headers.get("Content-Type") || "");
}

// Was unter der Adresse der YAML gespeichert wird: die Datei selbst oder der
// Vermerk "gibt es nicht" (404), damit offline das Beispiel erscheint wie zuletzt
// online. Antwortet der Server mit der Startseite der App, gibt es die Datei auch
// nicht (wie isStartPage in config.js); andere HTML-Seiten (Anmeldung, Wartung)
// werden nie gespeichert. null = nicht speichern.
async function yamlEntry(res) {
  const missing = () => new Response("", { status: 404, statusText: "Not Found" });
  if (res.status === 404) return missing();
  if (!isCacheable(res)) return null;
  if (!isHtml(res)) return res;
  return /<select\b[^>]*\bid="operatorSelect"/.test(await res.text()) ? missing() : null;
}

async function putYaml(cacheName, url, res) {
  const entry = await yamlEntry(res);
  if (!entry) return;
  const cache = await openCache(cacheName);
  if (!cache) return;
  try {
    await cache.put(url, entry);
  } catch (err) {
    // Speicher voll – für die App unerheblich.
  }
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

// Leitet der Server um (z. B. index.html → ./), nimmt der Browser die gespeicherte
// Antwort für einen Seitenaufruf nicht an. Eine Kopie ohne diesen Vermerk schon.
async function withoutRedirect(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, headers: res.headers });
}

async function precache(cache) {
  // Kerndateien: Ein Fehler bricht die Installation ab (siehe oben).
  await Promise.all(
    CORE_URLS.map(async (path) => {
      const target = abs(path);
      const res = await fetch(target, { cache: "reload" });
      if (!isCacheable(res)) throw new Error(`${target}: HTTP ${res && res.status}`);
      await cache.put(target, await withoutRedirect(res));
    })
  );

  await Promise.all(
    EXTRA_URLS.map(async (path) => {
      const target = abs(path);
      try {
        const res = await fetch(target, { cache: "reload" });
        if (path === "custom_data.yaml") await putYaml(PRECACHE, target, res);
        else if (isCacheable(res)) await cache.put(target, res);
        else console.warn("[sw] Nicht cachebar:", target, res && res.status);
      } catch (err) {
        console.warn("[sw] Konnte nicht vorgeladen werden:", target, err);
      }
    })
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await openCache(PRECACHE);
      // Ohne Cache-Speicher trotzdem installieren: Alles geht dann ans Netz.
      if (cache) {
        try {
          await precache(cache);
        } catch (err) {
          console.warn("[sw] Installation abgebrochen, bisherige Version bleibt:", err);
          await caches.delete(PRECACHE).catch(() => {});
          throw err;
        }
      }
      await self.skipWaiting();
    })()
  );
});

/* --------------------------------------------------------------- Activate */

// Konfiguration und Logos aus dem Cache der vorigen Version übernehmen, soweit
// die neue sie nicht schon hat – sonst fehlten sie offline bis zum nächsten Laden.
async function adoptOldEntries(oldKeys) {
  const runtime = await openCache(RUNTIME);
  if (!runtime) return;
  const base = new URL(SCOPE).pathname;
  // Laufzeit-Caches zuerst: Dort liegt die aktuellere Fassung.
  const ordered = [...oldKeys].sort(
    (a, b) => Number(b.includes("-runtime-")) - Number(a.includes("-runtime-"))
  );
  for (const key of ordered) {
    const old = await caches.open(key);
    for (const request of await old.keys()) {
      const path = new URL(request.url).pathname.slice(base.length);
      const wanted =
        path === "custom_data.yaml" || /\.(svg|png|jpe?g|webp|gif)$/i.test(path);
      if (!wanted || (await matchAny(request.url))) continue;
      const res = await old.match(request);
      if (!res || (path === "custom_data.yaml" && isHtml(res))) continue;
      await runtime.put(request.url, res);
    }
  }
}

self.addEventListener("activate", (event) => {
  background(
    event,
    (async () => {
      // Alte Cache-Versionen dieses Projekts entfernen.
      if (CACHES_AVAILABLE) {
        try {
          const keys = (await caches.keys()).filter(
            (key) => key.startsWith("ladegams-") && key !== PRECACHE && key !== RUNTIME
          );
          try {
            await adoptOldEntries(keys);
          } catch (err) {
            console.warn("[sw] Alte Daten nicht übernommen:", err);
          }
          await Promise.all(keys.map((key) => caches.delete(key)));
        } catch (err) {
          /* Aufräumen ist optional */
        }
      }

      await self.clients.claim();
    })()
  );
});

/* ---------------------------------------------------------------- Fetch */

// Anfragen, die der Editor stellt: Er muss sehen, was wirklich auf dem Server
// liegt, nicht eine gespeicherte Fassung. (editor.html setzt dafür eine Referrer-
// Regel, die auch fremde Server-Vorgaben übersteuert.)
function fromEditor(request) {
  try {
    return /\/editor(\.html)?$/.test(new URL(request.referrer).pathname);
  } catch (err) {
    return false;
  }
}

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

  // Der Editor (editor.html, editor.js, editor-*.js, editor-api.php) ist ein
  // Wartungswerkzeug: nie zwischenspeichern, immer frisch vom Server.
  if (url.pathname.endsWith(".php") || /\/editor(-[a-z]+)?\.(html|js)$/.test(url.pathname)) return;

  if (request.mode !== "navigate" && fromEditor(request)) return;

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

// Netz mit Zeitlimit: Liefert die Netzantwort oder – wenn sie zu lange braucht und
// es eine gespeicherte Fassung gibt – null. store() bekommt eine Kopie der Antwort
// und läuft im Hintergrund weiter, auch wenn das Zeitlimit greift.
async function fetchWithin(event, request, store, hasCached) {
  const network = fetch(request);
  // Zuerst angemeldet, damit die Kopie entsteht, bevor die Seite den Inhalt liest.
  background(event, network.then((res) => store(res.clone())));

  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([network, late]);
    if (res) return res;
    return (await hasCached()) ? null : await network;
  } finally {
    clearTimeout(timer);
  }
}

// Seiten: Netz zuerst, sonst Cache, sonst Startseite.
async function handleNavigation(event, request, url) {
  const saved = () => matchAny(url.href);
  let res = null;

  try {
    res = await fetchWithin(event, request, (copy) => putIn(RUNTIME, url.href, copy), saved);
    if (res && !isServerError(res)) return res;
  } catch (err) {
    /* keine Verbindung -> unten aus dem Cache bedienen */
  }

  const cached = (await saved()) || (await matchAny(url.href, { ignoreSearch: true }));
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
  const saved = () => matchAny(url.href);
  let res = null;
  try {
    res = await fetchWithin(event, request, (copy) => putYaml(RUNTIME, url.href, copy), saved);
  } catch (err) {
    const cached = await saved();
    if (cached) return cached;
    throw err;
  }
  if (!res) return (await saved()) || fetch(request);

  // Serverfehler oder fremde HTML-Seite: lieber die gespeicherte Datei – aber
  // nicht den Vermerk "gibt es nicht", sonst erschiene das Beispiel (ADR 0008).
  if (isServerError(res) || (res.ok && isHtml(res) && !(await yamlEntry(res.clone())))) {
    const cached = await saved();
    if (cached && cached.ok) return cached;
  }
  return res;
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
    // Offline und genau diese Version fehlt: besser eine andere als gar keine.
    const other = await matchAny(url.href, { ignoreSearch: true });
    if (other) return other;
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
            if (await matchAny(target)) return; // bereits vorhanden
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
