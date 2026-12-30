# Berechtigungen – Begründung

Diese Übersicht erklärt jede angeforderte Berechtigung (auch für die Chrome-Web-Store-Prüfung).

## `host_permissions: ["<all_urls>"]`

**Warum:** Ein Passwort-Manager muss Login-Felder auf **beliebigen** Websites erkennen und auf Wunsch
ausfüllen können. Deshalb ist Zugriff auf alle URLs erforderlich.

**Was dabei gelesen wird:** Anmeldefelder (Benutzer/Passwort/OTP), ihre Beschriftung und die zugehörigen
Schaltflächen. Das geschieht im Browser; andere Seiteninhalte werden weder gespeichert noch übertragen. Es
findet kein Tracking und keine Analyse statt.

**Was den Browser verlässt:** Angaben von einer Webseite gehen nur an die eigene OpenNIT-Instanz, und nur in
diesen Fällen:

- Du speicherst eine Anmeldung oder aktualisierst ihr Passwort: Zugangsdaten und Adresse der Website.
- Du meldest dich von Hand an, und für diese Seite gibt es einen Eintrag mit demselben Benutzernamen, den du
  in diesem Browser schon benutzt hast: das eingegebene Passwort zum Vergleich. Die Instanz speichert es
  dabei nicht.
- Eine Seite fragt nach einem Passkey, und im Tresor liegen Passkeys: die Domain dieser Seite und die Angaben
  der Anmeldung. Beim Anlegen eines Passkeys auch Name der Website und Benutzername.

Alle Einzelheiten stehen in der [Datenschutzerklärung](https://opennit.de/datenschutz-vault).

## `content_scripts` (matches `<all_urls>`)

**Warum:** Die Felderkennung und das Ausfüllen laufen als Inhaltsskripte (`content/fields.js`,
`content/frames.js`, `content/main.js`, `all_frames`). Viele Anmeldeformulare liegen in einem eingebetteten
Rahmen, etwa bei einem zentralen Anmeldedienst; deshalb laufen die Skripte auch dort. Ein Rahmen erhält nur
Einträge seiner eigenen Adresse. Dieselben Skripte erkennen eine abgeschickte Anmeldung für den Hinweis
„Passwort speichern / aktualisieren?".

Die Inhaltsskripte zeigen selbst keine Daten des Tresors an. Sie bestellen beim Hintergrunddienst eine
Ansicht und setzen dafür den Rahmen der Erweiterung in die Seite (siehe `web_accessible_resources`).

**Passkeys:** Zwei weitere Skripte laufen ab `document_start`, damit sie vor dem ersten WebAuthn-Aufruf
der Seite bereitstehen: `passkey-page.js` im Kontext der Seite (`world: MAIN`) überschreibt
`navigator.credentials.create/get` und sieht ausschließlich öffentliche Daten und Signaturen;
`passkey-bridge.js` (isolierte Welt) reicht die Anfrage an den Hintergrunddienst weiter, der die Relying
Party gegen die Adresse der Seite prüft. Beides braucht keine zusätzliche Berechtigung.

## `web_accessible_resources: inpage.html`

**Warum:** Vorschlagsliste, Speichern-Hinweis, Passkey-Dialog und Meldungen erscheinen in einem Rahmen mit
der Herkunft der Erweiterung. So kann die Webseite weder lesen, was dort steht, noch eine Zeile auslösen.
Damit ein Inhaltsskript diesen Rahmen in eine Seite setzen darf, muss die Datei hier genannt sein.

**Eingrenzung:** Es ist genau eine Datei. Mit `use_dynamic_url` wechselt ihre Adresse je Sitzung; über die
feste Kennung der Erweiterung lässt sie sich nicht laden. Der Rahmen zeigt nur etwas, wenn er eine gültige Einmal-Marke des
Hintergrunddienstes einlöst. Stylesheet, Skript und Logo lädt er selbst aus dem Paket; sie stehen nicht in
der Liste.

## `contextMenus`

**Warum:** Der Eintrag „OpenNIT Vault" im Kontextmenü von Eingabefeldern (Benutzername, Passwort oder
2FA-Code einfügen). Die Untermenüs werden je aktivem Tab aus den passenden Einträgen gebildet; Werte werden
erst beim Klick abgerufen.

## `commands` (Tastenkürzel)

Ein Kürzel „Anmeldung ausfüllen" (Standard Strg + Umschalt + L). Keine Berechtigung im Sinne des Stores;
der Nutzer kann es unter `chrome://extensions/shortcuts` ändern oder entfernen.

## `storage`

**Warum:** Lokale Speicherung von Server-Adressen, Anmeldeschlüsseln (per SSO), Einstellungen und dem
Abgleich je Eintrag; kurzlebiger Zugang, Entsperr-Status und andere kurzlebige Angaben in `storage.session`.

## `alarms`

**Warum:** Zeitgesteuertes Leeren der Zwischenablage (~30 s) sowie periodisches Verwerfen des
Einträge-Caches (5 Min).

## `offscreen`

**Warum:** In Manifest V3 hat der Hintergrunddienst keinen DOM-Zugriff. Zum Beschreiben und Leeren der
Zwischenablage wird ein Offscreen-Dokument (Reason `CLIPBOARD`) genutzt – etwa wenn ein
2FA-Code oder ein Benutzername aus der Vorschlagsliste kopiert wird. Das Dokument nimmt nur Nachrichten des
Hintergrunddienstes an, nicht aus Webseiten.

## `clipboardWrite`

**Warum:** Das Offscreen-Dokument hat nie den Fokus und keine Nutzereingabe. Ohne diese Berechtigung
verweigert der Browser dort jedes Schreiben in die Zwischenablage. Gebraucht wird sie für drei Dinge:
den frischen 2FA-Code für den nächsten Anmeldeschritt bereitlegen, einen Wert aus dem Kontextmenü
kopieren, wenn kein Feld den Fokus hat, und die Zwischenablage nach 30 Sekunden wieder leeren. Die
Erweiterung liest die Zwischenablage nie (`clipboardRead` ist nicht angefragt).

**Hinweis des Browsers:** „Daten ändern, die Sie kopieren und einfügen". Kommt die Berechtigung mit
einem Update dazu, hält Chrome die Erweiterung an, bis der Nutzer zustimmt.

**Text für das Formular im Chrome Web Store:**
> Die Erweiterung legt auf Wunsch des Nutzers Zugangsdaten und Einmalcodes (2FA) aus dem eigenen
> OpenNIT-Tresor in die Zwischenablage und leert sie nach 30 Sekunden wieder. Das geschieht im
> Hintergrund über ein Offscreen-Dokument, das ohne diese Berechtigung nicht in die Zwischenablage
> schreiben darf. Die Zwischenablage wird nie gelesen.

## `identity`

**Warum:** Für die **SSO-Anmeldung** (`chrome.identity.launchWebAuthFlow`, OAuth 2.0 + PKCE). Öffnet die
OpenNIT-Login-Seite und empfängt die Weiterleitung an `https://<extension-id>.chromiumapp.org/`. Es wird
**kein** Zugriff auf Google-Konten o. Ä. genommen – nur der Web-Auth-Flow zur konfigurierten OpenNIT-Instanz.

## Bewusst NICHT angefordert

- **`scripting` / `activeTab`** – nicht nötig: Die Inhaltsskripte werden über `content_scripts` geladen,
  das Ausfüllen aus dem Popup läuft über eine Nachricht an das bereits laufende Skript. Der Zugriff auf
  den aktiven Tab ist bereits durch `host_permissions` abgedeckt.

- **`tabs`** – entfällt: Die aktive Tab-Adresse ist bereits über `host_permissions` verfügbar. Dadurch
  erscheint **keine** „Browserverlauf lesen"-Warnung.
- Keine `cookies`, `history`, `webRequest`, `downloads`, `notifications` o. Ä.

## Single-Purpose-Erklärung (für den Store)

> OpenNIT Vault dient einem einzigen Zweck: dem Verwalten und automatischen Ausfüllen von Zugangsdaten
> und 2FA-Codes aus einer selbst gehosteten OpenNIT-Instanz. Alle Berechtigungen dienen ausschließlich
> diesem Zweck.
