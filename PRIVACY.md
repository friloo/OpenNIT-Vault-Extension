# Datenschutzerklärung – OpenNIT Vault (Browser-Erweiterung)

_Stand: 2026-12-25_

> Kurzfassung: Die Erweiterung sendet Daten **ausschließlich** an die von dir konfigurierte
> OpenNIT-Instanz. Es gibt **keine** Telemetrie, **keine** Analyse-/Tracking-Dienste, **keine**
> Drittanbieter-Server und **keinen** Verkauf oder Weitergabe von Daten.

## 1. Verantwortlicher

Betreiber der Erweiterung ist der Betreiber der jeweiligen **OpenNIT-Instanz**, mit der sich die
Erweiterung verbindet (in der Regel dein Arbeitgeber oder du selbst). Die Erweiterung selbst ist ein
technisches Client-Werkzeug ohne eigenen Server.

## 2. Welche Daten verarbeitet die Erweiterung?

| Datum | Zweck | Speicherort |
|-------|-------|-------------|
| **Server-Adressen** | Adressen der OpenNIT-Instanzen, mit denen du die Erweiterung verbunden hast | lokal (`chrome.storage.local`) |
| **Sitzungstoken** | Authentifizierung gegenüber der jeweiligen Instanz (per SSO ausgestellt), je Instanz getrennt | lokal (`chrome.storage.local`) |
| **Einstellungen** (PIN-Sperrdauer, Zwischenablage-Option, Sprache) | Verhalten der Erweiterung | lokal (`chrome.storage.local`) |
| **Abgleich je Eintrag** (Nummer des Eintrags und gewählte Regel, ohne Titel oder Adresse) | Legt fest, auf welchen Seiten ein Eintrag vorgeschlagen wird | lokal (`chrome.storage.local`), nur in diesem Browser |
| **Hier benutzte Einträge** (Nummer des Eintrags und die Domains, die er dabei nannte) | Nur für solche Einträge wird nach einer Anmeldung geprüft, ob sich das Passwort geändert hat | lokal (`chrome.storage.local`), nur in diesem Browser |
| **Ausstehende Sperren** (Server-Adresse und Zeitpunkt) | Eine Sperre, die den Server nicht erreicht hat, wird nachgeholt | lokal (`chrome.storage.local`), höchstens 12 Stunden |
| **Seiten, für die nie gespeichert werden soll** (Hostnamen) | „Nie für diese Seite" im Speichern-Hinweis | lokal (`chrome.storage.local`) |
| **Entsperr-Status** (samt einem Geheimnis, das die Instanz beim Entsperren ausgibt) | Merkt, ob die PIN-Sperre entsperrt ist; ohne das Geheimnis gilt die Entsperrung am Server nicht | Sitzungsspeicher (`chrome.storage.session`, wird beim Schließen des Browsers gelöscht) |
| **Adressen mit Eintrag** (nur Hostnamen, ohne Titel oder Benutzernamen) | Der Hinweis „Tresor gesperrt" erscheint nur auf Seiten, für die es einen Eintrag gibt | Sitzungsspeicher (`chrome.storage.session`, wird beim Schließen des Browsers und beim Abmelden gelöscht) |
| **Beim Anmelden eingegebene Zugangsdaten** | Angebot „Passwort speichern?" nach einer Anmeldung | Sitzungsspeicher, höchstens 90 Sekunden bis zu deiner Entscheidung; gespeichert wird nur auf deinen Klick, und dann in deiner Instanz |
| **Vormerkung für den 2FA-Code** (Nummer des Eintrags je Tab) | Der Code liegt für den zweiten Anmeldeschritt bereit | Sitzungsspeicher, höchstens 5 Minuten |
| **Tresor-Einträge** (Titel, Benutzername, URL, Notizen, ob 2FA vorhanden) | Anzeige & Suche | flüchtig im Arbeitsspeicher (max. 5 Min zwischengespeichert) |
| **Passwörter / 2FA-Codes** | Autofill & Kopieren | flüchtig, **nur im Moment der Nutzung** vom Server abgerufen; nicht dauerhaft gespeichert |
| **Aktive Tab-Adresse** | Passende Vorschläge zur aufgerufenen Seite | flüchtig, nicht gespeichert; der Abgleich geschieht im Browser. Ausnahme Passkeys, siehe Abschnitt 3 |
| **Ansichten auf der Webseite** (Inhalt von Vorschlagsliste, Speichern-Hinweis und Passkey-Dialog) | Anzeige im Rahmen der Erweiterung | Sitzungsspeicher, höchstens 10 Minuten |

Die Erweiterung erstellt **keine** Nutzungsprofile und führt **kein** Protokoll über besuchte Seiten.

## 3. Datenübermittlung

- Es werden Daten **ausschließlich** an die von dir eingetragene **OpenNIT-Server-URL** übertragen
  (verschlüsselt via HTTPS, sofern deine Instanz HTTPS nutzt).
- Übertragen werden: der Sitzungstoken (zur Authentifizierung) sowie beim Anlegen und Ändern von Einträgen
  die von dir eingegebenen Felder. Welche Einträge zu einer Seite passen, ermittelt die Erweiterung im
  Browser; die Adressen der Seiten, die du besuchst, werden dafür nicht übertragen. Speicherst du eine
  Anmeldung, wird die Adresse dieser Seite Teil des Eintrags.
- **Passkeys:** Liegen in deinem Tresor Passkeys und fragt eine Seite nach einem Passkey, geht der Name
  dieser Seite (die Domain, keine vollständige Adresse) an deine Instanz, weil nur sie weiß, ob es dafür
  einen Passkey gibt. Ohne Passkeys im Tresor wird nichts übertragen.
- **Geändertes Passwort erkennen:** Meldest du dich von Hand an einer Seite an, für die es einen Eintrag
  mit demselben Benutzernamen gibt, und hast du diesen Eintrag in diesem Browser schon einmal benutzt, geht
  das eingegebene Passwort zum Vergleich an deine Instanz. So kann die Erweiterung „Passwort
  aktualisieren?" anbieten. Die Instanz speichert es dabei nicht.
- Bei mehreren Instanzen geht jeder Sitzungstoken nur an die Instanz, die ihn ausgestellt hat.
- Die Liste öffentlicher Domain-Endungen (Public Suffix List) liegt im Paket der Erweiterung. Sie wird
  nicht aus dem Netz nachgeladen.
- Es erfolgt **keine** Übermittlung an Anthropic, Google (außer der Chrome-Sync deines eigenen Browsers,
  falls du ihn aktiviert hast) oder sonstige Dritte.

## 4. Berechtigungen und warum sie nötig sind

Siehe [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md). Kurz:

- **Zugriff auf alle Websites** (`host_permissions: <all_urls>`): nötig, um Login-Felder auf beliebigen
  Seiten zu erkennen und auf Wunsch auszufüllen. Es werden **keine** Seiteninhalte gelesen oder
  übertragen, außer den zum Ausfüllen nötigen Formularfeldern. Diese verlassen den Browser nur in den zwei
  Fällen aus Abschnitt 3: wenn du eine Anmeldung speicherst, und zum Vergleich eines geänderten Passworts.
- **storage**: lokale Speicherung von URL, Sitzungstoken und Einstellungen.
- **alarms / offscreen**: automatisches Leeren der Zwischenablage nach dem Kopieren.

## 5. Zwischenablage

Kopierte Passwörter und 2FA-Codes werden – sofern aktiviert – nach etwa 30 Sekunden automatisch aus der
Zwischenablage entfernt.

## 6. Speicherdauer

- Server-Adressen, Sitzungstoken, Einstellungen und der Abgleich je Eintrag bleiben lokal gespeichert, bis du
  sie änderst, die Instanz entfernst oder die Erweiterung deinstallierst.
- Zwischengespeicherte Einträge werden spätestens nach 5 Minuten bzw. beim Sperren verworfen. Das gilt
  auch für ein Popup, das beim Sperren noch offen ist.
- Passwörter/2FA-Codes werden nicht dauerhaft gespeichert.

## 7. Deine Rechte

Da die eigentliche Datenverarbeitung in deiner OpenNIT-Instanz stattfindet, richten sich Auskunfts-,
Lösch- und Berichtigungsrechte an deren Betreiber. Lokale Daten der Erweiterung entfernst du durch
Deinstallieren der Erweiterung oder „Abmelden" in den Einstellungen.

## 8. Kontakt

Wende dich an den Betreiber deiner OpenNIT-Instanz. Für die Store-Veröffentlichung muss der Publisher hier
eine erreichbare Kontaktadresse ergänzen.

---

# Privacy Policy – OpenNIT Vault (Browser Extension)

> Summary: The extension communicates **only** with the OpenNIT instance you configure. **No** telemetry,
> **no** analytics/tracking, **no** third-party servers, **no** sale or sharing of data.

**Controller.** The operator of the OpenNIT instance you connect to. The extension itself has no server.

**Data processed.** Server URLs, session tokens (kept separately per instance), settings and the per-entry
matching rule (stored locally); unlock state and the host names
that have a vault entry (session storage, cleared when the browser closes); credentials you type when signing
in, held in session storage for at most 90 seconds until you decide whether to save them; vault entry metadata (title, username, URL, notes, whether 2FA exists –
cached in memory for up to 5 minutes); passwords/2FA codes (fetched **only** at the moment of use, never
stored permanently); the active tab URL (to find matching entries – compared inside the browser, not
transmitted).

**Transmission.** Data is sent **only** to your configured OpenNIT server URL over HTTPS. Nothing is sent
to Anthropic, Google or any third party.

**Permissions.** Broad host access is required to detect and fill login fields on arbitrary sites; page
content is not read or transmitted beyond the form fields needed for autofill, which never leave the
browser. See [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md).

**Clipboard.** Copied passwords/2FA codes are cleared automatically after ~30 seconds (if enabled).

**Retention.** Local settings persist until changed or the extension is removed; cached entries expire
within 5 minutes; secrets are never stored persistently.

**Your rights.** Because processing happens in your OpenNIT instance, direct data-subject requests to its
operator. Remove local extension data by uninstalling the extension or signing out in the settings.
