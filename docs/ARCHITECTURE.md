# Architektur

## Überblick

Die Erweiterung ist ein **Manifest-V3-Client** ohne eigenen Server. Sie besteht aus vier Kontexten, die
über `chrome.runtime`-Nachrichten kommunizieren:

```
┌───────────────┐   Messages    ┌──────────────────────┐   HTTPS/Bearer   ┌──────────────────┐
│  popup.html   │ ───────────▶  │  background.js       │ ───────────────▶ │  OpenNIT-Server  │
│  popup.js     │ ◀───────────  │  (Service Worker)    │ ◀─────────────── │  /api/vault/...  │
└───────────────┘               │  - Cache (5 Min)     │                  └──────────────────┘
┌───────────────┐   Messages    │  - Lock-Gate         │
│  content.js   │ ───────────▶  │  - Favicon-Cache     │
│ (jede Seite)  │ ◀───────────  │  - Clipboard-Timer   │
└───────────────┘               └──────────┬───────────┘
                                           │ CLIP_WRITE
                                  ┌────────▼─────────┐
                                  │  offscreen.html  │  (Zwischenablage schreiben/leeren)
                                  └──────────────────┘
```

## Komponenten

| Datei | Rolle |
|-------|-------|
| `background.js` | Zentrale Logik: API-Aufrufe, 5-Minuten-Cache, **Lock-Gate**, Favicon-Cache (Data-URLs), Zwischenablage-Timer. Alle Secrets fließen hier durch. |
| `content.js` | Wird auf jeder Seite und in jedem eingebetteten Rahmen ausgeführt (`all_frames`). Erkennt Benutzer-/Passwort-/OTP-Felder (inkl. Shadow-DOM, mehrstufige Logins, segmentierte OTP-Felder), zeigt das Vorschlags-Dropdown und füllt Felder framework-kompatibel (React/Vue/Angular). |
| `popup.html` / `popup.js` | Toolbar-Popup: Liste, Suche, Detailansicht, Anlegen + Generator, PIN-Schirm. |
| `options.html` / `options.js` | Einstellungen: Server-URL, SSO-Anmeldung, PIN-Sperrdauer, Zwischenablage. |
| `offscreen.html` / `offscreen.js` | Minimaldokument, das ausschließlich die Zwischenablage beschreibt bzw. leert (MV3-konform). |
| `urlmatch.js` | Gemeinsame Zuordnung Eintrag ↔ Seite (`VaultUrl`), geladen in allen drei Kontexten – damit Vorschlagsliste und Sicherheitswarnung dieselbe Regel anwenden. |
| `passkey-page.js` | Läuft **im Kontext der Webseite** (`world: MAIN`, `document_start`): überschreibt `navigator.credentials.create/get` für Public-Key-Credentials und reicht Anfragen per `postMessage` an die Brücke. Sieht nie Schlüsselmaterial, nur Signaturen und öffentliche Daten. |
| `passkey-bridge.js` | Isolierte Welt, `document_start`: prüft die Relying Party gegen die Seitenadresse, holt Passkeys vom Worker, zeigt Auswahl-/Speichern-Dialog (Shadow DOM) und beantwortet das Seitenskript. Für die Autofill-Variante (`mediation: conditional`) stellt es die Passkeys der Vorschlagsliste in `content.js` bereit. |
| `theme.css` | Einzige Quelle für Farben und Grundformen der Erweiterungsseiten (Popup, Einstellungen, Entsperr-Fenster), hell und dunkel. |
| `theme.js` / `brand.js` | Dieselben Farben (`VaultTheme`) und das OpenNIT-Logo als kleine Daten-URLs (`VaultBrand`) für die Elemente auf der Webseite. Inhaltsskripte können weder ein Stylesheet noch Bilder der Erweiterung laden, ohne sie über `web_accessible_resources` für jede Seite erkennbar zu machen. `brand.js` und die Symbole erzeugt `tools/make_brand_assets.py` aus dem OpenNIT-Logo. |
| `generator.js` | Passwortgenerator (`VaultGen`), geladen im Popup und als Content-Script – damit „Starkes Passwort erzeugen" auf der Seite und der Generator im Popup dieselben Regeln nutzen. |
| `unlock.html` / `unlock.js` | Eigenes kleines Fenster für die Geräte-Entsperrung: WebAuthn braucht ein normales Erweiterungsfenster, kein Toolbar-Popup. Chrome verwendet dabei den vollständigen Origin `chrome-extension://…` als Relying-Party-ID; der Server prüft gegen diesen Hash. |

## Nachrichten (Auszug)

| Typ | Von → Nach | Zweck |
|-----|-----------|-------|
| `CHECK_STATUS` | popup/options/bridge → bg | Token prüfen, App-Name/User, `pin_enabled` |
| `GET_LABEL` | content → bg | Name der Instanz für den Kopf der Vorschlagsliste, aus dem Sitzungsspeicher; höchstens eine Serveranfrage je Lebensdauer des Workers |
| `GET_LOCK` / `DO_UNLOCK` / `LOCK_NOW` | popup → bg | PIN-Sperre abfragen/entsperren/sperren |
| `GET_ENTRIES` / `GET_MATCHING_ENTRIES` | popup/content → bg | Einträge (alle / passend zur URL). Für Anfragen aus Seiten zählt die vom Browser gemeldete Adresse des Rahmens (`sender.url`). Gesperrt enthält die Antwort `known`: gibt es für die Adresse einen Eintrag (`true`/`false`, `null` ohne Wissen aus dieser Sitzung) |
| `GET_PASSWORD` / `GET_TOTP` | popup/content → bg | Secret **on demand**. Eine Seite erhält ein Passwort nur, wenn der Eintrag zu ihrer Adresse gehört. Den 2FA-Code bekommt sie außerdem, wenn der Eintrag für ihren Tab vorgemerkt ist; ein eingebetteter Rahmen nur für eigene Einträge |
| `ARM_TOTP` / `GET_ARMED_TOTP` | popup/content → bg | Eintrag mit 2FA nach dem Ausfüllen für den Tab vormerken (`armedTotp` im Sitzungsspeicher, 5 Min) bzw. den Code für ein 2FA-Feld abholen, das erst im nächsten Schritt erscheint. Eine Seite merkt nur eigene Einträge für ihren eigenen Tab vor; aus einem Rahmen vorgemerkt, bekommt die umgebende Seite den Code nicht |
| `CREATE_ENTRY` / `UPDATE_ENTRY` / `DELETE_ENTRY` | popup → bg | Eintrag anlegen / ändern / löschen (in den Papierkorb) |
| `RESTORE_ENTRY` | popup → bg | Eben gelöschten Eintrag zurückholen („Rückgängig", Server ≥ 4) |
| `OPEN_POPUP` | content → bg | Popup öffnen (Klick auf „Tresor gesperrt" in der Vorschlagsliste); lässt der Browser das nicht zu, öffnet sich `popup.html?window=1` als Fenster |
| `VAULT_UNLOCKED` | bg → content | Der Tresor wurde entsperrt: Vorschläge im fokussierten Anmeldefeld neu laden |
| `SET_PENDING_FILL` / `TAKE_PENDING_FILL` | content → bg | Passwort für den zweiten Login-Schritt hinterlegen bzw. abholen (nur im Speicher, je Tab und Rahmen; ein eingebetteter Rahmen bekommt ihn nur zurück, solange er auf demselben Host bleibt) |
| `GET_FAVICON` | popup/content → bg | Favicon als Data-URL (serverseitig gecacht) |
| `VAULT_FILL` | popup/bg → content | Aktives Tab-Formular ausfüllen. Trägt die Adressen des Eintrags (`urls`): Die Hauptseite füllt immer aus, ein eingebetteter Rahmen nur, wenn seine eigene Adresse dazu passt |
| `SCHEDULE_CLIP_CLEAR` | popup/content → bg | Zwischenablage-Leerung planen |
| `CLIP_WRITE` | content → bg | In die Zwischenablage schreiben, wenn die Seite selbst keinen Zugriff bekommt |
| `GET_API_VERSION` / `GET_TARGETS` / `GET_HEALTH` | popup/content → bg | Serverstand; Ziele (Ordner/Teams); Passwort-Gesundheit (5 Min gecacht) |
| `GET_FIELDS` / `GET_ENTRY_PASSKEYS` | popup → bg | Zusatzfelder bzw. Passkeys eines Eintrags **on demand** |
| `PASSKEYS_FOR_RP` / `PASSKEY_CREATE` / `PASSKEY_ASSERT` / `PASSKEY_DELETE` | bridge/popup → bg | Passkeys je Relying Party; anlegen; Anmeldung signieren lassen; löschen. Die Seite liefert nur die Challenge: Die Client-Daten samt Herkunft baut der Worker aus `sender.url`, nur ihr Hash geht zum Server. Relying Party und Passkey müssen zur Adresse der Seite gehören |
| `SET_PENDING_CAPTURE` / `TAKE_PENDING_CAPTURE` / `CAPTURE_DECISION` | content → bg | Beim Anmelden erfasste Zugangsdaten hinterlegen (`pendingCaptures` im Sitzungsspeicher, je Tab, 90 s – übersteht das Beenden des Workers), bewerten lassen (speichern/aktualisieren/nichts), Entscheidung ausführen. Host und Adresse stammen aus `sender.url`; ausgeführt wird nur das Angebot, das der Worker selbst gemacht hat |
| `TOGGLE_FAVORITE` | popup → bg | Favorit umschalten (Server ≥ 3) |
| `DEVICE_KEYS` / `DEVICE_KEY_BEGIN` / `DEVICE_KEY_COMPLETE` / `DEVICE_KEY_DELETE` | options → bg | Geräteschlüssel (WebAuthn) auflisten, registrieren (Challenge → `navigator.credentials.create` in der Optionsseite → Attestierung zum Server), entfernen |
| `OPEN_UNLOCK_WINDOW` / `UNLOCK_DEVICE_BEGIN` / `UNLOCK_DEVICE` | popup/unlock → bg | Entsperr-Fenster (`unlock.html`) öffnen; Challenge holen; Signatur des Geräts zum Server, der das Entsperr-Fenster setzt |
| `VAULT_INSERT` | bg → content | Kontextmenü: Wert in das aktive Feld einfügen (sonst Zwischenablage) |

## Zähler am Symbol

Der Service-Worker setzt je Tab die Zahl der Einträge, die zur Adresse des Tabs passen (`chrome.action.setBadgeText`).
Erneuert wird beim Laden und Wechseln eines Tabs sowie für alle Tabs, wenn sich der Stand ändert (sperren,
entsperren, Eintrag geschrieben, Einstellung umgeschaltet). Gesperrt oder abgeschaltet (`showBadge` in
`chrome.storage.local`) bleibt das Symbol leer; es wird dann nichts vom Server abgerufen.

## Server-API (in OpenNIT)

Alle Endpunkte unter `/api/vault/extension/` mit `Authorization: Bearer <token>`:

- `GET  /status` – zusätzlich `api_version` (Stand der Schnittstelle; neue Funktionen ab 2, zuletzt 4)
- `GET  /entries` – Liste (Titel, Benutzer, URL, Notizen, `has_totp`, `favicon_domain`, `has_favicon`, `can_write`,
  `folder_id`/`folder_name`, `expires_at`, `updated_at`, `field_count`, `passkey_count`)
- `GET  /entries/health` – je Eintrag `weak` / `reused` (serverseitig bewertet, keine Passwörter in der Antwort)
- `GET  /targets` – persönliche Ordner sowie Teams mit Schreibrecht und deren Ordner
- `GET  /entries/{id}/fields` – Zusatzfelder (geheime Felder im Audit-Log)
- `POST /entries/{id}/password/check` – stimmt ein Passwort mit dem gespeicherten überein? (nur `match`, kein Klartext)
- `POST /entries/{id}/favorite` – Favorit umschalten; `GET /entries` liefert `favorite` und `last_used_at` (Server ≥ 3)
- `GET /device-keys` · `POST /device-keys/register/begin|complete` · `POST /device-keys/{id}/delete` – Geräteschlüssel
  für das Entsperren (Registrieren nur entsperrt); `POST /unlock/device/begin` · `POST /unlock/device` – Entsperren per
  Signatur, gleiches Fenster wie beim PIN
- `GET  /passkeys?rp_id=` · `POST /passkeys` · `POST /passkeys/{id}/assert` · `POST /passkeys/{id}/delete` · `GET /entries/{id}/passkeys`
  – Passkeys: Der Server erzeugt das Schlüsselpaar und signiert (`authData || clientDataHash`, ES256, Zähler 0,
  Attestierung `none`); der private Schlüssel bleibt verschlüsselt im Eintragskontext (VMK/TVK)
- `GET  /entries/{id}/password` – Passwort (protokolliert im Audit-Log)
- `GET  /entries/{id}/totp` – aktueller TOTP-Code + Restsekunden
- `GET  /entries/{id}/favicon?fetch=1` – gecachtes Favicon (bei Bedarf serverseitig geholt)
- `POST /entries` – neuen Eintrag anlegen (optional `totp`: Base32 oder `otpauth://`-Link; `team_id`/`folder_id` als Ziel;
  `url` mehrzeilig, eine Adresse je Zeile; ab Server 4 `expires_at` als `JJJJ-MM-TT` und `fields` als
  JSON-Liste `[{name, value, is_secret}]`)
- `POST /entries/{id}` – Eintrag ändern (leeres Passwortfeld = unverändert; `totp` setzt ein neues
  2FA-Secret, `totp_clear=1` entfernt es, ohne beides bleibt es erhalten; der Ordner bleibt ohne `folder_id`.
  Ab Server 4: `expires_at` setzt das Ablaufdatum, leer entfernt es, fehlend bleibt es; `fields` ersetzt die
  Zusatzfelder, fehlend bleiben sie)
- `POST /entries/{id}/delete` – Eintrag löschen (Papierkorb)
- `POST /entries/{id}/restore` – Eintrag aus dem Papierkorb zurückholen (Server ≥ 4)
- `GET  /status` – Token gültig? + `pin_enabled` / `pin_lock_secs`
- `POST /unlock` – Tresor-PIN verifizieren + serverseitiges Entsperr-Fenster für den Token setzen
- `POST /lock` – Token sofort wieder sperren (Entsperr-Fenster zurücksetzen)
- `GET  /oauth/authorize` · `POST /oauth/authorize` – SSO-Anmeldung/Zustimmung (Session, PKCE)
- `POST /oauth/token` – Authorization-Code- bzw. Refresh-Grant (öffentlich, PKCE) → Access/Refresh
- `POST /oauth/revoke` – Refresh-Kette widerrufen (Logout)

Details zum SSO-Flow: [`SSO-PLAN.md`](SSO-PLAN.md). Die Erweiterung nutzt SSO über `chrome.identity`;
Access-Tokens werden im Hintergrund still per Refresh (mit Rotation) erneuert.

## Passkeys

```
Webseite ──navigator.credentials.get()──▶ passkey-page.js (MAIN)
                                              │ postMessage {rpId, allowCredentials, clientDataHash}
                                              ▼
                                        passkey-bridge.js (isoliert) ── prüft rpId gegen location.hostname
                                              │ PASSKEYS_FOR_RP / PASSKEY_ASSERT
                                              ▼
                                        background.js ──Bearer──▶ Server: signiert authData‖clientDataHash
                                              ▼
                                        Seite erhält PublicKeyCredential (authenticatorData, signature, userHandle)
```

Die Relying Party wird **in der isolierten Welt** gegen die echte Seitenadresse geprüft (gleiche Domain oder
übergeordnete), nicht aus der Nachricht der Seite übernommen. Findet sich kein Passkey im Tresor, läuft der
native Browser-Dialog; jeder Dialog bietet „Browser verwenden" an. Registrierung (`create`) legt den Passkey an
einem bestehenden oder neuen Eintrag ab; `excludeCredentials` mit einem Tresor-Passkey ergibt `InvalidStateError`.

## Lock-Gate (serverseitig erzwungen)

Ist für den Nutzer ein **Tresor-PIN** aktiv, liefern die Server-Endpunkte für Einträge/Passwort/TOTP
erst nach frischer PIN-Entsperrung Daten (`unlocked_until` pro Token) und antworten sonst mit **HTTP 423**.
Der Client spiegelt den Zustand nur (PIN-Schirm) – die eigentliche Durchsetzung liegt im Server, damit ein
**gestohlener Token allein wertlos** ist. Der Client hält seinen Entsperr-Status zusätzlich in
`chrome.storage.session` (verfällt beim Schließen des Browsers). Die Einstellung „PIN-Sperre" legt nur die
Fensterdauer fest; „Bis der Browser geschlossen wird" nutzt ein langes Serverfenster + Client-Sitzungsende.

## Elemente auf der Webseite

Vorschlagsliste und 2FA-Hinweis hängen als leere Hülle im Dokument, ihr Inhalt liegt in einem **geschlossenen
Shadow-DOM**. Skripte der Seite sehen weder Titel noch Benutzernamen oder Codes und können keine Zeile ansteuern.

- Eine Zeile reagiert nur auf echte Ereignisse (`event.isTrusted`): linke Maustaste oder Enter nach den
  Pfeiltasten. Dasselbe gilt für die Passkey-Dialoge und den Speichern-Hinweis.
- Nach dem Erscheinen nimmt die Liste 250 ms lang keinen Klick an. Lage und Sichtbarkeit der Hülle stehen
  mit `!important` im Element; macht die Seite sie per Skript unsichtbar, zählt der Klick nicht.
- Diese Maßnahmen erschweren untergeschobene Klicks, schließen sie aber nicht vollständig aus: Eine Seite
  kann die Liste mit eigenen Elementen überdecken. Ausgefüllt wird in jedem Fall nur ein Eintrag, der zur
  Adresse der Seite gehört.

### Anfragen aus Webseiten

Inhaltsskripte laufen im Prozess der Webseite. Der Worker behandelt ihre Nachrichten deshalb nicht als
vertrauenswürdig: `sender.url` und `sender.frameId` setzt der Browser, alles Übrige könnte gefälscht sein.

- Aus Webseiten gilt eine feste Liste erlaubter Nachrichten (`PAGE_MESSAGES` in `background.js`). Ganze
  Liste, Zusatzfelder, Anlegen, Ändern, Löschen, Geräteschlüssel und Statusabfrage sind Popup,
  Einstellungen und Entsperr-Fenster vorbehalten.
- Vorschläge richten sich nach `sender.url`, nicht nach einer genannten Adresse. Die Seite erhält je Eintrag
  nur Titel, Benutzername, Adresse und die Kennzeichen für die Anzeige (`entryForPage`).
- Passwort, 2FA-Code, Favicon, Passkey und Speichern-Hinweis werden jeweils gegen die Adresse des Absenders
  geprüft. Passkeys und der Speichern-Hinweis gibt es nur in der Hauptseite.
- `tests/extension.test.js` stellt solche Anfragen aus der Welt der Inhaltsskripte nach.

### Eingebettete Rahmen

`content.js` läuft in jedem Rahmen, `passkey-bridge.js` nur in der Hauptseite. Ein Rahmen arbeitet
ausschließlich mit Einträgen seiner eigenen Adresse: Vorschläge, Ausfüllen aus dem Popup und über das
Tastenkürzel, hinterlegte Passwörter für den zweiten Schritt und 2FA-Codes. Das neue Passwort
(„Starkes Passwort erzeugen"), der Speichern-Hinweis und Passkeys bleiben der Hauptseite vorbehalten. In sehr
kleinen Rahmen kann die Liste vom Rand des Rahmens abgeschnitten sein.

### Hinweis „Tresor gesperrt"

Nach jedem Lesen der Einträge merkt sich der Worker die Hosts, für die es Einträge gibt (`knownHosts` in
`chrome.storage.session`: nur Arbeitsspeicher, endet mit dem Browser, beim Abmelden gelöscht). Gesperrt
erscheint der Hinweis damit nur auf Seiten mit Eintrag. Ohne dieses Wissen entscheidet das Inhaltsskript
vorsichtig anhand des Formulars. Die Liste enthält keine Titel, Benutzernamen oder Geheimnisse.

## Tests

```bash
npm ci
npx playwright install chromium
npm test
```

| Datei | Prüft |
|-------|-------|
| `tests/popup.test.js` | Popup mit nachgestellten `chrome.*`-Schnittstellen, hell und dunkel: Liste, Ein-Klick-Ausfüllen, Formular, Löschen mit Rückgängig, ältere Serverstände, Ersteinrichtung, fehlende Verbindung. Mit `SHOTS_DIR=<Ordner>` entstehen Bildschirmfotos. |
| `tests/extension.test.js` | Die entpackte Erweiterung in Chromium gegen einen nachgestellten OpenNIT-Server: Schutz der Vorschlagsliste, Prüfung der Absender im Worker, 2FA-Code je Tab, Passkey-Anmeldung, Speichern-Hinweis (auch nach beendetem Worker), Rahmen, Sperrhinweis, Zähler, Einstellungen. |
| `tests/run.js` | Syntax aller Skripte, Manifest, dann beide Tests (`npm test`). |

`.github/workflows/tests.yml` führt `npm test` bei jedem Pull Request und auf `main` aus. `CHROMIUM_PATH`
gibt bei Bedarf ein anderes Chromium vor.

## Sicherheitsprinzipien

- **Kein Remote-Code** – alle Skripte im Paket (MV3-CSP-konform, keine Inline-Skripte).
- **Secrets on demand** – Passwörter/TOTP erst bei Nutzung, nie in der Liste.
- **Kein persistentes Secret** – nur URL, Sitzungstoken, Einstellungen in `chrome.storage`. Das Passwort
  für einen mehrstufigen Login liegt ausschließlich im Speicher des Service Workers (je Tab, 30 s).
  Beim Anmelden erfasste Zugangsdaten warten bis zur Entscheidung höchstens 90 s in
  `chrome.storage.session`: nur Arbeitsspeicher, für Webseiten nicht lesbar. Nichts davon erreicht
  `chrome.storage.local`, das auf die Festplatte geschrieben würde.
- **Anmeldung je Server** – die Sitzungstoken gelten für die Adresse, an der sie ausgestellt wurden. Eine
  andere Adresse verwirft sie.
- **Server-seitige Krypto** – Ver-/Entschlüsselung im OpenNIT-Server, nicht im Browser.
