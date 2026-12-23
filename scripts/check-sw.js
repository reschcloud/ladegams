/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Runs app/sw.js against a small in-memory Cache API and a fake network (ADR 0011).
 * Called by scripts/check.js; reports problems through fail().
 */

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "app", "sw.js"), "utf8");
const SCOPE = "https://app.example/karten/"; // a subdirectory on purpose
const START_PAGE = '<select id="operatorSelect" class="station-select"></select>';

class FakeCache {
  constructor() {
    this.entries = new Map();
  }
  async match(target, options) {
    const url = typeof target === "string" ? target : target.url;
    const strip = (value) => (options && options.ignoreSearch ? value.split("?")[0] : value);
    for (const [key, res] of this.entries) if (strip(key) === strip(url)) return res.clone();
    return undefined;
  }
  async put(target, res) {
    if (res.bodyUsed) throw new TypeError("body used");
    this.entries.set(typeof target === "string" ? target : target.url, res.clone());
  }
  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
}

function createCaches() {
  const all = new Map();
  return {
    all,
    open: async (name) => all.get(name) || all.set(name, new FakeCache()).get(name),
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name)
  };
}

const file = (body, type = "text/plain", status = 200) => ({ body, type, status });

// Starts one version of the worker. network: Map path → file | "hang"; missing = 404.
function start(version, caches, network, state = {}) {
  const listeners = {};
  const self = {
    registration: { scope: SCOPE },
    location: { origin: new URL(SCOPE).origin },
    addEventListener: (type, handler) => (listeners[type] = handler),
    skipWaiting: async () => (state.activated = true),
    clients: { claim: async () => {} }
  };
  const fetch = async (target) => {
    if (state.offline) throw new TypeError("Failed to fetch");
    const url = new URL(typeof target === "string" ? target : target.url);
    const entry = network.get(url.pathname.slice(new URL(SCOPE).pathname.length) || "./");
    if (entry === "hang") return new Promise(() => {});
    if (entry === "error") throw new TypeError("Failed to fetch");
    if (!entry) return new Response("", { status: 404 });
    return new Response(entry.body, { status: entry.status, headers: { "Content-Type": entry.type } });
  };
  const context = { self, caches, fetch, URL, Response, clearTimeout, console: { warn() {} } };
  context.setTimeout = (handler, ms) => setTimeout(handler, Math.min(ms, 20));
  if (!caches) delete context.caches;
  vm.runInNewContext(
    SOURCE.replace(/const CACHE_VERSION = "[^"]*"/, `const CACHE_VERSION = "${version}"`),
    context
  );

  const dispatch = async (type, event) => {
    const waits = [];
    event.waitUntil = (promise) => waits.push(promise);
    listeners[type](event);
    while (waits.length) await waits.shift();
  };
  return {
    install: () => dispatch("install", {}),
    activate: () => dispatch("activate", {}),
    // Returns null when the worker leaves the request to the browser.
    get: async (target, { mode = "no-cors", referrer = `${SCOPE}index.html`, destination = "" } = {}) => {
      let answer = null;
      const waits = [];
      listeners.fetch({
        request: { url: new URL(target, SCOPE).href, method: "GET", mode, referrer, destination },
        respondWith: (promise) => (answer = promise),
        waitUntil: (promise) => waits.push(promise)
      });
      if (!answer) return null;
      const res = await answer;
      await Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, 60))]);
      return res;
    }
  };
}

function site(version) {
  const network = new Map();
  for (const name of ["app.js", "config.js", "info.js", "footer.js", "version.js", "update-check.js",
    "sw-register.js", "js-yaml/js-yaml.min.js", "style.css"]) {
    network.set(name, file(`${name} ${version}`));
  }
  network.set("./", file(`${START_PAGE} ${version}`, "text/html"));
  network.set("index.html", file(`${START_PAGE} ${version}`, "text/html"));
  network.set("info.html", file(`info ${version}`, "text/html"));
  network.set("custom_data.example.yaml", file("beispiel", "text/yaml"));
  network.set("custom_data.yaml", file("eigene", "text/yaml"));
  network.set("custom_images/a.png", file("logo", "image/png"));
  return network;
}

const read = async (promise) => {
  try {
    const res = await promise;
    return res ? `${res.status} ${await res.text()}` : "nicht behandelt";
  } catch (err) {
    return "Netzfehler";
  }
};

module.exports = async function checkServiceWorker(fail) {
  const expect = (label, got, wanted) => {
    if (got !== wanted) fail(`app/sw.js: ${label}: "${got}" statt "${wanted}"`);
  };

  // Offline nach der ersten Installation
  {
    const state = {};
    const caches = createCaches();
    const network = site("1");
    const sw = start("1.0.0", caches, network, state);
    await sw.install();
    await sw.activate();
    state.offline = true;
    expect("offline: Startseite", await read(sw.get("./", { mode: "navigate" })), `200 ${START_PAGE} 1`);
    expect("offline: app.js mit Version", await read(sw.get("app.js?v=1.0.0")), "200 app.js 1");
    expect("offline: YAML", await read(sw.get("custom_data.yaml")), "200 eigene");
    state.offline = false;

    // Seite, YAML: Netz zuerst; bei Störung die gespeicherte Fassung
    network.set("custom_data.yaml", file("neu", "text/yaml"));
    expect("YAML kommt frisch vom Server", await read(sw.get("custom_data.yaml")), "200 neu");
    network.set("custom_data.yaml", file("", "text/plain", 500));
    expect("YAML bei 500 aus dem Cache", await read(sw.get("custom_data.yaml")), "200 neu");
    network.set("custom_data.yaml", file("<html>Anmeldung</html>", "text/html"));
    expect("fremde HTML-Seite ersetzt die YAML nicht", await read(sw.get("custom_data.yaml")), "200 neu");
    network.set("custom_data.yaml", "hang");
    expect("YAML bei hängendem Netz aus dem Cache", await read(sw.get("custom_data.yaml")), "200 neu");
    network.set("info.html", "hang");
    expect("Seite bei hängendem Netz aus dem Cache", await read(sw.get("info.html", { mode: "navigate" })), "200 info 1");

    // Der Editor sieht immer den Server
    network.set("custom_data.yaml", file("", "text/plain", 500));
    const editor = { referrer: `${SCOPE}editor.html` };
    expect("Editor: YAML nicht abgefangen", await read(sw.get("custom_data.yaml", editor)), "nicht behandelt");
    expect("Editor: Logo nicht abgefangen", await read(sw.get("custom_images/a.png", editor)), "nicht behandelt");
    expect("Endpunkt nicht abgefangen", await read(sw.get("editor-api.php")), "nicht behandelt");
    for (const file of ["editor.js", "editor-lib.js", "editor-core.js", "editor-server.js"]) {
      expect(`${file} nicht abgefangen`, await read(sw.get(file)), "nicht behandelt");
    }
    expect("Editor-Seite nicht abgefangen", await read(sw.get("editor.html", { mode: "navigate" })), "nicht behandelt");

    // Datei gelöscht: offline erscheint das Beispiel wie zuletzt online, bei 500 nicht
    network.delete("custom_data.yaml");
    expect("YAML fehlt", await read(sw.get("custom_data.yaml")), "404 ");
    state.offline = true;
    expect("offline ohne eigene YAML: 404", await read(sw.get("custom_data.yaml")), "404 ");
    expect("offline: Beispiel", await read(sw.get("custom_data.example.yaml")), "200 beispiel");
    state.offline = false;
    network.set("custom_data.yaml", file("", "text/plain", 500));
    expect("500 nach 404 bleibt ein Fehler", await read(sw.get("custom_data.yaml")), "500 ");
  }

  // Versionswechsel
  {
    const state = {};
    const caches = createCaches();
    const old = start("1.0.0", caches, site("1"), state);
    await old.install();
    await old.activate();
    await read(old.get("custom_images/a.png"));

    // Neues HTML bekommt vom alten Worker kein altes JavaScript
    const oldWithNewSite = start("1.0.0", caches, site("2"), state);
    expect("alter Worker, neue Seite: neues app.js", await read(oldWithNewSite.get("app.js?v=2.0.0")), "200 app.js 2");

    // Kerndatei fehlt: Die alte Version bleibt
    for (const problem of ["error", undefined, file("", "text/plain", 503)]) {
      const broken = site("2");
      broken.set("app.js", problem);
      const failing = start("2.0.0", caches, broken, state);
      state.activated = false;
      let failed = false;
      await failing.install().catch(() => (failed = true));
      expect("abgebrochene Installation wird gemeldet", failed, true);
      expect("abgebrochene Installation wird nicht aktiv", state.activated, false);
    }
    state.offline = true;
    expect("alte Version läuft offline weiter", await read(old.get("app.js?v=1.0.0")), "200 app.js 1");
    state.offline = false;

    // Vollständig: YAML und Logos ziehen um, auch wenn die YAML gerade nicht lädt
    const partial = site("2");
    partial.set("custom_data.yaml", "error");
    const next = start("2.0.0", caches, partial, state);
    await next.install();
    await next.activate();
    state.offline = true;
    expect("neue Version offline: app.js", await read(next.get("app.js?v=2.0.0")), "200 app.js 2");
    expect("neue Version offline: YAML übernommen", await read(next.get("custom_data.yaml")), "200 eigene");
    expect("neue Version offline: Logo übernommen", await read(next.get("custom_images/a.png")), "200 logo");
    const left = (await caches.keys()).filter((key) => key.includes("1.0.0"));
    expect("alte Caches sind gelöscht", left.join(), "");
  }

  // Fail-open: ohne Cache-Speicher geht alles normal ans Netz
  {
    const sw = start("1.0.0", null, site("1"));
    await sw.install();
    await sw.activate();
    expect("ohne Cache: Seite", await read(sw.get("index.html", { mode: "navigate" })), `200 ${START_PAGE} 1`);
    expect("ohne Cache: Skript", await read(sw.get("app.js?v=1.0.0")), "200 app.js 1");
    expect("ohne Cache: YAML", await read(sw.get("custom_data.yaml")), "200 eigene");
  }
};
