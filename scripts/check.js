#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Prüft die App ohne Build-Schritt:  node scripts/check.js
 *
 *  - JavaScript-Dateien sind syntaktisch gültig (js-yaml ausgenommen, es ist Fremdcode)
 *  - manifest.webmanifest ist gültiges JSON mit Name, Start-URL und Icons
 *  - custom_data.yaml lässt sich laden und hat die erwartete Struktur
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

/* ------------------------------------------------------- custom_data.yaml */

const dataFile = path.join(APP, "custom_data.yaml");
let data = null;

try {
  const jsyaml = require(path.join(APP, "js-yaml", "js-yaml.min.js"));
  data = jsyaml.load(fs.readFileSync(dataFile, "utf8"));
} catch (err) {
  fail(`app/custom_data.yaml: nicht lesbar – ${err.message}`);
}

if (data) {
  if (!data.meta || typeof data.meta !== "object") {
    fail("app/custom_data.yaml: Abschnitt \"meta\" fehlt");
  }

  const operators = data.operators;
  if (!Array.isArray(operators) || operators.length === 0) {
    fail("app/custom_data.yaml: Abschnitt \"operators\" ist leer");
  } else {
    const seen = new Set();
    operators.forEach((op, index) => {
      const where = `app/custom_data.yaml: operators[${index}]`;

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
      fail(`app/custom_data.yaml (Editor-Prüfung): ${issue.where}: ${issue.message}`);
    }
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

console.log("✓ JavaScript, Manifest und custom_data.yaml sind in Ordnung.");
