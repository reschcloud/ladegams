/*
 * SPDX-FileCopyrightText: 2026 Michael Resch
 * SPDX-License-Identifier: EUPL-1.2
 */

/*
 * Server-Anbindung des Konfigurations-Editors: Betriebsart, Anmelden, Speichern,
 * Sicherungen und die Umstellung auf Web-Verwaltung. Gegenstück: editor-api.php.
 */

(function () {
  "use strict";

  const E = window.EditorApp;
  if (!E) return; // im fremden Rahmen (editor-core.js)
  const {
    S, L, $, logoFiles, logoStatus, server, esc, download, setBusy, plural, announce,
    focusTokenFor, focusAfterRender, plainView
  } = E;

  /* ------------------------------------------------- Auf dem Server speichern */

  /*
   * Optional: editor-api.php speichert direkt auf dem Server (ADR 0007). Fehlt
   * PHP oder der Endpunkt, bleibt der Bereich ausgeblendet und der Editor
   * arbeitet wie bisher nur mit Downloads.
   */

  const API_URL = "editor-api.php";

  const MODE_NAMES = {
    manual: "Manuell (YAML)",
    web: "Web-verwaltet",
    unknown: "Server antwortet nicht"
  };
  const MODE_SUMMARIES = {
    manual:
      "Manuell (YAML): Konfiguration bearbeiten, als Datei herunterladen und per FTP auf den Server hochladen.",
    web:
      "Web-verwaltet: Nach der Anmeldung wird die Konfiguration direkt auf dem Server gespeichert – mit Sicherungen.",
    unknown: "Die Betriebsart dieser Installation ließ sich nicht feststellen."
  };

  function applyMode() {
    document.querySelectorAll("[data-mode]").forEach((element) => {
      const modes = element.getAttribute("data-mode").split(" ");
      element.classList.toggle("hidden", !modes.includes(S.mode));
    });
    const badge = $("modeBadge");
    badge.textContent = MODE_NAMES[S.mode];
    badge.classList.toggle("ed-mode--web", S.mode === "web");
    $("modeTip").textContent = MODE_TIPS[S.mode];
    $("modeSummary").textContent = MODE_SUMMARIES[S.mode];
    setModeTip(false);
    prepareWebView();
    if (S.model) E.renderAll();
  }

  // Auf schmalen Geräten steht der Serverbereich oben (Anmelden/Speichern),
  // auf Desktop bleibt er in der rechten Spalte. Das DOM wandert mit, damit
  // Lese- und Fokusreihenfolge der sichtbaren Reihenfolge entsprechen.
  const desktopLayout = window.matchMedia("(min-width: 1100px)");
  function placeServerPanel() {
    const panel = $("serverPanel");
    const layout = document.querySelector(".ed-layout");
    const main = document.querySelector(".ed-main");
    const rail = document.querySelector(".ed-rail");
    if (!panel || !layout || !main || !rail) return;
    const focus = focusTokenFor(document.activeElement);
    if (desktopLayout.matches) {
      if (panel.parentElement !== rail) rail.insertBefore(panel, rail.firstChild);
    } else if (panel.parentElement !== layout) {
      layout.insertBefore(panel, main);
    }
    if (focus) focusAfterRender([focus]);
  }
  if (desktopLayout.addEventListener) desktopLayout.addEventListener("change", placeServerPanel);
  else if (desktopLayout.addListener) desktopLayout.addListener(placeServerPanel);

  function prepareWebView() {
    if (S.mode !== "web" || !S.model) return;
    if (L.repairOperatorIds(S.model)) E.markDirty();
    E.checkLogos();
  }

  const MODE_TIPS = {
    manual:
      "Die Konfiguration wird als Datei gepflegt: hier bearbeiten, als ZIP oder YAML " +
      "herunterladen und per FTP auf den Server hochladen. Speichern direkt auf dem " +
      "Server ist aus.",
    web:
      "Dieser Editor speichert direkt auf dem Server – nach der Anmeldung mit dem " +
      "Passwort der Installation, mit Sicherungen. IDs und Dateinamen vergibt der " +
      "Editor selbst. Zurück zu „Manuell“ geht nur über den Server (FTP).",
    unknown:
      "Der Server hat die Abfrage nicht beantwortet. Bis dahin lässt sich nichts speichern; " +
      "eine Sicherungskopie der Änderungen ist möglich."
  };

  function setModeTip(open) {
    $("modeWrap").classList.toggle("is-open", open);
    $("modeBadge").setAttribute("aria-expanded", String(open));
  }

  // Betriebsart-Erklärung: echter Button mit Klick/Tap, Esc und Klick außerhalb.
  $("modeBadge").addEventListener("click", () => {
    setModeTip(!$("modeWrap").classList.contains("is-open"));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !$("modeWrap").classList.contains("is-open")) return;
    setModeTip(false);
    $("modeBadge").focus();
  });
  document.addEventListener("click", (event) => {
    if (!$("modeWrap").classList.contains("is-open") || $("modeWrap").contains(event.target)) return;
    setModeTip(false);
  });
  document.addEventListener("focusin", (event) => {
    if (!$("modeWrap").classList.contains("is-open") || $("modeWrap").contains(event.target)) return;
    setModeTip(false);
  });

  async function api(action, payload) {
    const headers = { "Content-Type": "application/json", "X-Ladegams-Editor": "1" };
    if (server.token) headers["X-Ladegams-Token"] = server.token;

    const res = await fetch(API_URL, {
      method: "POST",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(Object.assign({ action }, payload || {}))
    });

    let body = null;
    try {
      body = await res.json();
    } catch (err) {
      body = null;
    }
    if (!body || typeof body !== "object") {
      const error = new Error("Der Server hat nicht wie erwartet geantwortet.");
      error.status = res.status;
      throw error;
    }
    if (!res.ok || body.ok !== true) {
      const error = new Error(body.error || `HTTP ${res.status}`);
      error.status = res.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  function setupMessage(level, text) {
    const box = $("setupMessage");
    box.className = text ? `ed-issue ed-msg ed-issue--${level}` : "ed-issue ed-msg";
    box.textContent = text || "";
  }

  function manualMessage(level, text) {
    const box = $("manualMessage");
    if (!text) {
      box.className = "ed-issue ed-msg ed-msg--wide";
      box.textContent = "";
      S.manualMessageKind = "";
      return;
    }
    box.className = `ed-issue ed-msg ed-msg--wide ed-issue--${level}`;
    box.textContent = text;
    S.manualMessageKind = level;
  }

  function presentServerError(message, done) {
    const raw = String(message || "Unbekannter Fehler.");
    let text = raw;
    let details = "";
    if (plainView()) {
      const rules = [
        [
          /custom_data\.yaml ist nicht beschreibbar/i,
          "Die Konfiguration kann nicht gespeichert werden, weil der Webserver im Zielordner keine Schreibrechte hat."
        ],
        [
          /custom_images\/ ist nicht beschreibbar/i,
          "Neue Logos können nicht gespeichert werden, weil der Webserver im Logo-Ordner keine Schreibrechte hat."
        ],
        [
          /custom_images\/ ist voll/i,
          "Es können keine weiteren Logos gespeichert werden: Das Logo-Limit des Servers ist erreicht."
        ],
        [
          /custom_images\/ lässt sich nicht anlegen/i,
          "Der Logo-Ordner kann nicht angelegt werden; die Schreibrechte des Webservers fehlen."
        ]
      ];
      for (const [pattern, generic] of rules) {
        if (pattern.test(raw)) {
          text = generic;
          details = raw;
          break;
        }
      }
      // Alles andere mit Datei- oder Ordnernamen nur unter "Technische Details".
      if (!details && /custom_|\.htaccess|\.php\b|\.ya?ml\b|\.tmp-/i.test(raw)) {
        text = "Auf dem Server ist ein Fehler aufgetreten. Bitte die Person informieren, die den Server betreut.";
        details = raw;
      }
    }
    return { text: text + (done ? ` ${done}` : ""), details };
  }

  function serverMessage(level, text, details) {
    // Die Meldung bleibt immer im DOM (Live-Region); leer ist sie nur unsichtbar.
    const box = $("serverMessage");
    S.serverSaveNotice = false;
    if (!text) {
      box.className = "ed-issue ed-msg";
      box.textContent = "";
      return;
    }
    box.className = `ed-issue ed-msg ed-issue--${level}`;
    if (details) {
      box.innerHTML =
        `<span class="ed-msg-text">${esc(text)}</span>` +
        `<details class="ed-tech"><summary>Technische Details für Administrator:innen</summary>` +
        `<p>${esc(details)}</p></details>`;
    } else {
      box.textContent = text;
    }
  }

  function showOnly(id) {
    for (const part of ["loginForm", "serverActions"]) {
      $(part).classList.toggle("hidden", part !== id);
    }
  }

  // Web-Modus: Anmelden, Speichern, Sicherungen.
  function renderServer() {
    if (S.mode !== "web") return;
    const hint = $("serverHint");

    if (!server.https) {
      showOnly(null);
      hint.textContent =
        "Speichern auf dem Server geht nur über HTTPS. Bitte diese Seite über https:// öffnen.";
      return;
    }

    if (!server.configured) {
      showOnly(null);
      hint.innerHTML =
        "Die Zugangsdatei dieser Installation ist beschädigt. Zum Reparieren muss sie über " +
        "den Serverzugang entfernt und neu erzeugt werden." +
        `<details class="ed-tech"><summary>Technische Details für Administrator:innen</summary>` +
        `<p><code>custom_editor.php</code> per FTP löschen, diese Seite neu laden (dann ist die ` +
        `Installation wieder manuell) und unter „Auf Web-Verwaltung umstellen“ eine neue Datei ` +
        `erzeugen und in denselben Ordner wie <code>index.html</code> legen.</p></details>`;
      return;
    }

    if (!server.authenticated) {
      showOnly("loginForm");
      hint.textContent =
        "Mit dem Passwort dieser Installation anmelden. Web-verwaltet bedeutet: Änderungen " +
        "werden direkt auf dem Server gespeichert – mit Sicherungen.";
      return;
    }

    showOnly("serverActions");
    hint.innerHTML =
      "Speichert die Konfiguration und neue Logos direkt auf dem Server. " +
      "Vorhandene Logos werden nie überschrieben; die vorige Fassung bleibt als Sicherung.";
    if (!server.writable) {
      serverMessage(
        "warn",
        "Der Webserver darf in diesem Ordner nicht schreiben. Speichern wird scheitern, " +
          "bis die Schreibrechte angepasst sind."
      );
    }
  }

  // Manueller Modus: der Weg zur Web-Verwaltung (nur mit Zugriff auf den Server).
  function renderSetup() {
    if (S.mode !== "manual") return;
    const hint = $("setupHint");
    const form = $("setupForm");

    if (!server.available) {
      form.classList.add("hidden");
      hint.textContent =
        "Web-Verwaltung braucht PHP auf dem Webserver. Hier läuft kein PHP – die " +
        "Konfiguration wird als Datei gepflegt.";
      return;
    }
    if (!server.https) {
      form.classList.add("hidden");
      hint.textContent = "Die Umstellung geht nur über HTTPS. Bitte diese Seite über https:// öffnen.";
      return;
    }
    form.classList.remove("hidden");
    hint.innerHTML =
      `<ol class="ed-steps">` +
      `<li><strong>Passwort festlegen</strong> – mindestens 16 Zeichen; die Felder unten zeigen ` +
      `sofort, ob Länge und Wiederholung passen.</li>` +
      `<li><strong>Zugangsdatei erzeugen</strong> – der Knopf lädt ` +
      `<code>custom_editor.php</code> herunter.</li>` +
      `<li><strong>Per FTP hochladen</strong> – die Datei in denselben Ordner wie ` +
      `<code>index.html</code> legen und diese Seite neu laden.</li></ol>` +
      `<p>Erst dann ist die Installation web-verwaltet und speichert direkt auf dem Server, ` +
      `mit Sicherungen. Der Umweg über FTP stellt sicher, dass nur umstellen kann, wer Zugriff ` +
      `auf den Server hat. Zurück zur Datei: <code>custom_editor.php</code> löschen oder umbenennen.</p>`;
    updateSetupState();
  }

  function setupState() {
    const password = $("setupPassword").value;
    const repeat = $("setupRepeat").value;
    const chars = [...password].length;
    const bytes = new TextEncoder().encode(password).length;
    if (!password && !repeat) {
      return {
        valid: false,
        text: "Mindestens 16 Zeichen, höchstens 72 Byte; beide Eingaben müssen übereinstimmen."
      };
    }
    if (chars < 16) {
      return {
        valid: false,
        passwordInvalid: true,
        text: `Noch ${16 - chars} ${plural(16 - chars, "Zeichen", "Zeichen")} bis zur Mindestlänge.`
      };
    }
    if (bytes > 72) {
      return {
        valid: false,
        passwordInvalid: true,
        text: "Das Passwort ist zu lang (höchstens 72 Byte – Umlaute zählen doppelt, Emojis vierfach)."
      };
    }
    if (!repeat) {
      return { valid: false, repeatInvalid: true, text: "Bitte das Passwort wiederholen." };
    }
    if (password !== repeat) {
      return {
        valid: false,
        passwordInvalid: true,
        repeatInvalid: true,
        text: "Die Passwörter stimmen nicht überein."
      };
    }
    return { valid: true, text: "Passt: Mindestlänge und Wiederholung stimmen überein." };
  }

  function updateSetupState() {
    const form = $("setupForm");
    if (form.classList.contains("hidden")) return;
    const password = $("setupPassword");
    const repeat = $("setupRepeat");
    const rules = $("setupRules");
    const submit = $("setupSubmit");
    const state = setupState();
    rules.textContent = state.text;
    rules.classList.toggle("ed-note--ok", state.valid);
    password.removeAttribute("aria-invalid");
    repeat.removeAttribute("aria-invalid");
    if (state.passwordInvalid) password.setAttribute("aria-invalid", "true");
    if (state.repeatInvalid) repeat.setAttribute("aria-invalid", "true");
    submit.disabled = !state.valid || Boolean(submit.dataset.idleLabel);
  }

  $("setupPassword").addEventListener("input", updateSetupState);
  $("setupRepeat").addEventListener("input", updateSetupState);
  $("setupShow").addEventListener("click", () => {
    const show = $("setupPassword").type === "password";
    $("setupPassword").type = show ? "text" : "password";
    $("setupRepeat").type = show ? "text" : "password";
    $("setupShow").textContent = show ? "Passwörter ausblenden" : "Passwörter anzeigen";
  });

  async function loadBackups(trigger) {
    if (trigger) setBusy(trigger, true, "Lade …");
    const select = $("backupSelect");
    const message = $("backupMessage");
    const retry = $("backupRetry");
    select.disabled = true;
    $("backupLoad").disabled = true;
    retry.classList.add("hidden");
    message.classList.add("hidden");
    select.innerHTML = `<option value="">Sicherungen werden geladen …</option>`;

    let names = [];
    let error = "";
    try {
      names = (await api("backups")).backups || [];
    } catch (err) {
      error =
        err.status === 401
          ? "Die Anmeldung ist abgelaufen."
          : "Sicherungen konnten nicht geladen werden.";
    }

    if (error) {
      select.innerHTML = `<option value="">Sicherungen konnten nicht geladen werden</option>`;
      message.textContent = error;
      message.classList.remove("hidden");
      retry.classList.remove("hidden");
      if (trigger) setBusy(trigger, false);
      announce(error);
      if (error.startsWith("Die Anmeldung")) expireSession();
      return;
    }

    // Der Server benennt Sicherungen in UTC; angezeigt wird die Ortszeit.
    const label = (name) => {
      const m = /^custom_data-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name);
      if (!m) return name;
      const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
      return `Sicherung vom ${date.toLocaleString("de-DE", {
        dateStyle: "medium",
        timeStyle: "medium"
      })}`;
    };

    select.innerHTML = names.length
      ? names.map((name) => `<option value="${esc(name)}">${esc(label(name))}</option>`).join("")
      : `<option value="">Noch keine Sicherungen</option>`;
    select.disabled = !names.length;
    $("backupLoad").disabled = !names.length;
    if (trigger) setBusy(trigger, false);
  }

  // Klärt Betriebsart und Anmeldung. Liefert false, wenn der Server die Frage nicht
  // beantwortet hat.
  let modeKnown = false;
  async function checkServer() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return false;
    let failure = null;
    try {
      const status = await api("status");
      server.available = true;
      server.configured = status.configured === true;
      server.https = status.https === true;
      server.authenticated = status.authenticated === true;
      server.writable = status.writable !== false;
      server.svg = !(status.limits && status.limits.svg === false);
      if (status.limits && Number.isFinite(status.limits.logoBytes) && status.limits.logoBytes > 0) {
        S.logoMaxBytes = Math.min(S.logoMaxBytes, status.limits.logoBytes);
      }
      server.token = status.token || "";
      S.mode = status.mode === "web" ? "web" : "manual";
      modeKnown = true;
    } catch (err) {
      if (!err.body && L.endpointMissing(err.status)) {
        // Kein PHP oder kein Endpunkt: Der Editor bleibt beim Download.
        server.available = false;
        S.mode = "manual";
        modeKnown = true;
      } else {
        // Störung: eine schon bekannte Betriebsart samt Anmeldung behalten.
        failure = err;
        if (!modeKnown) S.mode = "unknown";
      }
    }
    applyMode();
    renderServer();
    renderSetup();
    E.updateButtons();
    if (failure) showServerFailure(failure);
    if (server.authenticated) loadBackups();
    E.loadServerLogos();
    return !failure;
  }

  function showServerFailure(err) {
    const reason = err.body
      ? presentServerError(err.message)
      : {
          text: err.status
            ? `Der Server meldet einen Fehler (${err.status}).`
            : "Der Server ist nicht erreichbar.",
          details: ""
        };
    if (S.mode === "unknown") {
      $("unknownText").textContent = reason.details || reason.text;
      announce(reason.text);
    } else if (S.mode === "web") {
      serverMessage("error", reason.text, reason.details);
    } else {
      manualMessage("error", reason.text);
    }
  }

  $("unknownRetry").addEventListener("click", async () => {
    const button = $("unknownRetry");
    if (button.dataset.idleLabel) return;
    setBusy(button, true, "Prüfe …");
    const answered = await checkServer();
    setBusy(button, false);
    if (!answered) {
      button.focus();
      return;
    }
    announce(`Betriebsart: ${MODE_NAMES[S.mode]}`);
    // Eigene Änderungen nicht verwerfen; beim Speichern fragt der Editor dann nach.
    if (!S.dirty) await E.loadFromServer();
    focusAfterRender(["#loginPassword", "#serverSave", "#openButton"]);
  });

  function expireSession() {
    server.authenticated = false;
    server.token = "";
    renderServer();
    E.updateButtons();
    serverMessage(
      "warn",
      "Die Anmeldung ist abgelaufen. Bitte neu anmelden – die Änderungen bleiben im Editor."
    );
    announce("Die Anmeldung ist abgelaufen. Bitte neu anmelden.");
    focusAfterRender(["#loginPassword"]);
  }

  function toBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  // Ein Logo hochladen; bei Namenskonflikt auf dem Server mit -2, -3 … erneut.
  async function uploadLogo(path, file, removedParts, warnings) {
    let current = path;
    const busyPaths = new Set(); // auf dem Server vergebene Namen, die hier schon probiert wurden
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const body = await api("logo", {
          name: current.split("/").pop(),
          data: toBase64(file.bytes)
        });
        for (const part of body.removed || []) removedParts.add(part);
        for (const part of file.removed || []) removedParts.add(part);
        if (body.warning) warnings.add(body.warning);
        return current;
      } catch (err) {
        if (err.status !== 409 || !err.body || err.body.reason !== "exists") throw err;
        const next = L.nextLogoPath(S.model, logoFiles.keys(), [...S.serverLogos, ...busyPaths], current);
        busyPaths.add(next);
        L.renameLogo(S.model, logoFiles, current, next);
        current = next;
      }
    }
    throw new Error(`Für das Logo „${file.name}“ ließ sich kein freier Dateiname finden.`);
  }

  // Während des Speicherns nichts bearbeiten: Die Eingaben kämen nicht mehr mit.
  function lockForms(locked) {
    document.querySelector(".ed-main").inert = locked;
  }

  async function saveToServer(force, retried) {
    if (S.saving || E.checkModel().some((issue) => issue.level === "error")) return;

    if (S.serverVersion === null && !force) {
      const ok = window.confirm(
        "Diese Konfiguration wurde nicht vom Server geladen. Die Fassung auf dem Server " +
          "wird ersetzt (sie bleibt als Sicherung erhalten). Fortfahren?"
      );
      if (!ok) return;
      force = true;
    }

    const focusToken = focusTokenFor(document.activeElement);
    S.saving = true;
    lockForms(true);
    E.updateButtons();
    $("serverPanel").setAttribute("aria-busy", "true");
    serverMessage("info", "Speichere …");

    const sent = [];
    const removedParts = new Set();
    const warnings = new Set();
    const adminDetails = [];
    try {
      // Logos einzeln: So bleibt jede Anfrage unter dem PHP-Limit des Servers.
      // Schleife, bis nichts mehr offen ist: Eine gerade noch gelesene Datei kann
      // während des Hochladens dazukommen.
      for (let open = E.attachedLogos(); open.length; open = E.attachedLogos()) {
        const [path, file] = open[0];
        const stored = await uploadLogo(path, file, removedParts, warnings);
        sent.push(stored);
        logoFiles.delete(stored);
        logoStatus.set(stored, "ok");
      }

      const savedChanges = S.changes;
      const yaml = L.toYaml(S.model);
      const problem = E.yamlProblem(yaml);
      if (problem) throw new Error(problem);

      const body = await api("save", { yaml, base: S.serverVersion, force: force === true });
      S.serverVersion = body.version;
      if (body.warning) warnings.add(body.warning);
      // Was nach dem Erzeugen der YAML noch geändert wurde, ist nicht gespeichert.
      S.dirty = S.changes !== savedChanges;
      E.showDirty();
      E.renderAll();

      const time = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      const parts = [
        body.unchanged ? "Keine Änderung – nichts zu speichern." : `Gespeichert um ${time}.`
      ];
      if (sent.length) {
        parts.push(`${sent.length} ${plural(sent.length, "Logo", "Logos")} hochgeladen.`);
      }
      if (S.dirty) parts.push("Seither gibt es weitere, noch nicht gespeicherte Änderungen.");
      if (body.backup) parts.push("Die vorige Fassung liegt als Sicherung bereit.");
      if (removedParts.size) {
        parts.push(`Aus SVG-Logos entfernt (nicht nötig für die Anzeige): ${[...removedParts].join(", ")}.`);
      }
      for (const warning of warnings) {
        if (plainView() && /\.htaccess|custom_/i.test(warning)) {
          if (/custom_backups/i.test(warning)) {
            parts.push("Die Sicherungen sind möglicherweise über das Web abrufbar.");
          } else if (/\.htaccess/i.test(warning)) {
            parts.push(
              "Die Schutzdatei für Logo-Dateien ließ sich nicht anlegen; Logos werden ohne zusätzliche Schutzregeln ausgeliefert."
            );
          } else {
            parts.push("Hinweis des Servers zum Speicherort der Dateien.");
          }
          adminDetails.push(warning);
        } else {
          parts.push(warning);
        }
      }
      serverMessage(
        removedParts.size || warnings.size ? "warn" : "ok",
        parts.join(" "),
        adminDetails.join("\n")
      );
      S.serverSaveNotice = true;
      loadBackups();
      E.loadServerLogos();
      if (sent.length) checkServedLogo(sent[0]);
    } catch (err) {
      E.renderAll(); // hochgeladene Logos und umbenannte Pfade anzeigen
      if (err.status === 401) {
        expireSession();
      } else if (err.status === 403 && err.body && err.body.reason === "token" && !retried) {
        // In einem anderen Fenster neu angemeldet: neues Token holen, einmal wiederholen.
        S.saving = false;
        E.updateButtons();
        await checkServer();
        if (server.authenticated) {
          await saveToServer(force, true);
          return;
        }
        expireSession();
      } else if (err.status === 409 && err.body && "version" in err.body) {
        serverMessage("error", err.message);
        const overwrite = window.confirm(
          "Jemand hat die Konfiguration auf dem Server inzwischen geändert. Trotzdem mit " +
            "dieser Fassung überschreiben? Die andere Fassung bleibt als Sicherung erhalten.\n\n" +
            "Abbrechen: nichts speichern. Tipp: Erst „Als YAML exportieren (Sicherungskopie)“, " +
            "um die eigenen Änderungen zu behalten, dann „Neu vom Server laden“."
        );
        if (overwrite) {
          S.saving = false;
          E.updateButtons();
          await saveToServer(true, retried);
          return;
        }
        serverMessage(
          "error",
          "Nicht gespeichert. Die eigenen Änderungen sind noch im Editor – erst „Als YAML " +
            "exportieren (Sicherungskopie)“ herunterladen, dann „Neu vom Server laden“."
        );
      } else {
        const done = sent.length
          ? `(${sent.length} ${plural(sent.length, "Logo ist", "Logos sind")} schon hochgeladen.)`
          : "";
        const presented = presentServerError(err.message, done);
        serverMessage("error", `Nicht gespeichert: ${presented.text}`, presented.details);
      }
    } finally {
      S.saving = false;
      lockForms(false);
      E.updateButtons();
      $("serverPanel").setAttribute("aria-busy", "false");
      if (focusToken === "#serverSave" || focusToken === "#actionPrimary") {
        focusAfterRender([focusToken]);
      }
    }
  }

  // Liefert der Server ein gerade gespeichertes Logo aus? Ein Fehler 500 heißt
  // meist: Die .htaccess in custom_images/ ist auf diesem Server nicht erlaubt.
  async function checkServedLogo(path) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (res.status >= 500) {
        serverMessage(
          "error",
          `Der Webserver liefert die Logos nicht aus (Fehler ${res.status}). Bitte die Serverkonfiguration prüfen.`,
          `Fehler ${res.status}: Vermutlich erlaubt der Webserver die Datei custom_images/.htaccess nicht – bitte per FTP löschen.`
        );
      }
    } catch (err) {
      /* offline o. Ä.: nichts zu melden */
    }
  }

  $("setupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = $("setupSubmit");
    if (submit.dataset.idleLabel) return;
    const state = setupState();
    if (!state.valid) {
      setupMessage("error", state.text);
      updateSetupState();
      (state.passwordInvalid || !state.repeatInvalid ? $("setupPassword") : $("setupRepeat")).focus();
      return;
    }
    const password = $("setupPassword").value;
    setupMessage("", "");
    setBusy(submit, true, "Erzeuge Datei …");
    try {
      const body = await api("hash", { password });
      download(new Blob([body.file], { type: "application/x-php" }), "custom_editor.php");
      $("setupPassword").value = "";
      $("setupRepeat").value = "";
      setupMessage(
        "ok",
        "Zugangsdatei custom_editor.php wurde heruntergeladen. Per FTP in denselben Ordner wie " +
          "index.html legen und diese Seite neu laden."
      );
      announce("Zugangsdatei heruntergeladen");
    } catch (err) {
      setupMessage("error", err.message);
    } finally {
      setBusy(submit, false);
      updateSetupState();
    }
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = $("loginPassword");
    const submit = $("loginSubmit");
    if (submit.dataset.idleLabel) return;
    setBusy(submit, true, "Melde an …");
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
    try {
      const body = await api("login", { password: field.value });
      field.value = "";
      server.authenticated = true;
      server.token = body.token;
      serverMessage("", "");
      await checkServer();
      announce("Angemeldet");
      focusAfterRender(["#serverSave"]);
    } catch (err) {
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", "serverMessage");
      const presented = presentServerError(err.message);
      serverMessage("error", presented.text, presented.details);
      announce("Anmeldung fehlgeschlagen");
      field.select();
      field.focus();
    } finally {
      setBusy(submit, false);
    }
  });

  $("logoutButton").addEventListener("click", async () => {
    const button = $("logoutButton");
    if (S.saving || button.dataset.idleLabel) return;
    setBusy(button, true, "Melde ab …");
    try {
      await api("logout");
    } catch (err) {
      /* abgelaufen ist auch abgemeldet */
    } finally {
      setBusy(button, false);
    }
    server.authenticated = false;
    server.token = "";
    serverMessage("", "");
    renderServer();
    E.updateButtons();
    E.loadServerLogos(); // leert die Liste
    announce("Abgemeldet");
    focusAfterRender(["#loginPassword"]);
  });

  $("serverSave").addEventListener("click", () => saveToServer(false));

  $("backupRetry").addEventListener("click", () => loadBackups($("backupRetry")));

  $("backupLoad").addEventListener("click", async () => {
    const button = $("backupLoad");
    if (S.saving || button.dataset.idleLabel) return;
    const name = $("backupSelect").value;
    if (!name || !E.confirmDiscard()) return;
    const token = focusTokenFor(document.activeElement);
    setBusy(button, true, "Lade Sicherung …");
    try {
      const body = await api("load", { backup: name });
      if (E.loadText(body.yaml, "Sicherung")) {
        E.markDirty(); // noch nicht wiederhergestellt
        E.updateButtons();
        serverMessage(
          "ok",
          "Sicherung in den Editor geladen. Noch nicht gespeichert – mit „Speichern“ übernehmen."
        );
        announce("Sicherung in den Editor geladen. Noch nicht gespeichert.");
      }
    } catch (err) {
      if (err.status === 401) expireSession();
      else {
        const presented = presentServerError(err.message);
        serverMessage("error", presented.text, presented.details);
      }
    } finally {
      setBusy(button, false);
      E.updateButtons();
      focusAfterRender([token || "#backupLoad"]);
    }
  });

  Object.assign(E, {
    applyMode, placeServerPanel, prepareWebView, api, manualMessage, serverMessage,
    renderSetup, checkServer, saveToServer
  });
})();
