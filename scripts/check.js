#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 *
 * Prüft die App ohne Build-Schritt:  node scripts/check.js
 * Prüft nur eine Konfiguration:      node scripts/check.js pfad/zu/custom_data.yaml
 * (Logos relativ zum Ordner der Datei)
 *
 *  - JavaScript-Dateien sind syntaktisch gültig (js-yaml ausgenommen, es ist Fremdcode)
 *  - manifest.webmanifest ist gültiges JSON mit Name, Start-URL und Icons
 *  - custom_data.example.yaml lässt sich laden und hat die erwartete Struktur
 *  - alle dort genannten Logos existieren (Groß-/Kleinschreibung zählt)
 *  - Betreiber-IDs sind eindeutig und Strings
 *  - Regeln für Links, Logos und den Rückfall auf das Beispiel (config.js)
 *  - Service Worker: Vorladen, Versionswechsel, Offline-Betrieb (check-sw.js)
 *  - Teile des Editors: Reihenfolge und Verweise untereinander (ADR 0014)
 *  - Versionen und versionierte Adressen in den HTML-Seiten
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

/* ----------------------------------------------------------- Konfiguration */

// Lädt eine Konfiguration und prüft sie; Logos liegen relativ zu ihrem Ordner.
function checkConfig(file, label) {
  const base = path.dirname(file);
  let data = null;
  try {
    const jsyaml = require(path.join(APP, "js-yaml", "js-yaml.min.js"));
    data = jsyaml.load(fs.readFileSync(file, "utf8"));
  } catch (err) {
    fail(`${label}: nicht lesbar – ${err.message}`);
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    fail(`${label}: enthält keine LADEGAMS-Konfiguration`);
    return null;
  }

  if (!data.meta || typeof data.meta !== "object") fail(`${label}: Abschnitt "meta" fehlt`);

  const operators = data.operators;
  if (!Array.isArray(operators) || operators.length === 0) {
    fail(`${label}: Abschnitt "operators" ist leer`);
    return data;
  }
  const seen = new Set();
  operators.forEach((op, index) => {
    const where = `${label}: operators[${index}]`;
    if (!op || typeof op !== "object") {
      fail(`${where}: ist kein Eintrag mit Feldern`);
      return;
    }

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

    checkLogo(base, op.logo, `${where}: Betreiber-Logo`);
    checkCard(base, op.preferred_card, `${where}: preferred_card`);
    checkCard(base, op.fallback_card, `${where}: fallback_card`);
  });
  return data;
}

// Mit Dateiangabe: nur diese Konfiguration prüfen.
if (process.argv[2]) {
  checkConfig(path.resolve(process.argv[2]), process.argv[2]);
  finish(`${process.argv[2]} ist in Ordnung.`);
}

const data = checkConfig(path.join(APP, "custom_data.example.yaml"), "app/custom_data.example.yaml");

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

  // Dasselbe über mehrere Textknoten verteilt (Kommentar, CDATA, entferntes Element).
  const cdata = (value) => ({ nodeType: 4, data: value });
  const comment = { nodeType: 8, data: " " };
  for (const [label, parts] of [
    ["Kommentar", [text("@imp"), comment, text('ort "https://x.example/a.css";')]],
    ["CDATA", [text("@imp"), cdata('ort "https://x.example/a.css";')]],
    ["entferntes Element", [text("rect{fill:ur"), el("b"), text("l(https://x.example/a)}")]]
  ]) {
    if (!clean(el("svg", {}, [el("style", {}, parts)])).error) {
      fail(`app/editor-lib.js: SVG – Verweis im Stylesheet, geteilt durch ${label}, wird nicht abgelehnt`);
    }
  }
  if (!clean(el("svg", {}, [el("rect", { fill: "url(\u00a0#x)" })])).error) {
    fail("app/editor-lib.js: SVG – geschütztes Leerzeichen in url() wird anders behandelt als auf dem Server");
  }

  // Kartenschlüssel, die kein gültiger Anker sind, und Zusatzfelder mit Typ.
  const rich = {
    vorlage: { aktiv: false, stufe: 3 },
    meta: { page_title: "T", neu: true, zahl: 1.5, text: "1", leer: [], objekt: {}, nichts: null,
      liste: [[1, "2"], { a: "x\ny", b: [true] }, null, []] },
    operators: []
  };
  const cards = {};
  for (const key of ["enbw mobility+", "a,b", "dkv: x", "1", "true", "ü", "a b", "ab"]) {
    cards[key] = { name: key, logo: "" };
    rich.operators.push({ id: `s-${key}`, name: key, preferred_card: cards[key] });
  }
  rich.cards = cards;
  try {
    const back = jsyaml.load(editorLib.toYaml(editorLib.toModel(rich)));
    for (const [key, value] of Object.entries(rich.meta)) {
      if (JSON.stringify(back.meta[key]) !== JSON.stringify(value)) {
        fail(`app/editor-lib.js: Zusatzfeld ${key} kommt als ${JSON.stringify(back.meta[key])} zurück`);
      }
    }
    if (JSON.stringify(back.vorlage) !== JSON.stringify(rich.vorlage)) {
      fail("app/editor-lib.js: Zusatzfeld auf oberster Ebene geht verloren");
    }
    if (JSON.stringify(Object.keys(back.cards).sort()) !== JSON.stringify(Object.keys(cards).sort())) {
      fail(`app/editor-lib.js: Kartenschlüssel ändern sich: ${Object.keys(back.cards).join(" | ")}`);
    }
    back.operators.forEach((op) => {
      if (!op.preferred_card || op.preferred_card.name !== op.name) {
        fail(`app/editor-lib.js: Karte "${op.name}" ist nach dem Speichern falsch zugeordnet`);
      }
    });
  } catch (err) {
    fail(`app/editor-lib.js: ungewöhnliche Kartenschlüssel ergeben ungültiges YAML – ${err.message}`);
  }

  // Doppelte IDs sind ein Fehler, auch mit Leerzeichen.
  const twins = editorLib.toModel({ operators: [{ id: "a b", name: "A" }, { id: "a b", name: "B" }] });
  if (!editorLib.validate(twins).some((issue) => issue.level === "error" && /doppelt/.test(issue.message))) {
    fail("app/editor-lib.js: doppelte ID mit Leerzeichen wird nicht als Fehler gemeldet");
  }

  // Logo-Namen: immer so, wie der Endpunkt sie annimmt.
  const logoName = new RegExp(/const LOGO_NAME = '\/(.*)\\z\/'/.exec(php)[1] + "$");
  for (const [name, type] of [
    ["Logo Größe (1).PNG", ".png"], ["shell.php.png", ".png"], [".htaccess", ".svg"], ["", ".jpg"],
    ["_-x-_.jpeg", ".jpg"], ["foto.jpg", ".png"], [`${"a".repeat(200)}.svg`, ".svg"], ["日本.webp", ".webp"],
    ["ohneendung", ".png"], ["a.b.c", ".png"]
  ]) {
    const result = editorLib.logoFileName(name, type);
    if (!logoName.test(result)) fail(`app/editor-lib.js: Logo-Name ${JSON.stringify(name)} wird zu "${result}"`);
  }
  for (const [bytes, type] of [
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ".png"],
    [[0xff, 0xd8, 0xff, 0xe0], ".jpg"],
    [[...Buffer.from("RIFF0000WEBP")], ".webp"],
    [[...Buffer.from('<?xml version="1.0"?><svg xmlns="x">')], ".svg"],
    [[...Buffer.from("GIF89a")], null]
  ]) {
    if (editorLib.detectImageType(Uint8Array.from(bytes)) !== type) fail(`app/editor-lib.js: Bildtyp ${type} nicht erkannt`);
  }

  // Namenskonflikt beim Hochladen: Kein anderer Eintrag und kein anderer Anhang
  // darf dabei auf das neue Bild umgebogen werden.
  const upload = (model, files, server) => {
    for (const [first] of [...files]) {
      let current = first;
      while (server.has(current)) {
        const next = editorLib.nextLogoPath(model, files.keys(), [], current);
        editorLib.renameLogo(model, files, current, next);
        current = next;
        if (server.size + files.size > 50) throw new Error("kein freier Name");
      }
      server.set(current, files.get(current));
      files.delete(current);
    }
  };
  const dir = editorLib.CARD_LOGO_DIR;
  {
    const model = { cards: [{ logo: `${dir}enbw-2.png` }], operators: [{ logo: `${dir}enbw.png` }] };
    const server = new Map([[`${dir}enbw.png`, "alt"], [`${dir}enbw-2.png`, "karte"]]);
    upload(model, new Map([[`${dir}enbw.png`, "neu"]]), server);
    if (server.get(model.cards[0].logo) !== "karte" || server.get(model.operators[0].logo) !== "neu") {
      fail("app/editor-lib.js: Namenskonflikt beim Hochladen vertauscht das Logo eines anderen Eintrags");
    }
  }
  {
    const model = { cards: [{ logo: "" }], operators: [{ logo: "" }] };
    const files = new Map();
    for (const [entry, content] of [[model.cards[0], "eins"], [model.operators[0], "zwei"]]) {
      entry.logo = editorLib.uniqueLogoPath(model, files.keys(), "logo.png", entry);
      files.set(entry.logo, content);
    }
    const server = new Map([[`${dir}logo.png`, "alt"]]);
    upload(model, files, server);
    if (server.get(model.cards[0].logo) !== "eins" || server.get(model.operators[0].logo) !== "zwei") {
      fail("app/editor-lib.js: zwei neue Logos mit gleichem Namen werden vertauscht");
    }
  }

  // Betriebsart (ADR 0012): nur eine klare Antwort heißt "kein Endpunkt".
  for (const [status, missing] of [[404, true], [405, true], [501, true], [200, true], [500, false],
    [503, false], [429, false], [403, false], [undefined, false]]) {
    if (editorLib.endpointMissing(status) !== missing) fail(`app/editor-lib.js: endpointMissing(${status}) sollte ${missing} sein`);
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

/* -------------------------------------------------------------- HTML-Seiten */

// Kein <base> (bräche alle relativen Pfade), jede eigene Datei mit Version in der
// Adresse (ADR 0011) und im Vorrat des Service Workers.
const swSource = fs.readFileSync(path.join(APP, "sw.js"), "utf8");
const shell = new Set([...swSource.matchAll(/versioned\("([^"]+)"\)/g)].map((m) => m[1]));
for (const page of ["index.html", "info.html", "editor.html"]) {
  const html = fs.readFileSync(path.join(APP, page), "utf8");
  if (/<base\b/i.test(html)) fail(`app/${page}: enthält ein <base>-Element`);
  if (!/<meta http-equiv="Content-Security-Policy"/.test(html)) fail(`app/${page}: Content-Security-Policy fehlt`);
  for (const [, url] of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+\.(?:js|css)[^"]*)"/g)) {
    const [file, query] = url.split("?");
    if (!existsExact(APP, file)) fail(`app/${page}: ${file} fehlt`);
    if (query !== `v=${appVersion}`) fail(`app/${page}: ${url} ohne ?v=${appVersion}`);
    if (page !== "editor.html" && !shell.has(file)) fail(`app/sw.js: ${file} fehlt in CORE_URLS`);
  }
}
if (!/<select\b[^>]*\bid="operatorSelect"/.test(fs.readFileSync(path.join(APP, "index.html"), "utf8"))) {
  fail("app/index.html: Merkmal der Startseite fehlt (isStartPage in config.js, yamlEntry in sw.js)");
}
if (/editor/.test(swSource.slice(swSource.indexOf("const CORE_URLS"), swSource.indexOf("const PRECACHE_URLS")))) {
  fail("app/sw.js: Der Editor darf nicht vorgeladen werden");
}
// Der Update-Hinweis darf nie wieder dazu raten, den Ordner zu ersetzen (ADR 0008).
for (const page of ["info.html", "editor.html"]) {
  const hint = /<p class="update-command">([\s\S]*?)<\/p>/.exec(fs.readFileSync(path.join(APP, page), "utf8"));
  if (!hint || /ersetzen/.test(hint[1]) || !/entpacken/.test(hint[1])) {
    fail(`app/${page}: Der Update-Hinweis muss zum Entpacken über die Installation raten`);
  }
}

/* -------------------------------------------------------- Teile des Editors */

// Die Skripte des Editors teilen sich window.EditorApp (ADR 0014). Ein Tippfehler in
// einem Verweis fiele sonst erst beim Klick auf den passenden Knopf auf.
{
  const html = fs.readFileSync(path.join(APP, "editor.html"), "utf8");
  const loaded = [...html.matchAll(/src="(editor[^"?]*\.js)\?/g)].map((m) => m[1]).filter((f) => f !== "editor-lib.js");
  const present = fs.readdirSync(APP).filter((f) => /^editor.*\.js$/.test(f) && f !== "editor-lib.js");
  if (loaded[0] !== "editor-core.js" || loaded[loaded.length - 1] !== "editor.js") {
    fail("app/editor.html: editor-core.js muss als erster, editor.js als letzter Teil des Editors geladen werden");
  }
  for (const file of present) if (!loaded.includes(file)) fail(`app/editor.html: ${file} wird nicht geladen`);

  const names = (list) => list.split(",").map((name) => name.trim()).filter(Boolean);
  const listIn = (source, pattern) => names((pattern.exec(source) || ["", ""])[1]);
  const sources = new Map(loaded.map((file) => [file, fs.readFileSync(path.join(APP, file), "utf8")]));
  const core = sources.get("editor-core.js") || "";
  const shared = listIn(core, /window\.EditorApp = \{([^}]*)\};/);
  const state = new Set([...core.matchAll(/^    (\w+): /gm)].map((m) => m[1]));
  const offered = new Map();
  for (const [file, source] of sources) {
    for (const name of listIn(source, /Object\.assign\(E, \{([^}]*)\}\);/)) {
      if (offered.has(name) || shared.includes(name)) fail(`app/${file}: ${name} gibt es in EditorApp schon`);
      offered.set(name, file);
    }
  }
  if (!shared.length || !offered.size) fail("app/editor-core.js: Verweise zwischen den Teilen des Editors nicht erkannt");
  for (const [file, source] of sources) {
    for (const name of listIn(source, /const \{([^}]*)\} = E;/)) {
      if (!shared.includes(name)) fail(`app/${file}: ${name} fehlt in editor-core.js`);
    }
    for (const [, name] of source.matchAll(/(?<!\w|\w\.)E\.(\w+)/g)) {
      if (!offered.has(name)) fail(`app/${file}: E.${name} stellt kein Teil des Editors bereit`);
    }
    for (const [, name] of source.matchAll(/(?<!\w|\w\.)S\.(\w+)/g)) {
      if (!state.has(name)) fail(`app/${file}: S.${name} fehlt im Zustand in editor-core.js`);
    }
  }
}

/* ---------------------------------------------------------------- config.js */

function configContext(responses) {
  const context = vm.createContext({
    URL,
    document: { baseURI: "https://app.example/karten/index.html" },
    location: { origin: "https://app.example" },
    jsyaml: require(path.join(APP, "js-yaml", "js-yaml.min.js")),
    fetch: async (url) => {
      const answer = responses[url.replace("./", "")];
      if (!answer) throw new TypeError("Failed to fetch");
      const [status, body, type] = answer;
      return new Response(body, { status, headers: { "Content-Type": type || "text/yaml" } });
    }
  });
  vm.runInContext(fs.readFileSync(path.join(APP, "config.js"), "utf8"), context);
  return context;
}

async function checkConfigScript() {
  const { safeLink, localImage } = configContext({});
  for (const [value, expected] of [
    ["https://firma.example/a", "https://firma.example/a"], ["mailto:a@firma.example", "mailto:a@firma.example"],
    ["javascript:alert(1)", ""], [" JavaScript:alert(1)", ""], ["java\nscript:alert(1)", ""], ["data:text/html,x", ""],
    ["/intern", ""], ["//evil.example", ""], ["", ""], [null, ""]
  ]) {
    if (safeLink(value) !== expected) fail(`app/config.js: safeLink(${JSON.stringify(value)}) ergibt "${safeLink(value)}"`);
  }
  for (const [value, expected] of [
    ["./custom_images/a.png", "https://app.example/karten/custom_images/a.png"], ["https://evil.example/a.png", ""],
    ["//evil.example/a.png", ""], ["data:image/svg+xml,x", ""], ["javascript:alert(1)", ""], ["", ""]
  ]) {
    if (localImage(value) !== expected) fail(`app/config.js: localImage(${JSON.stringify(value)}) ergibt "${localImage(value)}"`);
  }

  const example = { "custom_data.example.yaml": [200, "meta: {page_title: Beispiel}"] };
  const start = '<html><select id="operatorSelect" class="x"></select></html>';
  for (const [label, own, expected] of [
    ["eigene Datei", [200, "meta: {page_title: Eigen}"], "Eigen"],
    ["404", [404, "", "text/html"], "Beispiel"],
    ["Startseite statt 404", [200, start, "text/html; charset=utf-8"], "Beispiel"],
    ["Anmeldeseite mit 200", [200, "<html>Login</html>", "text/html"], "server"],
    ["500", [500, ""], "server"],
    ["403", [403, ""], "server"],
    ["offline", null, "network"],
    ["kaputtes YAML", [200, "meta: [unvollständig"], "content"],
    ["leere Datei", [200, ""], "content"]
  ]) {
    let got;
    try {
      const loaded = await configContext(Object.assign({ "custom_data.yaml": own }, example)).loadConfig();
      got = loaded.meta.page_title;
    } catch (err) {
      got = err.kind || err.message;
    }
    if (got !== expected) fail(`app/config.js: ${label} ergibt "${got}" statt "${expected}"`);
  }
}

/* ------------------------------------------------------------- Update-Check */

async function checkUpdateCheck() {
  const store = new Map();
  let requests = 0;
  let answer = null; // null = Fehler, sonst Version
  const context = vm.createContext({
    window: {},
    navigator: { onLine: true },
    AbortController,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
    fetch: async () => {
      requests += 1;
      if (!answer) return new Response("", { status: 403 });
      return new Response(JSON.stringify({ tag_name: `v${answer}`, html_url: "https://github.com/x" }));
    }
  });
  vm.runInContext(fs.readFileSync(path.join(APP, "update-check.js"), "utf8"), context);
  const { check, setEnabled } = context.window.UpdateCheck;

  await check("1.0.0");
  await check("1.0.0");
  if (requests !== 1) fail(`app/update-check.js: nach einem Fehler ${requests} Anfragen statt einer pro Tag`);
  store.clear();
  answer = "1.1.0";
  const found = await check("1.0.0");
  if (!found || found.version !== "1.1.0") fail("app/update-check.js: neue Version wird nicht gemeldet");
  // Einen Tag später antwortet GitHub nicht: Die bekannte Version bleibt.
  const saved = JSON.parse(store.get("ladegams.update"));
  store.set("ladegams.update", JSON.stringify(Object.assign(saved, { checkedAt: 0 })));
  answer = null;
  const kept = await check("1.0.0");
  if (!kept || kept.version !== "1.1.0") fail("app/update-check.js: Ein Fehlversuch vergisst die bekannte Version");
  setEnabled(false);
  requests = 0;
  store.delete("ladegams.update");
  await check("1.0.0");
  if (requests) fail("app/update-check.js: fragt trotz Abschalten nach");
}

/* ------------------------------------------------------------------ Ausgabe */

function finish(message) {
  if (problems.length) {
    console.error(`✗ ${problems.length} Problem(e) gefunden:\n`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`✓ ${message}`);
  process.exit(0);
}

// Bleibt ein Test hängen, endet Node ohne Ausgabe – das zählt als Fehler.
process.exitCode = 1;

(async () => {
  await checkConfigScript();
  await checkUpdateCheck();
  await require("./check-sw.js")(fail);
  finish("JavaScript, Manifest, Service Worker und custom_data.example.yaml sind in Ordnung.");
})().catch((err) => {
  fail(`Prüfung abgebrochen: ${err.stack}`);
  finish("");
});
