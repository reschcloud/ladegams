/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Reine Logik des Konfigurations-Editors – ohne DOM, damit sie sich in Node
 * testen lässt (scripts/check.js macht das):
 *
 *   EditorLib.toModel(yamlDaten)   → bearbeitbares Modell
 *   EditorLib.toYaml(modell)       → custom_data.yaml als Text
 *   EditorLib.validate(modell)     → Liste von Fehlern und Hinweisen
 *   EditorLib.createZip(dateien)   → ZIP als Uint8Array (ohne Kompression)
 *
 * Die YAML-Ausgabe hält sich an das Format der ausgelieferten Datei: Karten als
 * Anker (&bmw), Betreiber verweisen mit *bmw darauf.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.EditorLib = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const CARD_LOGO_DIR = "./custom_images/";

  /* ------------------------------------------------------------- Modell */

  function slugify(text, fallback) {
    const slug = String(text || "")
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 24);
    return slug || fallback || "karte";
  }

  function uniqueKey(base, taken) {
    let key = base;
    let counter = 2;
    while (taken.has(key)) {
      key = `${base}${counter}`;
      counter += 1;
    }
    taken.add(key);
    return key;
  }

  // Unbekannte Zusatzfelder werden als Kopie übernommen – ohne Zyklen (YAML-
  // Aliase können auf sich selbst zeigen) und in vernünftiger Größe. Was
  // darüber hinausgeht, fällt weg; validate() weist darauf hin.
  const EXTRA_MAX_DEPTH = 20;
  const EXTRA_MAX_NODES = 10000;

  function extraCopier() {
    const state = { nodes: 0, dropped: false };
    const seen = new Set();

    function copy(value, depth) {
      if (value === null || typeof value !== "object") return value;
      if (value instanceof Date) return new Date(value.getTime());
      if (seen.has(value) || depth > EXTRA_MAX_DEPTH || ++state.nodes > EXTRA_MAX_NODES) {
        state.dropped = true;
        return undefined;
      }
      seen.add(value);
      let result;
      if (Array.isArray(value)) {
        result = value.map((item) => copy(item, depth + 1)).filter((item) => item !== undefined);
      } else {
        result = {};
        for (const [key, item] of Object.entries(value)) {
          const copied = copy(item, depth + 1);
          if (copied !== undefined) result[key] = copied;
        }
      }
      seen.delete(value);
      return result;
    }

    return { state, copy };
  }

  function toModel(data) {
    const source = data && typeof data === "object" ? data : {};
    const extras = extraCopier();
    const omit = (object, keys) => extras.copy(omitKeys(object, keys), 0) || {};
    const meta = source.meta && typeof source.meta === "object" ? source.meta : {};

    const model = {
      extra: omit(source, ["meta", "cards", "operators"]),
      meta: {
        page_title: str(meta.page_title),
        intro_text: str(meta.intro_text),
        info_page_text: str(meta.info_page_text),
        datenschutz_url: str(meta.info_page_datenschutz_url),
        impressum_url: str(meta.info_page_impressum_url),
        extra: omit(meta, [
          "page_title",
          "intro_text",
          "info_page_text",
          "info_page_datenschutz_url",
          "info_page_impressum_url"
        ])
      },
      cards: [],
      operators: []
    };

    // Karten: Schlüssel bleiben erhalten, damit die Anker im YAML stabil sind.
    const rawCards = source.cards && typeof source.cards === "object" ? source.cards : {};
    const taken = new Set();
    const byReference = new Map();

    for (const [key, card] of Object.entries(rawCards)) {
      if (!card || typeof card !== "object") continue;
      const entry = {
        key: uniqueKey(key, taken),
        name: str(card.name),
        logo: str(card.logo),
        extra: omit(card, ["name", "logo"])
      };
      model.cards.push(entry);
      byReference.set(card, entry.key);
    }

    const findCard = (card) => {
      if (!card || typeof card !== "object") return "";
      if (byReference.has(card)) return byReference.get(card);

      // Kein Alias im YAML: über Name und Logo zuordnen oder neu anlegen.
      const match = model.cards.find(
        (entry) => entry.name === str(card.name) && entry.logo === str(card.logo)
      );
      if (match) return match.key;

      const entry = {
        key: uniqueKey(slugify(card.name, "karte"), taken),
        name: str(card.name),
        logo: str(card.logo),
        extra: omit(card, ["name", "logo"])
      };
      model.cards.push(entry);
      byReference.set(card, entry.key);
      return entry.key;
    };

    const operators = Array.isArray(source.operators) ? source.operators : [];
    for (const op of operators) {
      if (!op || typeof op !== "object") continue;
      model.operators.push({
        id: str(op.id),
        name: str(op.name),
        logo: str(op.logo),
        operator_info: str(op.operator_info),
        preferred: {
          card: findCard(op.preferred_card),
          price: str(op.preferred_card_price),
          info: str(op.preferred_card_info)
        },
        fallback: {
          card: findCard(op.fallback_card),
          price: str(op.fallback_card_price),
          info: str(op.fallback_card_info)
        },
        extra: omit(op, [
          "id",
          "name",
          "logo",
          "operator_info",
          "preferred_card",
          "preferred_card_price",
          "preferred_card_info",
          "fallback_card",
          "fallback_card_price",
          "fallback_card_info"
        ])
      });
    }

    if (extras.state.dropped) model.extraDropped = true;
    return model;
  }

  function emptyModel() {
    return {
      meta: {
        page_title: "LADEGAMS.app",
        intro_text: "Meine individuellen Ladekarten",
        info_page_text: "",
        datenschutz_url: "",
        impressum_url: "",
        extra: {}
      },
      extra: {},
      cards: [],
      operators: []
    };
  }

  /* --------------------------------------------------------------- YAML */

  const HEADER = [
    "# -----------------------------------------------------------------------------------------#",
    "# LADEGAMS-Konfiguration                                                                   #",
    "# Erzeugt mit dem Konfigurations-Editor (editor.html).                                    #",
    "# In dieser Datei werden die Ladekarten, Ladestationsbetreiber, Preise und Infos gepflegt! #",
    "#                                                                                          #",
    "# Die korrekte Einrückung (2 Leerzeichen pro Ebene) ist unbedingt zu beachten!             #",
    "# Alle Texte müssen entweder in \"Anführungszeichen\" gesetzt oder mit \"|\" begonnen werden!  #",
    "# -----------------------------------------------------------------------------------------#"
  ].join("\n");

  function toYaml(model) {
    const lines = [HEADER, "meta:"];
    const meta = model.meta || {};

    lines.push(`  page_title: ${scalar(meta.page_title, 4)}`);
    lines.push(`  intro_text: ${scalar(meta.intro_text, 4)}`);
    lines.push(`  info_page_text: ${scalar(meta.info_page_text, 4)}`);
    lines.push(`  info_page_datenschutz_url: ${scalar(meta.datenschutz_url, 4)}`);
    lines.push(`  info_page_impressum_url: ${scalar(meta.impressum_url, 4)}`);
    lines.push(...mapping(meta.extra, 2));

    // Ankernamen einmal festlegen: Definition und Verweis müssen zusammenpassen.
    const used = new Set();
    const anchors = new Map();
    for (const card of model.cards || []) {
      anchors.set(card.key, anchorName(card.key, used));
    }

    lines.push("", "# Ladekarten:", "cards:");

    for (const card of model.cards || []) {
      lines.push(`  ${yamlKey(card.key)}: &${anchors.get(card.key)}`);
      lines.push(`    name: ${scalar(card.name, 6)}`);
      lines.push(`    logo: ${scalar(card.logo, 6)}`);
      lines.push(...mapping(card.extra, 4));
    }

    lines.push("", "# Ladestations-Betreiber:", "operators:");

    for (const op of model.operators || []) {
      lines.push(`  - id: ${scalar(op.id, 6)}`);
      lines.push(`    name: ${scalar(op.name, 6)}`);
      lines.push(`    logo: ${scalar(op.logo, 6)}`);

      const preferred = anchors.get(op.preferred.card);
      if (preferred) lines.push(`    preferred_card: *${preferred}`);
      lines.push(`    preferred_card_price: ${scalar(op.preferred.price, 6)}`);
      lines.push(`    preferred_card_info: ${scalar(op.preferred.info, 6)}`);

      const fallback = anchors.get(op.fallback.card);
      if (fallback) lines.push(`    fallback_card: *${fallback}`);
      lines.push(`    fallback_card_price: ${scalar(op.fallback.price, 6)}`);
      lines.push(`    fallback_card_info: ${scalar(op.fallback.info, 6)}`);

      if (str(op.operator_info).trim()) {
        lines.push(`    operator_info: ${scalar(op.operator_info, 6)}`);
      }
      lines.push(...mapping(op.extra, 4));
    }

    const extra = mapping(model.extra, 0);
    if (extra.length) lines.push("", "# Weitere Felder:", ...extra);

    return `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
  }

  // Anker (&name) dürfen nur einfache Zeichen enthalten; der Schlüssel der Karte
  // selbst bleibt unverändert (yamlKey).
  function anchorName(key, taken) {
    let base = String(key || "karte").replace(/[^A-Za-z0-9_-]/g, "");
    if (!base || /^[0-9]/.test(base)) base = `karte${base}`;
    let result = base;
    let counter = 2;
    while (taken.has(result)) {
      result = `${base}${counter}`;
      counter += 1;
    }
    taken.add(result);
    return result;
  }

  // Zeichen, die YAML nicht roh in der Datei duldet (js-yaml bricht sonst das
  // Laden der ganzen Datei ab). JSON.stringify maskiert nur \x00–\x1F.
  const NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFEFF\uFFFE\uFFFF]/;
  const NON_PRINTABLE_ALL = new RegExp(NON_PRINTABLE.source, "g");

  function quoted(text) {
    return JSON.stringify(text).replace(
      NON_PRINTABLE_ALL,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
    );
  }

  // Einzelner Skalar: JSON-String ist gültiges YAML, mehrzeilig als Blocktext.
  // indent = Einrückung des Inhalts, wenn daraus ein Blocktext wird.
  function scalar(value, indent) {
    const text = str(value);
    if (text === "") return '""';

    // Blocktext nur, wenn er sicher lesbar bleibt: YAML leitet die Einrückung
    // aus der ersten Zeile ab – beginnt sie mit Leerzeichen, wären die
    // folgenden Zeilen "zu wenig eingerückt". Dann lieber in Anführungszeichen.
    const blockSafe = !NON_PRINTABLE.test(text) && !/^\n*[ \t]/.test(text);

    if (text.includes("\n") && blockSafe) {
      const body = text
        .replace(/\r\n/g, "\n")
        .replace(/[ \t]+$/gm, "")
        .replace(/\n+$/, "");
      // `|` behält den abschließenden Zeilenumbruch, `|-` schneidet ihn ab.
      const indicator = /\n$/.test(text) ? "|" : "|-";
      const pad = " ".repeat(indent || 4);
      return `${indicator}\n${body
        .split("\n")
        .map((line) => (line === "" ? "" : pad + line))
        .join("\n")}`;
    }

    return quoted(text);
  }

  // Schlüssel roh nur, wenn sie eindeutig ein einfacher Name sind; sonst in
  // Anführungszeichen (":", "#", Leerzeichen, "true" … würden die Datei ändern
  // oder unlesbar machen).
  function yamlKey(key) {
    return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) &&
      !/^(true|false|null|yes|no|on|off|y|n)$/i.test(key)
      ? key
      : quoted(key);
  }

  // Zusatzfelder behalten ihren Typ: false bleibt false und wird nicht "false".
  // Liefert null für Texte, Listen und Objekte.
  function typedScalar(value) {
    if (value === null) return "null";
    if (typeof value === "boolean") return String(value);
    if (typeof value === "number") {
      if (Number.isNaN(value)) return ".nan";
      if (!Number.isFinite(value)) return value > 0 ? ".inf" : "-.inf";
      return String(value);
    }
    if (value instanceof Date) return value.toISOString();
    return null;
  }

  // Wert hinter "schlüssel:" oder "-": in derselben Zeile (inline) oder darunter.
  function node(value, indent) {
    const typed = typedScalar(value);
    if (typed !== null) return { inline: typed };
    if (Array.isArray(value)) {
      return value.length ? { lines: sequence(value, indent) } : { inline: "[]" };
    }
    if (typeof value === "object") {
      const lines = mapping(value, indent);
      return lines.length ? { lines } : { inline: "{}" };
    }
    return { inline: scalar(value, indent) };
  }

  function mapping(object, indent) {
    if (!object || typeof object !== "object") return [];
    const pad = " ".repeat(indent);
    const out = [];
    for (const [key, value] of Object.entries(object)) {
      if (value === undefined) continue;
      const { inline, lines } = node(value, indent + 2);
      if (lines) out.push(`${pad}${yamlKey(key)}:`, ...lines);
      else out.push(`${pad}${yamlKey(key)}: ${inline}`);
    }
    return out;
  }

  function sequence(array, indent) {
    const pad = " ".repeat(indent);
    const out = [];
    for (const value of array) {
      if (value === undefined) continue;
      const { inline, lines } = node(value, indent + 2);
      if (lines) out.push(`${pad}-`, ...lines);
      else out.push(`${pad}- ${inline}`);
    }
    return out;
  }

  /* ----------------------------------------------------------- Prüfungen */

  // options.plain: Meldungen ohne Dateipfade, IDs und Schlüssel (web-verwaltet;
  // dort pflegt der Editor IDs und Logo-Pfade selbst).
  function validate(model, options) {
    const plain = Boolean(options && options.plain);
    const localLogo = plain ? LOCAL_LOGO_PLAIN : LOCAL_LOGO;
    const notImage = (path) =>
      plain
        ? "Das Logo ist kein Bild im Format SVG, PNG, JPG oder WebP – bitte eine andere Datei hochladen."
        : `Logo „${path}“ ist kein Pfad auf .svg, .png, .jpg oder .webp.`;
    const issues = [];
    const add = (level, where, message, path) => {
      const issue = { level, where, message };
      if (path) issue.path = path;
      issues.push(issue);
    };
    const named = (base, index, name) => {
      const label = str(name).trim();
      return label ? `${base} ${index + 1} „${label}“` : `${base} ${index + 1}`;
    };
    const meta = model.meta || {};

    if (!str(meta.page_title).trim()) {
      add("warn", "Allgemein", "Ohne Seitentitel zeigt die App „LADEGAMS.app“.", "meta.page_title");
    }
    for (const [key, label] of [
      ["datenschutz_url", "Datenschutz-Link"],
      ["impressum_url", "Impressum-Link"]
    ]) {
      const url = str(meta[key]).trim();
      if (url && !/^(https?:\/\/|mailto:)/i.test(url)) {
        add(
          "warn",
          label,
          `Link „${url}“ beginnt nicht mit https://, http:// oder mailto: – die App zeigt ihn nicht an.`,
          `meta.${key}`
        );
      }
    }

    const cardKeys = new Set();
    (model.cards || []).forEach((card, index) => {
      const where = named("Ladekarte", index, card.name);
      const namePath = `cards.${index}.name`;
      const logoPath = `cards.${index}.logo`;
      if (!str(card.name).trim()) add("error", where, "Name fehlt.", namePath);
      if (!str(card.logo).trim()) add("warn", where, "Ohne Logo zeigt die Karte nur den Namen.", logoPath);
      else if (!isLocalPath(card.logo)) add("error", where, localLogo, logoPath);
      else if (!isImagePath(card.logo)) add("warn", where, notImage(card.logo), logoPath);
      if (cardKeys.has(card.key)) {
        add(
          "error",
          where,
          plain ? "Die Karte ist doppelt vorhanden." : `Schlüssel „${card.key}“ ist doppelt.`,
          namePath
        );
      }
      cardKeys.add(card.key);
    });

    const ids = new Set();
    (model.operators || []).forEach((op, index) => {
      const where = named("Ladestation", index, op.name);
      const base = `operators.${index}`;

      if (!str(op.name).trim()) add("error", where, "Name fehlt.", `${base}.name`);

      const id = str(op.id).trim();
      if (!id) add("error", where, "ID fehlt.", `${base}.id`);
      else if (ids.has(id)) add("error", where, `ID „${id}“ ist doppelt.`, `${base}.id`);
      else if (/\s/.test(id)) add("warn", where, "ID enthält Leerzeichen – besser ohne.", `${base}.id`);
      ids.add(id);

      if (str(op.logo).trim() && !isLocalPath(op.logo)) add("error", where, localLogo, `${base}.logo`);
      else if (str(op.logo).trim() && !isImagePath(op.logo)) {
        add("warn", where, notImage(op.logo), `${base}.logo`);
      }

      for (const [slot, label, field] of [
        [op.preferred, "Empfohlene Karte", "preferred.card"],
        [op.fallback, "Alternative", "fallback.card"]
      ]) {
        if (!slot.card) {
          add("warn", where, `${label} ist nicht gesetzt.`, `${base}.${field}`);
        } else if (!(model.cards || []).some((card) => card.key === slot.card)) {
          add("error", where, `${label} verweist auf eine unbekannte Karte.`, `${base}.${field}`);
        }
      }
    });

    if (!(model.operators || []).length) {
      add("error", "Ladestationen", "Mindestens eine Ladestation ist nötig.");
    }

    if (model.extraDropped) {
      add(
        "warn",
        "Zusatzfelder",
        "Unbekannte Zusatzfelder der Datei waren zu groß, zu tief verschachtelt oder " +
          "verwiesen auf sich selbst; sie wurden teilweise weggelassen."
      );
    }

    return issues;
  }

  const LOCAL_LOGO =
    "Logos müssen auf diesem Server liegen (z. B. ./custom_images/logo.png) – " +
    "die App lädt nichts von fremden Servern.";

  const LOCAL_LOGO_PLAIN =
    "Das Logo liegt nicht auf diesem Server – bitte eine Logo-Datei hochladen. " +
    "Die App lädt nichts von fremden Servern.";

  // Relativer Pfad auf diesem Server: kein Schema (https:, data: …), kein //host.
  function isLocalPath(path) {
    const text = str(path).trim();
    return text !== "" && !/^([a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(text) && !text.includes("\\");
  }

  // Neuer Kartenschlüssel, der weder vergeben ist noch in dieser Sitzung schon
  // einmal vergeben war: Sonst zeigten Stationen, die auf eine gelöschte Karte
  // verwiesen, plötzlich auf die neue.
  function newCardKey(model, used) {
    const taken = new Set((model.cards || []).map((card) => card.key));
    for (const key of used || []) taken.add(key);
    let n = (model.cards || []).length + 1;
    while (taken.has(`karte${n}`)) n += 1;
    return `karte${n}`;
  }

  // Neue Stations-ID: "station<n>", frei unter den vorhandenen.
  function newOperatorId(model) {
    const taken = new Set((model.operators || []).map((op) => str(op.id).trim()));
    let n = (model.operators || []).length + 1;
    while (taken.has(`station${n}`)) n += 1;
    return `station${n}`;
  }

  // Leere, doppelte oder Leerzeichen enthaltende IDs ersetzen – für die
  // web-verwaltete Ansicht, in der niemand IDs sieht. Die erste gültige ID
  // bleibt stehen. Ergebnis: Anzahl der geänderten IDs.
  function repairOperatorIds(model) {
    const taken = new Set();
    const bad = [];
    for (const op of model.operators || []) {
      const id = str(op.id).trim();
      if (!id || /\s/.test(id) || taken.has(id)) bad.push(op);
      else taken.add(id);
    }
    for (const op of bad) op.id = uniqueKey(slugify(op.name, "station"), taken);
    return bad.length;
  }

  /* -------------------------------------------------------------- Logos */

  // Genau ein Punkt vor der Endung: editor-api.php lehnt "logo.php.png" ab,
  // weil manche Server solche Namen als PHP ausführen würden.
  function sanitizeFileName(name) {
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
    const clean = base
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/Ä/g, "Ae")
      .replace(/Ö/g, "Oe")
      .replace(/Ü/g, "Ue")
      .replace(/ß/g, "ss")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "")
      .slice(0, 80);
    return (clean || "logo") + ext;
  }

  // Name der hochgeladenen Datei mit der Endung, die zum Inhalt passt
  // (ein PNG namens .jpg wird .png).
  function logoFileName(name, type) {
    const clean = sanitizeFileName(name);
    const dot = clean.lastIndexOf(".");
    const ext = dot > 0 ? clean.slice(dot) : "";
    if (ext === type || (type === ".jpg" && ext === ".jpeg")) return clean;
    return `${dot > 0 ? clean.slice(0, dot).replace(/\./g, "-") : clean}${type}`;
  }

  // Tatsächlicher Bildtyp nach den ersten Bytes – die Endung lügt manchmal
  // (PNG, das .jpg heißt). Der Server prüft dasselbe und lehnt sonst ab.
  function detectImageType(bytes) {
    const starts = (...values) => values.every((value, index) => bytes[index] === value);
    if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return ".png";
    if (starts(0xff, 0xd8, 0xff)) return ".jpg";
    if (
      starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return ".webp";
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 4096));
    if (/<svg[\s>]/i.test(head)) return ".svg";
    return null;
  }

  // Pfade, auf die das Modell verweist, ohne den Eintrag except.
  function logoReferences(model, except) {
    const paths = new Set();
    for (const entry of [...(model.cards || []), ...(model.operators || [])]) {
      if (entry !== except && entry.logo) paths.add(entry.logo);
    }
    return paths;
  }

  // Ein neues Logo bekommt einen Namen, den weder ein anderer Anhang noch ein
  // anderer Eintrag benutzt – sonst zeigten zwei Einträge dasselbe Bild.
  function uniqueLogoPath(model, attached, name, entry) {
    const taken = logoReferences(model, entry);
    for (const path of attached) taken.add(path);
    return freeLogoPath(name, taken, 1);
  }

  // Nächster freier Name nach einem Namenskonflikt auf dem Server: "-2", "-3" …,
  // aber nie einer, den schon ein Eintrag, ein Anhang oder eine Datei auf dem
  // Server (soweit bekannt) hat.
  function nextLogoPath(model, attached, onServer, path) {
    const taken = logoReferences(model);
    for (const other of [...attached, ...(onServer || [])]) taken.add(other);
    taken.add(path);
    return freeLogoPath(path.split("/").pop(), taken, 2);
  }

  function freeLogoPath(name, taken, first) {
    const dot = name.lastIndexOf(".");
    const ext = name.slice(dot);
    if (first === 1 && !taken.has(CARD_LOGO_DIR + name)) return CARD_LOGO_DIR + name;
    const base = name.slice(0, dot).replace(first === 1 ? /$/ : /-\d{1,2}$/, "").slice(0, 76);
    let n = 2;
    while (taken.has(`${CARD_LOGO_DIR}${base}-${n}${ext}`)) n += 1;
    return `${CARD_LOGO_DIR}${base}-${n}${ext}`;
  }

  // Anhang samt allen Verweisen darauf umbenennen. files: Map Pfad → Datei. Das
  // Ziel muss frei sein (nextLogoPath), sonst ginge ein anderer Anhang verloren.
  function renameLogo(model, files, from, to) {
    if (files.has(to) || logoReferences(model).has(to)) {
      throw new Error("Der neue Logo-Name ist schon vergeben.");
    }
    const file = files.get(from);
    files.delete(from);
    files.set(to, file);
    for (const entry of [...model.cards, ...model.operators]) {
      if (entry.logo === from) entry.logo = to;
    }
  }

  // Sagt die Antwort auf "status" sicher, dass es den Endpunkt hier nicht gibt?
  // 404: Datei fehlt; 405/501: reiner Datei-Server; 200 ohne JSON: kein PHP. Alles
  // andere (500, 429, 403, Netzfehler = undefined) lässt die Betriebsart offen (ADR 0012).
  function endpointMissing(status) {
    return status === 404 || status === 405 || status === 501 || (status >= 200 && status < 300);
  }

  function isImagePath(path) {
    return /^[^:]*(\.svg|\.png|\.jpg|\.jpeg|\.webp)$/i.test(str(path).trim());
  }

  /* ---------------------------------------------------------------- ZIP */

  function createZip(files) {
    const entries = files.map((file) => {
      const name = encodeUtf8(file.name);
      const data = typeof file.data === "string" ? encodeUtf8(file.data) : file.data;
      return { name, data, crc: crc32(data) };
    });

    const now = new Date();
    const dosTime =
      (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const dosDate =
      ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    let size = 22;
    for (const entry of entries) {
      size += 30 + entry.name.length + entry.data.length;
      size += 46 + entry.name.length;
    }

    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    let offset = 0;
    const offsets = [];

    for (const entry of entries) {
      offsets.push(offset);
      view.setUint32(offset, 0x04034b50, true); // local file header
      view.setUint16(offset + 4, 20, true); // version
      view.setUint16(offset + 6, 0x0800, true); // UTF-8
      view.setUint16(offset + 8, 0, true); // store
      view.setUint16(offset + 10, dosTime, true);
      view.setUint16(offset + 12, dosDate, true);
      view.setUint32(offset + 14, entry.crc, true);
      view.setUint32(offset + 18, entry.data.length, true);
      view.setUint32(offset + 22, entry.data.length, true);
      view.setUint16(offset + 26, entry.name.length, true);
      view.setUint16(offset + 28, 0, true);
      out.set(entry.name, offset + 30);
      out.set(entry.data, offset + 30 + entry.name.length);
      offset += 30 + entry.name.length + entry.data.length;
    }

    const directoryOffset = offset;

    entries.forEach((entry, index) => {
      view.setUint32(offset, 0x02014b50, true); // central directory
      view.setUint16(offset + 4, 20, true);
      view.setUint16(offset + 6, 20, true);
      view.setUint16(offset + 8, 0x0800, true);
      view.setUint16(offset + 10, 0, true);
      view.setUint16(offset + 12, dosTime, true);
      view.setUint16(offset + 14, dosDate, true);
      view.setUint32(offset + 16, entry.crc, true);
      view.setUint32(offset + 20, entry.data.length, true);
      view.setUint32(offset + 24, entry.data.length, true);
      view.setUint16(offset + 28, entry.name.length, true);
      view.setUint16(offset + 30, 0, true);
      view.setUint16(offset + 32, 0, true);
      view.setUint16(offset + 34, 0, true);
      view.setUint16(offset + 36, 0, true);
      view.setUint32(offset + 38, 0, true);
      view.setUint32(offset + 42, offsets[index], true);
      out.set(entry.name, offset + 46);
      offset += 46 + entry.name.length;
    });

    view.setUint32(offset, 0x06054b50, true); // end of central directory
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, entries.length, true);
    view.setUint16(offset + 10, entries.length, true);
    view.setUint32(offset + 12, offset - directoryOffset, true);
    view.setUint32(offset + 16, directoryOffset, true);
    view.setUint16(offset + 20, 0, true);

    return out;
  }

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
    return Uint8Array.from(Buffer.from(text, "utf8"));
  }

  /* ------------------------------------------------------------- Helfer */

  /* ------------------------------------------------------------------ SVG */

  // Dieselben Positivlisten wie in editor-api.php (scripts/check.js vergleicht
  // sie). Wer ohne PHP als ZIP exportiert, bekommt so dieselben bereinigten
  // Logos wie beim Speichern auf dem Server.
  const SVG_NS = "http://www.w3.org/2000/svg";
  const XLINK_NS = "http://www.w3.org/1999/xlink";
  const XML_NS = "http://www.w3.org/XML/1998/namespace";
  const SVG_MAX_ELEMENTS = 20000;
  const SVG_MAX_DEPTH = 64;

  const SVG_ELEMENTS = [
    "svg", "g", "defs", "title", "desc", "symbol", "use",
    "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
    "text", "tspan", "image", "style",
    "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "marker",
    "filter", "feGaussianBlur", "feOffset", "feFlood", "feComposite", "feMerge",
    "feMergeNode", "feBlend", "feColorMatrix"
  ];

  const SVG_TEXT_ELEMENTS = ["title", "desc", "text", "tspan", "style"];

  const SVG_ATTRIBUTES = [
    "id", "class", "style", "transform", "viewBox", "preserveAspectRatio", "version",
    "x", "y", "width", "height", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
    "fx", "fy", "fr", "d", "points", "pathLength", "dx", "dy", "rotate", "href",
    "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
    "stroke-dashoffset", "opacity", "color", "display", "visibility", "overflow",
    "clip-path", "clip-rule", "mask", "filter", "isolation", "mix-blend-mode",
    "offset", "stop-color", "stop-opacity",
    "gradientUnits", "gradientTransform", "spreadMethod",
    "patternUnits", "patternContentUnits", "patternTransform",
    "clipPathUnits", "maskUnits", "maskContentUnits", "filterUnits", "primitiveUnits",
    "markerWidth", "markerHeight", "markerUnits", "refX", "refY", "orient",
    "marker-start", "marker-mid", "marker-end",
    "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift",
    "letter-spacing", "word-spacing", "text-decoration", "writing-mode",
    "lengthAdjust", "textLength",
    "in", "in2", "result", "stdDeviation", "mode", "operator", "k1", "k2", "k3", "k4",
    "values", "type", "flood-color", "flood-opacity", "color-interpolation-filters",
    "shape-rendering", "image-rendering", "vector-effect"
  ];

  // Leerraum ausgeschrieben statt \s: In JavaScript zählt dazu auch das geschützte
  // Leerzeichen, in PHP nicht – beide Fassungen müssen gleich entscheiden.
  const CSS_FORBIDDEN =
    /@import|@font-face|@namespace|\\|expression[ \t\r\n\f\v]*\(|behavior[ \t\r\n\f\v]*:|-moz-binding|image-set|(?<![\w-])image[ \t\r\n\f\v]*\(|url[ \t\r\n\f\v]*\([ \t\r\n\f\v]*(?!['"]?[ \t\r\n\f\v]*#)/i;

  function cssOk(css) {
    return !CSS_FORBIDDEN.test(css);
  }

  function hrefOk(element, href) {
    const text = href.replace(/^[ \t\r\n\v]+|[ \t\r\n\v]+$/g, "");
    if (text.startsWith("#")) return /^#[A-Za-z_][\w.:-]*$/.test(text);
    return (
      element === "image" &&
      /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/= \t\r\n\f\v]+$/.test(text)
    );
  }

  function xmlEscape(text, attribute) {
    let out = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    if (attribute) out = out.replace(/"/g, "&quot;").replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`);
    return out;
  }

  // Baut aus einem geparsten SVG (DOM-Dokument oder -Element, z. B. von
  // DOMParser) ein neues aus der Positivliste. Liefert { svg, removed } oder
  // wirft einen Error mit dem Grund.
  function sanitizeSvg(doc) {
    const root = doc && (doc.documentElement || doc);
    if (!root || root.localName !== "svg" || (root.namespaceURI !== SVG_NS && root.namespaceURI !== null)) {
      throw new Error("kein SVG");
    }
    const ns = root.namespaceURI;
    const removed = new Set();
    let count = 0;

    function copy(node, depth, isRoot) {
      const name = node.localName;
      if (node.namespaceURI !== ns || !SVG_ELEMENTS.includes(name)) {
        removed.add(node.nodeName);
        return "";
      }
      if (++count > SVG_MAX_ELEMENTS || depth > SVG_MAX_DEPTH) {
        throw new Error("zu viele oder zu tief verschachtelte Elemente");
      }

      let out = `<${name}`;
      if (isRoot) out += ` xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}"`;
      const attributes = node.attributes || [];
      for (let i = 0; i < attributes.length; i++) {
        const attribute = attributes[i];
        const attrName = attribute.localName;
        const value = String(attribute.value);
        const attrNs = attribute.namespaceURI || null;

        if (attrNs === XLINK_NS && attrName === "href") {
          if (!hrefOk(name, value)) throw new Error(`verweist auf externe Inhalte (${name} href)`);
          out += ` xlink:href="${xmlEscape(value, true)}"`;
          continue;
        }
        if (attrNs === XML_NS && attrName === "space") {
          out += ` xml:space="${value === "preserve" ? "preserve" : "default"}"`;
          continue;
        }
        if (attrNs !== null || !SVG_ATTRIBUTES.includes(attrName)) {
          // Namensraum-Deklarationen (xmlns, xmlns:x) schreibt der Neuaufbau selbst.
          if (attribute.name !== "xmlns" && !String(attribute.name).startsWith("xmlns:")) {
            removed.add(`@${attribute.name}`);
          }
          continue;
        }
        if (attrName === "href") {
          if (!hrefOk(name, value)) throw new Error(`verweist auf externe Inhalte (${name} href)`);
        } else if (!cssOk(value)) {
          throw new Error(`verweist auf externe Inhalte (${attrName})`);
        }
        out += ` ${attrName}="${xmlEscape(value, true)}"`;
      }

      let inner = "";
      const children = node.childNodes || [];
      const isText = (child) => child.nodeType === 3 || child.nodeType === 4;
      // Ein Stylesheet als Ganzes prüfen: Kommentare, CDATA und entfernte Elemente
      // teilen den Text, und erst zusammengesetzt entstünde "@import" oder "url(".
      if (name === "style" && !cssOk(Array.from(children).filter(isText).map((c) => c.data).join(""))) {
        throw new Error("Stylesheet mit Verweisen nach außen");
      }
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType === 1) {
          inner += copy(child, depth + 1, false);
        } else if (isText(child) && SVG_TEXT_ELEMENTS.includes(name)) {
          inner += xmlEscape(child.data, false);
        }
      }
      return inner === "" ? `${out}/>` : `${out}>${inner}</${name}>`;
    }

    const svg = `<?xml version="1.0" encoding="UTF-8"?>\n${copy(root, 0, true)}\n`;
    return { svg, removed: [...removed].sort() };
  }

  // Vorprüfung des Rohtexts wie auf dem Server: keine externen oder
  // verschachtelten Entities (die Browser würden sie nicht laden, aber eine
  // Datei, die so etwas enthält, ist kein normales Logo).
  function svgTextProblem(text) {
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return "enthält Steuerzeichen";
    const doctypes = (text.match(/<!DOCTYPE/gi) || []).length;
    if (doctypes > 1) return "mehrere DOCTYPE";
    const entities = text.match(/<!ENTITY[^>]*>/gi) || [];
    if (entities.length > 50) return "zu viele Entities";
    for (const entity of entities) {
      if (/\bSYSTEM\b|\bPUBLIC\b|%|&|</i.test(entity.slice(8))) {
        return "DOCTYPE mit externen oder verschachtelten Entities";
      }
    }
    return null;
  }

  function str(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function omitKeys(object, keys) {
    const result = {};
    for (const [key, value] of Object.entries(object || {})) {
      if (!keys.includes(key)) result[key] = value;
    }
    return result;
  }

  return {
    CARD_LOGO_DIR,
    toModel,
    emptyModel,
    toYaml,
    validate,
    createZip,
    slugify,
    isImagePath,
    isLocalPath,
    logoFileName,
    detectImageType,
    logoReferences,
    uniqueLogoPath,
    nextLogoPath,
    renameLogo,
    endpointMissing,
    newCardKey,
    newOperatorId,
    repairOperatorIds,
    sanitizeSvg,
    svgTextProblem,
    SVG_ELEMENTS,
    SVG_ATTRIBUTES,
    SVG_TEXT_ELEMENTS
  };
});
