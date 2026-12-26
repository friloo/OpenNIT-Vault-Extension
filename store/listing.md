# Chrome Web Store – Eintrag

Vorlagen für den Store-Eintrag. Vor Veröffentlichung die Kontaktadresse im Developer-Konto prüfen.

---

## Name

```
OpenNIT Vault
```

## Kurzbeschreibung (max. 132 Zeichen)

**DE**
```
Passwort-Manager für OpenNIT: Autofill für Passwörter, 2FA-Codes und Passkeys, Suche und PIN-Sperre – aus deiner eigenen Instanz.
```

**EN**
```
Password manager for OpenNIT: autofill for passwords, 2FA codes and passkeys, search and PIN lock — from your own instance.
```

## Ausführliche Beschreibung

**DE**
```
OpenNIT Vault ist die offizielle Browser-Erweiterung zum Passwort-Tresor von OpenNIT – deiner
selbst gehosteten IT-Dokumentation und Asset-Verwaltung.

FUNKTIONEN
• Autofill von Benutzername, Passwort und 2FA-/TOTP-Codes – auch bei mehrstufigen Logins
• Passkeys aus dem Tresor: anmelden und registrieren, persönlich oder im Team; der private Schlüssel bleibt auf deinem Server
• Vorschläge direkt im Eingabefeld, passend zur aufgerufenen Website
• Ausfüllen mit einem Klick im Popup, Zähler am Symbol für die Einträge der geöffneten Seite
• „Passwort speichern?" und „Passwort aktualisieren?" nach dem Anmelden, mit Ablage in Ordner oder Team
• Starkes Passwort direkt auf Registrierungsseiten erzeugen
• Sofortsuche über persönliche und Team-Tresore, Favoriten und zuletzt verwendete Einträge
• Detailansicht: Zugangsdaten anzeigen/kopieren, 2FA-Code mit Countdown, Zusatzfelder, Ablaufdatum
• Hinweis auf schwache und mehrfach verwendete Passwörter
• PIN-Sperre mit demselben PIN wie dein Web-Tresor, auf Wunsch entsperren mit Windows Hello oder Touch ID
• Tastenkürzel zum Ausfüllen, Kontextmenü zum Einfügen
• Zwischenablage wird nach dem Kopieren automatisch geleert
• Mehrere OpenNIT-Instanzen nebeneinander, etwa die eigene und die eines Kunden
• Je Eintrag einstellbar, auf welchen Seiten er vorgeschlagen wird; Warnung auf unverschlüsselten Seiten
• Heller und dunkler Modus, Deutsch und Englisch

SICHERHEIT & DATENSCHUTZ
• Kein Remote-Code, keine Telemetrie, keine Drittanbieter-Server
• Datenfluss ausschließlich zwischen Browser und deiner OpenNIT-Instanz
• Passwörter werden erst im Moment der Nutzung abgerufen und nicht dauerhaft gespeichert

EINRICHTUNG
Server-URL eintragen, auf „Mit OpenNIT anmelden" klicken und den Zugriff bestätigen – fertig.

OpenNIT Vault benötigt eine laufende OpenNIT-Instanz.
```

**EN**
```
OpenNIT Vault is the official browser extension for the OpenNIT password vault — your self-hosted
IT documentation and asset management platform.

FEATURES
• Autofill for username, password and 2FA/TOTP codes, incl. multi-step logins
• Passkeys from your vault: sign in and register, personal or shared with a team; the private key never leaves your server
• In-field suggestions matching the current website
• One-click fill from the popup, toolbar badge with the number of entries for the current page
• "Save password?" and "Update password?" after signing in, with a choice of folder or team
• Generate a strong password right on sign-up pages
• Instant search across personal and team vaults, favourites and recently used entries
• Detail view: reveal/copy credentials, 2FA code with countdown, custom fields, expiry date
• Flags weak and reused passwords
• PIN lock using the same PIN as your web vault, optionally unlock with Windows Hello or Touch ID
• Keyboard shortcut to fill, context menu to insert
• Clipboard is cleared automatically after copying
• Several OpenNIT instances side by side, for example your own and a customer's
• Per-entry control over the sites an entry is suggested on; warning on unencrypted pages
• Light and dark mode, German and English

SECURITY & PRIVACY
• No remote code, no telemetry, no third-party servers
• Data flows only between your browser and your OpenNIT instance
• Passwords are fetched only at the moment of use and never stored permanently

SETUP
Enter your server URL, click "Sign in with OpenNIT" and approve access — done.

OpenNIT Vault requires a running OpenNIT instance.
```

## Kategorie

`Produktivität` (Productivity)

## Sprache(n)

Deutsch (primär), Englisch

## Assets

| Asset | Größe | Datei |
|-------|-------|-------|
| Store-Icon | 128×128 | `../extension/icon128.png` |
| Screenshots | 1280×800 | `screenshots/01–05*.png` |
| Kleine Werbekachel | 440×280 | `promo-440x280.png` |
| Laufband-Kachel | 1400×560 | `marquee-1400x560.png` |

Alle Bilder erzeugt `node tools/make_store_images.js` aus der echten Erweiterung mit Beispieldaten.

## Datenschutz-Angaben (Data usage im Dashboard)

- Erhobene Datentypen: **Authentifizierungsinformationen** (Sitzungstoken), **Website-Inhalte** nur für
  Autofill. Sie gehen ausschließlich an die eigene OpenNIT-Instanz, und nur in drei Fällen: beim Speichern
  einer Anmeldung, zum Vergleich eines geänderten Passworts bei einem schon benutzten Eintrag, und der Name
  einer Seite, die nach einem Passkey fragt, wenn im Tresor Passkeys liegen.
- Nicht verkauft/weitergegeben. Nicht für Werbung/Bonität genutzt.
- Verschlüsselte Übertragung (HTTPS).
- **Datenschutzerklärung-URL:** <https://opennit.de/datenschutz-vault> (englisch: <https://opennit.de/en/datenschutz-vault>)

## Pflichtangaben vor Einreichung

- [ ] Datenschutzerklärung-URL im Dashboard eingetragen (siehe oben)
- [ ] Kontakt-E-Mail im Developer-Konto verifiziert
- [ ] Berechtigungen begründet (siehe `../docs/PERMISSIONS.md`)
- [ ] Single-Purpose-Beschreibung angegeben
- [ ] Screenshots hochgeladen
