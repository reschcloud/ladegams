/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Gemeinsam für App, Info-Seite und Editor: Konfiguration laden, Adressen aus
 * der Konfiguration prüfen, Ladefehler verständlich benennen. Ohne DOM-Zugriffe,
 * damit scripts/check.js die Regeln testen kann.
 */

// Nur absolute Web- und Mail-Links übernehmen; "javascript:" und Ähnliches
// würden sonst beim Antippen im Kontext der App ausgeführt, und ein relativer
// Pfad könnte auf eine Datei dieses Servers zeigen.
function safeLink(value) {
  const text = String(value || "").trim();
  if (!/^(https?:\/\/|mailto:)/i.test(text)) return "";
  try {
    const url = new URL(text, document.baseURI);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : "";
  } catch (err) {
    return "";
  }
}

// Logos nur vom eigenen Server: Die App lädt nichts von Dritten, auch wenn die
// Konfiguration eine fremde Adresse enthält.
function localImage(path) {
  const text = String(path || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text, document.baseURI);
    return url.origin === location.origin ? url.href : "";
  } catch (err) {
    return "";
  }
}

function configError(kind, message) {
  const error = new Error(message);
  error.kind = kind; // "network" | "server" | "content"
  return error;
}

// Manche Server antworten auf fehlende Dateien mit Status 200 und der Startseite
// der App. Nur diese Seite zählt als "nicht vorhanden"; jede andere HTML-Seite
// (Anmeldung, Wartung) ist ein Fehler (ADR 0011). sw.js prüft dasselbe Merkmal.
function isStartPage(html) {
  return /<select\b[^>]*\bid="operatorSelect"/.test(html);
}

// Eigene Konfiguration, sonst das mitgelieferte Beispiel (ADR 0008) – aber nur,
// wenn es die Datei nicht gibt. Bei einem Server- oder Netzfehler wäre das
// Beispiel irreführend. Liefert { text, example }.
async function fetchConfig() {
  const request = async (path) => {
    try {
      const res = await fetch(path, { cache: "no-store" });
      const text = res.ok ? await res.text() : "";
      return { res, text, html: /text\/html/i.test(res.headers.get("Content-Type") || "") };
    } catch (err) {
      throw configError("network", err.message);
    }
  };

  const own = await request("./custom_data.yaml");
  const missing = own.res.status === 404 || (own.res.ok && own.html && isStartPage(own.text));
  if (!missing) {
    if (!own.res.ok) throw configError("server", `HTTP ${own.res.status}`);
    if (own.html) throw configError("server", "HTML-Seite statt der Konfiguration");
    return { text: own.text, example: false };
  }

  const example = await request("./custom_data.example.yaml");
  if (!example.res.ok || example.html) throw configError("server", `HTTP ${example.res.status}`);
  return { text: example.text, example: true };
}

// Laden und einlesen. Ein YAML-Fehler ist etwas anderes als ein Ladefehler.
async function loadConfig() {
  const { text } = await fetchConfig();
  let data;
  try {
    data = jsyaml.load(text);
  } catch (err) {
    throw configError("content", err.message.split("\n")[0]);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw configError("content", "Die Datei enthält keine LADEGAMS-Konfiguration.");
  }
  return data;
}

// Text für Fahrer:innen; die technische Ursache steht getrennt darunter.
function configErrorText(err) {
  const kind = err && err.kind;
  const detail = String((err && err.message) || "");
  if (kind === "network") {
    return {
      text:
        "Keine Verbindung, und auf diesem Gerät sind noch keine Daten gespeichert. " +
        "Bitte bei besserem Empfang erneut versuchen.",
      detail
    };
  }
  if (kind === "server") {
    return {
      text:
        "Die Daten sind gerade nicht erreichbar. Bitte später erneut versuchen oder das " +
        "Fuhrparkmanagement informieren.",
      detail: `custom_data.yaml: ${detail}`
    };
  }
  return {
    text:
      "Die Ladekarten-Daten enthalten einen Fehler und können nicht angezeigt werden. " +
      "Bitte das Fuhrparkmanagement informieren.",
    detail: `custom_data.yaml: ${detail}`
  };
}
