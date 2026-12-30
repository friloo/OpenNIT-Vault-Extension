<p align="center">
  <img src="extension/icon128.png" width="88" alt="OpenNIT Vault">
</p>

<h1 align="center">OpenNIT Vault – Browser-Erweiterung</h1>

<p align="center">
  Passwort-Manager-Erweiterung für <a href="https://github.com/friloo/OpenNIT">OpenNIT</a> –
  Autofill für Benutzer-, Passwort- und 2FA-Felder direkt im Browser.
</p>

---

## Was ist das?

**OpenNIT Vault** ist die Browser-Erweiterung zum Passwort-Tresor von OpenNIT. Sie verbindet sich mit
deiner selbst gehosteten OpenNIT-Instanz und bietet:

- 🔎 **Sofortsuche** über alle persönlichen und Team-Tresore
- ⌨️ **Autofill** von Benutzername, Passwort und **2FA/TOTP-Codes** – auch auf mehrstufigen Login-Seiten
- 💡 **Vorschläge direkt im Eingabefeld** (passend zur aufgerufenen Website), bei gesperrtem Tresor mit Hinweis zum Entsperren
- 🛡️ **Abgeschirmt von der Webseite** – Vorschlagsliste, Speichern-Hinweis und Passkey-Dialog laufen in einem eigenen Rahmen der Erweiterung; die Seite sieht weder Titel noch Benutzernamen oder Codes
- 🎯 **Zuordnung über die Domain** nach der Public Suffix List, je Eintrag einstellbar (genauer Host, ganze Domain, nie vorschlagen), mit Warnung vor dem Ausfüllen auf unverschlüsselten Seiten
- 🏢 **Mehrere OpenNIT-Instanzen** nebeneinander, Wechsel im Popup
- 🌍 **Deutsch und Englisch**
- 👆 **Ausfüllen mit einem Klick** im Popup, Zähler am Symbol für die Einträge der geöffneten Seite
- 👁️ **Detailansicht** mit Anzeigen/Kopieren von Zugangsdaten und 2FA-Code mit Countdown
- 🔐 **2FA-Secret hinterlegen** – Base32-Secret oder `otpauth://`-Link beim Anlegen/Bearbeiten eintragen
- 🗝️ **Passkeys aus dem Tresor** – Anmelden und Registrieren mit Passkeys, die in OpenNIT liegen (persönlich oder im Team); der private Schlüssel bleibt auf dem Server
- 💾 **„Passwort speichern / aktualisieren?"** nach dem Anmelden, mit Zielauswahl (Ordner/Team); Titel und Benutzername lassen sich vor dem Speichern anpassen
- 📁 **Ziel beim Anlegen** – Ordner oder Team mit Schreibrecht statt nur persönlicher Tresor
- 🩺 **Passwort-Gesundheit** – schwache und mehrfach verwendete Passwörter sind markiert; Zusatzfelder und Ablaufdatum in der Detailansicht
- ⌨️ **Tastenkürzel** Strg + Umschalt + L füllt die Anmeldung aus
- 👆 **Entsperren mit dem Gerät** – Windows Hello, Touch ID oder Sicherheitsschlüssel statt PIN
- 🎲 **Starkes Passwort** direkt auf Registrierungsseiten, ⭐ Favoriten und „zuletzt verwendet", Kontextmenü zum Einfügen, dunkler Modus auch auf der Seite
- ➕ **Neue Einträge anlegen** inkl. **Passwort-Generator**
- 🔒 **PIN-Sperre** mit demselben PIN wie der Web-Tresor (Dauer frei wählbar, bis „bis Browser schließt")
- ✏️ **Anlegen, Bearbeiten und Löschen** von Einträgen direkt im Popup, samt Ablaufdatum und Zusatzfeldern; Löschen lässt sich rückgängig machen
- 🧹 **Zwischenablage-Auto-Clear** nach dem Kopieren von Geheimnissen
- 📋 **2FA-Code bereitgelegt:** nach dem Ausfüllen landet beim nächsten 2FA-Feld – auch auf einer
  Folgeseite – automatisch ein frischer Code in der Zwischenablage (Strg + V genügt)
- 🖼️ **Favicons** der hinterlegten Seiten (serverseitig gecacht – keine externen Aufrufe)
- 🌙 **Heller & dunkler Modus** (folgt dem System)

<p align="center">
  <img src="store/screenshots/01-uebersicht.png" width="49%">
  <img src="store/screenshots/02-eintrag.png" width="49%">
</p>

## Wie es funktioniert

Die Erweiterung ist ein reiner **Client** zu deiner OpenNIT-Instanz. Sie enthält **keinen** eigenen Server
und **keinen** Remote-Code – alle Skripte sind im Paket enthalten. Kommuniziert wird ausschließlich mit dem
von dir konfigurierten OpenNIT-Server über dessen REST-API (`/api/vault/extension/...`) per **Bearer-Token**.

- Die Anmeldung erfolgt ausschließlich per **SSO** („Mit OpenNIT anmelden"). Die Erweiterung erhält dabei
  ein kurzlebiges, rotierendes Zugriffstoken – ein manuelles Erzeugen von Tokens entfällt.
- Passwörter werden **serverseitig** ver-/entschlüsselt; die Erweiterung fordert das Klartext-Passwort
  eines Eintrags erst **im Moment des Ausfüllens/Kopierens** an – nicht beim Laden der Liste.
- Es findet **keine** Ende-zu-Ende-Entschlüsselung im Browser statt; die Erweiterung speichert keine
  Passwörter dauerhaft (nur Server-URL, Sitzungstoken und Einstellungen in `chrome.storage`).

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · Berechtigungen: [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md)

> **Anmeldung per SSO:** „Mit OpenNIT anmelden" (OAuth 2.0 + PKCE) – Anmeldung wie an OpenNIT
> (lokal + 2FA / M365 / Keycloak), automatische Token-Erneuerung mit Rotation. Einen manuell eingetragenen
> API-Token unterstützt die Erweiterung nicht mehr.

## Installation

### Aus dem Chrome Web Store

[**OpenNIT Vault im Chrome Web Store**](https://chromewebstore.google.com/detail/opennit-vault/fpiehdghpckoggcbhlojajhjhihommob)
öffnen und **„Hinzufügen"** klicken. Anschließend die Erweiterung anheften, Einstellungen öffnen,
**Server-URL** eintragen und **„Mit OpenNIT anmelden"** (SSO). Das OpenNIT-Backend verweist unter
**Admin → Vault-Erweiterung** auf denselben Eintrag.

Die Erweiterung läuft in Chrome, Edge und anderen Chromium-Browsern. Was für Edge und Firefox gilt, steht in
[`docs/BROWSERS.md`](docs/BROWSERS.md).

### Aus dem Quellcode (Entwickler / self-hosted)

1. `chrome://extensions` öffnen, **Entwicklermodus** aktivieren.
2. **„Entpackte Erweiterung laden"** → den Ordner [`extension/`](extension/) auswählen.
3. Erweiterung anheften, Einstellungen öffnen, **Server-URL** eintragen und **„Mit OpenNIT anmelden"** (SSO).

Ausführliche Anleitung: [`docs/INSTALL.md`](docs/INSTALL.md).

## Konfiguration

| Einstellung        | Beschreibung |
|--------------------|--------------|
| **Server-URL**     | Adresse deiner OpenNIT-Instanz, ohne abschließenden Slash (`https://…`). Über „Weitere Instanz hinzufügen" lassen sich mehrere einrichten. |
| **Anmeldung**      | Ausschließlich per **SSO** („Mit OpenNIT anmelden"). |
| **PIN-Sperre**     | 5 Min / 15 Min / 1 Std / bis der Browser geschlossen wird. Nutzt den **Tresor-PIN**. |
| **Zwischenablage** | Nach 30 s automatisch leeren (Standard: an). |
| **2FA bereitlegen** | Frischen 2FA-Code beim nächsten 2FA-Feld in die Zwischenablage legen (Standard: an). |
| **Sprache**        | Wie der Browser, Deutsch oder Englisch. |
| **Abgleich** (je Eintrag, im Popup) | Auf welchen Seiten ein Eintrag vorgeschlagen wird. Gilt nur in diesem Browser. |

## Build / Paketierung

```bash
./build.sh          # erzeugt dist/opennit-vault-<version>.zip aus extension/
```

Ein Versions-Tag (`v2.10.0`) baut das Paket und die Store-Bilder in GitHub Actions und legt beides als
Veröffentlichung ab (`.github/workflows/release.yml`). Der Upload in den Store bleibt ein Handgriff.

## Tests

```bash
npm ci
npx playwright install chromium
npm test            # Syntax, ESLint, Typen, Popup und die echte Erweiterung in Chromium
npm run test:live   # gegen ein echtes OpenNIT (Testinstanz; siehe tests/live.test.js)
```

Was die Tests abdecken, steht in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#tests).

## Sicherheit & Datenschutz

- Kein Remote-Code, keine Telemetrie, keine Drittanbieter-Server.
- Datenfluss ausschließlich Browser ⇄ deine OpenNIT-Instanz.
- Datenschutzerklärung: <https://opennit.de/datenschutz-vault>.

Sicherheitslücken bitte **nicht** über öffentliche Issues melden, sondern vertraulich an das OpenNIT-Team.

## Verhältnis zu OpenNIT

Diese Erweiterung ist Teil des OpenNIT-Projekts und wird in diesem Repository entwickelt. OpenNIT selbst
enthält keine Kopie mehr; es stellt die Schnittstelle bereit (`/api/vault/extension/…`) und verweist auf den
Eintrag im Chrome Web Store.

## Lizenz

[GNU AGPL-3.0](LICENSE) – wie OpenNIT.
