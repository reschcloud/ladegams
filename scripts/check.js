#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Prüft die App ohne Build-Schritt:  node scripts/check.js
 *
 *  - JavaScript-Dateien sind syntaktisch gültig (js-yaml ausgenommen, es ist Fremdcode)
 *  - manifest.webmanifest ist gültiges JSON mit Name, Start-URL und Icons
 *  - custom_data.example.yaml lässt sich laden und hat die erwartete Struktur
 *  - alle dort genannten Logos existieren (Groß-/Kleinschreibung zählt)
 *  - Betreiber-IDs sind eindeutig und Strings
 *
 * Exit-Code 1, sobald ein Fehler gefunden wird. Wird in der CI ausgeführt.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
const problems = [];

const fail = (message) => problems.push(message);
const rel = (file) => path.relative(ROOT, file);

/* --------------------------------------------------------------- JavaScript */

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

for (const file of walk(APP)) {
  if (!file.endsWith(".js")) continue;
  if (file.includes(path.join("js-yaml", ""))) continue; // Fremdcode
  try {
    new vm.Script(fs.readFileSync(file, "utf8"), { filename: rel(file) });
  } catch (err) {
    fail(`${rel(file)}: ${err.message}`);
  }
}

/* ---------------------------------------------------------------- Manifest */

const manifestFile = path.join(APP, "manifest.webmanifest");
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
} catch (err) {
  fail(`app/manifest.webmanifest: ungültiges JSON – ${err.message}`);
}

if (manifest) {
  for (const key of ["name", "short_name", "start_url", "icons"]) {
    if (!(key in manifest)) fail(`app/manifest.webmanifest: "${key}" fehlt`);
  }
  for (const icon of manifest.icons || []) {
    if (typeof icon.src !== "string" || !existsExact(APP, icon.src)) {
      fail(`app/manifest.webmanifest: Icon "${icon.src}" fehlt`);
    }
  }
}

/* ----------------------------------------------------------- Existenzprüfung */

// Prüft einen relativen Pfad gegen die echten Verzeichniseinträge, damit auch
// die Groß-/Kleinschreibung stimmt (auf macOS/Windows wäre existsSync zu lax).
function existsExact(base, relative) {
  if (typeof relative !== "string" || relative.trim() === "") return false;
  const clean = relative.replace(/^\.\//, "");
  if (path.isAbsolute(clean) || clean.startsWith("..")) return false;

  const parts = clean.split("/");
  let dir = base;
  for (let i = 0; i < parts.length; i++) {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (err) {
      return false;
    }
    if (!entries.includes(parts[i])) return false;
    dir = path.join(dir, parts[i]);
  }
  return fs.statSync(dir).isFile();
}

/* ----------------------------------------------- custom_data.example.yaml */

const dataFile = path.join(APP, "custom_data.example.yaml");
let data = null;

try {
  const jsyaml = require(path.join(APP, "js-yaml", "js-yaml.min.js"));
  data = jsyaml.load(fs.readFileSync(dataFile, "utf8"));
} catch (err) {
  fail(`app/custom_data.example.yaml: nicht lesbar – ${err.message}`);
}

if (data) {
  if (!data.meta || typeof data.meta !== "object") {
    fail("app/custom_data.example.yaml: Abschnitt \"meta\" fehlt");
  }

  const operators = data.operators;
  if (!Array.isArray(operators) || operators.length === 0) {
    fail("app/custom_data.example.yaml: Abschnitt \"operators\" ist leer");
  } else {
    const seen = new Set();
    operators.forEach((op, index) => {
      const where = `app/custom_data.example.yaml: operators[${index}]`;

      if (typeof op.id !== "string" || op.id.trim() === "") {
        fail(`${where}: "id" muss ein String sein`);
      } else if (seen.has(op.id)) {
        fail(`${where}: doppelte id "${op.id}"`);
      } else {
        seen.add(op.id);
      }

      if (typeof op.name !== "string" || op.name.trim() === "") {
        fail(`${where}: "name" fehlt`);
      }

      checkLogo(APP, op.logo, `${where}: Betreiber-Logo`);
      checkCard(APP, op.preferred_card, `${where}: preferred_card`);
      checkCard(APP, op.fallback_card, `${where}: fallback_card`);
    });
  }
}

function checkCard(base, card, where) {
  if (card === null || card === undefined) return;
  if (typeof card !== "object") {
    fail(`${where}: muss ein Kartenobjekt sein`);
    return;
  }
  if (typeof card.name !== "string" || card.name.trim() === "") {
    fail(`${where}: "name" fehlt`);
  }
  checkLogo(base, card.logo, `${where}: Logo`);
}

function checkLogo(base, logo, where) {
  if (logo === null || logo === undefined || logo === "") return;
  if (!existsExact(base, String(logo))) {
    fail(`${where} "${logo}" existiert nicht (Schreibweise prüfen)`);
  }
}

/* --------------------------------------------------- Konfigurations-Editor */

// Der Editor erzeugt YAML aus einem Modell. Der Test stellt sicher, dass dabei
// nichts verloren geht, die Datei gültig bleibt und der ZIP-Export stimmt.
if (data) {
  const editorLib = require(path.join(APP, "editor-lib.js"));
  const jsyaml = require(path.join(APP, "js-yaml", "js-yaml.min.js"));

  const normalize = (value) => {
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value).sort()) {
        const entry = normalize(value[key]);
        if (entry === "" || entry === null || entry === undefined) continue;
        out[key] = entry;
      }
      return out;
    }
    if (typeof value === "string") return value.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
    return value;
  };

  try {
    const roundtrip = jsyaml.load(editorLib.toYaml(editorLib.toModel(data)));
    if (JSON.stringify(normalize(data)) !== JSON.stringify(normalize(roundtrip))) {
      fail("app/editor-lib.js: YAML-Roundtrip verändert die Konfiguration");
    }
  } catch (err) {
    fail(`app/editor-lib.js: ${err.message}`);
  }

  // Texte, an denen ein naiver YAML-Emitter scheitert: Leerzeichen am Anfang
  // eines mehrzeiligen Texts, Steuerzeichen, Tabs, BOM. Die Datei muss danach
  // ladbar bleiben, sonst zeigt die App allen nur die Fehlerkarte.
  const tricky = [
    "  Achtung\nNur werktags",
    "\n  leere erste Zeile\nzweite",
    "\tTab am Anfang\nzweite",
    "0,45 \x80/kWh",
    "Steuerzeichen \x7F\nzweite Zeile",
    "﻿BOM",
    "Emoji 🔋\nzweite Zeile",
    "Doppelpunkt: # Raute & Stern * ! | > ' \" ---"
  ];
  for (const text of tricky) {
    const model = editorLib.emptyModel();
    model.cards.push({ key: "karte1", name: text, logo: "", extra: {} });
    model.operators.push({
      id: "s1",
      name: text,
      logo: "",
      operator_info: text,
      preferred: { card: "karte1", price: text, info: text },
      fallback: { card: "", price: "", info: "" },
      extra: {}
    });
    try {
      const back = jsyaml.load(editorLib.toYaml(model));
      const expected = text.replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
      const got = back.operators[0].operator_info;
      if (got !== text && got !== expected) {
        fail(`app/editor-lib.js: Text ${JSON.stringify(text)} kommt als ${JSON.stringify(got)} zurück`);
      }
    } catch (err) {
      fail(`app/editor-lib.js: Text ${JSON.stringify(text)} ergibt ungültiges YAML – ${err.message}`);
    }
  }

  for (const [logo, local] of [
    ["./custom_images/a.png", true],
    ["custom_images/a.svg", true],
    ["//tracker.example/a.png", false],
    ["https://tracker.example/a.png", false],
    ["data:image/png;base64,AAAA", false],
    ["\\\\server\\a.png", false]
  ]) {
    if (editorLib.isLocalPath(logo) !== local) {
      fail(`app/editor-lib.js: isLocalPath(${JSON.stringify(logo)}) sollte ${local} sein`);
    }
  }

  const issues = editorLib.validate(editorLib.toModel(data));
  for (const issue of issues) {
    if (issue.level === "error") {
      fail(`app/custom_data.example.yaml (Editor-Prüfung): ${issue.where}: ${issue.message}`);
    }
  }

  // Web-verwaltet: IDs vergibt und repariert der Editor; Meldungen nennen keine Pfade.
  {
    const model = editorLib.toModel({
      operators: [
        { id: "a", name: "A" },
        { id: "a", name: "Zweite A" },
        { id: "", name: "Ohne" },
        { id: "mit leer", name: "Leer" },
        { id: "station5", name: "Fünf", logo: "https://tracker.example/x.png" }
      ]
    });
    const changed = editorLib.repairOperatorIds(model);
    const ids = model.operators.map((op) => op.id);
    if (changed !== 3 || ids[0] !== "a" || ids[4] !== "station5" || new Set(ids).size !== ids.length ||
        ids.some((id) => !id || /\s/.test(id))) {
      fail(`app/editor-lib.js: repairOperatorIds ergibt ${JSON.stringify(ids)} (${changed} geändert)`);
    }
    if (model.operators.some((op) => op.id === editorLib.newOperatorId(model))) {
      fail("app/editor-lib.js: newOperatorId vergibt eine vorhandene ID");
    }
    for (const issue of editorLib.validate(model, { plain: true })) {
      if (/ID|Schlüssel|custom_images|tracker\.example|\.\//.test(issue.message)) {
        fail(`app/editor-lib.js: Meldung ohne Pfade nennt doch einen: ${issue.message}`);
      }
    }
  }

  // Unbekannte Zusatzfelder: ungewöhnliche Schlüssel bleiben Schlüssel, und ein
  // Alias, der auf sich selbst zeigt, darf den Editor nicht abstürzen lassen.
  try {
    const keys = { "a: b": "1", "# raute": "2", "true": "3", "mit leer": "4", "-x": "5", "ü": "6", "": "7" };
    const model = editorLib.toModel({ meta: Object.assign({ page_title: "T" }, keys), operators: [] });
    const back = jsyaml.load(editorLib.toYaml(model));
    for (const [key, value] of Object.entries(keys)) {
      if (back.meta[key] !== value) fail(`app/editor-lib.js: Schlüssel ${JSON.stringify(key)} kommt nicht unverändert zurück`);
    }
  } catch (err) {
    fail(`app/editor-lib.js: ungewöhnliche Schlüssel ergeben ungültiges YAML – ${err.message}`);
  }
  try {
    const cyclic = jsyaml.load("meta:\n  page_title: T\n  loop: &x\n    self: *x\n    keep: ja\noperators: []\n");
    const model = editorLib.toModel(cyclic);
    const back = jsyaml.load(editorLib.toYaml(model));
    if (!back.meta.loop || back.meta.loop.keep !== "ja") fail("app/editor-lib.js: Zusatzfeld neben einem Zyklus geht verloren");
    if (!editorLib.validate(model).some((issue) => issue.where === "Zusatzfelder")) {
      fail("app/editor-lib.js: weggelassene Zusatzfelder werden nicht gemeldet");
    }
  } catch (err) {
    fail(`app/editor-lib.js: Alias-Zyklus in Zusatzfeldern – ${err.message}`);
  }

  // SVG-Positivliste: dieselben Listen wie im Server-Endpunkt.
  const php = fs.readFileSync(path.join(APP, "editor-api.php"), "utf8");
  const phpList = (name) => {
    const match = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(php);
    return match ? [...match[1].matchAll(/'([^']*)'/g)].map((m) => m[1]) : null;
  };
  for (const name of ["SVG_ELEMENTS", "SVG_ATTRIBUTES", "SVG_TEXT_ELEMENTS"]) {
    if (JSON.stringify(phpList(name)) !== JSON.stringify(editorLib[name])) {
      fail(`app/editor-lib.js: ${name} weicht von app/editor-api.php ab`);
    }
  }

  // SVG-Neuaufbau an einem kleinen nachgebauten DOM (Node hat keinen DOMParser).
  const SVG = "http://www.w3.org/2000/svg";
  const XLINK = "http://www.w3.org/1999/xlink";
  const el = (name, attrs, children, ns = SVG) => ({
    nodeType: 1,
    localName: name.includes(":") ? name.split(":")[1] : name,
    nodeName: name,
    namespaceURI: ns,
    attributes: Object.entries(attrs || {}).map(([key, value]) => {
      const [attrNs, local] = Array.isArray(value) ? [value[0], key.split(":").pop()] : [null, key];
      return { name: key, localName: local, namespaceURI: attrNs, value: Array.isArray(value) ? value[1] : value };
    }),
    childNodes: children || []
  });
  const text = (data) => ({ nodeType: 3, data });
  const clean = (doc) => {
    try {
      return editorLib.sanitizeSvg(doc);
    } catch (err) {
      return { error: err.message };
    }
  };

  const good = clean(
    el("svg", { viewBox: "0 0 10 10", onload: "alert(1)", "xmlns:xlink": ["http://www.w3.org/2000/xmlns/", XLINK] }, [
      el("script", {}, [text("alert(1)")]),
      el("foreignObject", {}, [el("div", {}, [], "http://www.w3.org/1999/xhtml")]),
      el("rect", { width: "1", fill: 'a"b<c' }),
      el("use", { "xlink:href": [XLINK, "#r"] }),
      el("style", {}, [text(".a{fill:url(#g)}")]),
      el("title", {}, [text("<Logo & Co>")])
    ])
  );
  if (good.error) {
    fail(`app/editor-lib.js: harmloses SVG abgelehnt – ${good.error}`);
  } else {
    const out = good.svg;
    const expectations = [
      ["kein Skript", !/script|alert|foreignObject|onload|<div/i.test(out)],
      ["Rechteck bleibt", out.includes('<rect width="1" fill="a&quot;b&lt;c"/>')],
      ["interner Verweis bleibt", out.includes('<use xlink:href="#r"/>')],
      ["Text wird maskiert", out.includes("<title>&lt;Logo &amp; Co&gt;</title>")],
      ["Entferntes wird gemeldet", ["@onload", "foreignObject", "script"].every((part) => good.removed.includes(part))],
      ["xmlns zählt nicht als entfernt", !good.removed.some((part) => part.startsWith("@xmlns"))]
    ];
    for (const [label, ok] of expectations) if (!ok) fail(`app/editor-lib.js: SVG – ${label}: ${out}`);
  }
  for (const [label, doc] of [
    ["externes Bild", el("svg", {}, [el("image", { href: "https://tracker.example/a.png" })])],
    ["externes CSS", el("svg", {}, [el("style", {}, [text("@import url(https://x.example/a.css)")])])],
    ["url() nach außen", el("svg", {}, [el("rect", { fill: "url(https://x.example/#a)" })])],
    ["javascript: in xlink:href", el("svg", {}, [el("a", {}, [el("use", { "xlink:href": [XLINK, "javascript:alert(1)"] })])])],
    ["kein SVG", el("html", {}, [], "http://www.w3.org/1999/xhtml")]
  ]) {
    const result = clean(doc);
    // "a" ist nicht erlaubt und fällt samt Inhalt weg – dann gibt es nichts abzulehnen.
    if (!result.error && label !== "javascript: in xlink:href") fail(`app/editor-lib.js: SVG – ${label} wird nicht abgelehnt`);
    if (!result.error && /javascript/i.test(result.svg)) fail(`app/editor-lib.js: SVG – ${label} bleibt im Ergebnis`);
  }
  let deep = el("g");
  for (let i = 0; i < 80; i++) deep = el("g", {}, [deep]);
  if (!clean(el("svg", {}, [deep])).error) fail("app/editor-lib.js: SVG – zu tiefe Verschachtelung wird nicht abgelehnt");
  for (const [raw, ok] of [
    ['<!DOCTYPE svg [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]><svg/>', true],
    ['<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>', false],
    ['<!DOCTYPE svg [<!ENTITY % p "x">]><svg/>', false],
    ['<!DOCTYPE svg [<!ENTITY a "&b;&b;">]><svg/>', false]
  ]) {
    if ((editorLib.svgTextProblem(raw) === null) !== ok) fail(`app/editor-lib.js: svgTextProblem(${JSON.stringify(raw)}) falsch`);
  }

  const zip = editorLib.createZip([{ name: "custom_data.yaml", data: "test" }]);
  const signature = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04"
  if (!signature.every((byte, index) => zip[index] === byte)) {
    fail("app/editor-lib.js: ZIP-Export erzeugt keine gültige Datei");
  }
}

/* ------------------------------------------------------------------ Version */

// Die Version steht an zwei Stellen und muss übereinstimmen: angezeigte Version
// und Name des Offline-Caches. release.sh setzt beide.
const readConst = (file, name) => {
  const match = new RegExp(`^const ${name} = "([^"]*)";`, "m").exec(
    fs.readFileSync(file, "utf8")
  );
  return match ? match[1] : null;
};

const appVersion = readConst(path.join(APP, "version.js"), "APP_VERSION");
const cacheVersion = readConst(path.join(APP, "sw.js"), "CACHE_VERSION");

if (!appVersion) fail("app/version.js: APP_VERSION fehlt");
if (!cacheVersion) fail("app/sw.js: CACHE_VERSION fehlt");
if (appVersion && cacheVersion && appVersion !== cacheVersion) {
  fail(
    `Versionen laufen auseinander: app/version.js ${appVersion}, app/sw.js ${cacheVersion}`
  );
}
if (appVersion && !/^\d+\.\d+\.\d+$/.test(appVersion)) {
  fail(`app/version.js: "${appVersion}" ist keine Version X.Y.Z`);
}

/* ------------------------------------------------------------------ Ausgabe */

if (problems.length) {
  console.error(`✗ ${problems.length} Problem(e) gefunden:\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log("✓ JavaScript, Manifest und custom_data.example.yaml sind in Ordnung.");
