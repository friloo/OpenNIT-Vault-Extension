# Architektur

## Überblick

Die Erweiterung ist ein **Manifest-V3-Client** ohne eigenen Server. Sie besteht aus fünf Kontexten, die
über `chrome.runtime`-Nachrichten miteinander sprechen. Geheimnisse fließen nur durch den
Hintergrunddienst und die Seiten der Erweiterung, nie durch die Webseite.

```
 Seiten der Erweiterung                 Hintergrunddienst                        OpenNIT
┌──────────────────────┐  Nachrichten  ┌──────────────────────────┐  HTTPS     ┌──────────────────┐
│ popup · options ·    │ ────────────▶ │ background.js + bg/*.js  │ ─────────▶ │ /api/vault/      │
│ unlock               │ ◀──────────── │ Nachrichtentabelle       │ ◀───────── │   extension/…    │
└──────────────────────┘               │ Sperre · Einträge ·      │  Bearer    └──────────────────┘
┌──────────────────────┐  Nachrichten  │ Zuordnung · Instanzen    │
│ inpage.html (Rahmen  │ ────────────▶ │ Ansichten für den Rahmen │
│ der Erweiterung)     │ ◀──────────── │                          │
└─────────▲────────────┘               └───────▲──────────┬───────┘
          │ eingebettet (geschlossene Hülle)   │          │ CLIP_WRITE
┌─────────┴────────────┐  nur Marken und       │   ┌──────▼─────────┐
│ Inhaltsskripte in    │  Feldereignisse       │   │ offscreen.html │
│ der Webseite         │ ──────────────────────┘   └────────────────┘
└──────────────────────┘
```

## Komponenten

| Datei | Rolle |
|-------|-------|
| `background.js` | Einstieg des Hintergrunddienstes (Modul): meldet die Ereignisse an und lädt die Module aus `bg/`. |
| `bg/messages.js` | **Nachrichtentabelle.** Jede Nachricht hat einen Eintrag mit ihrer Funktion und der Angabe, ob Webseiten (`page`) oder der Rahmen der Erweiterung (`frame`) sie senden dürfen. Was dort nicht steht oder nicht erlaubt ist, wird abgelehnt. |
| `bg/api.js` | Aufrufe an OpenNIT, Zugangsschlüssel erneuern (ein Vorgang zur Zeit), Serverstand. |
| `bg/instances.js` | Mehrere OpenNIT-Instanzen: Liste, aktive Instanz, Wechsel, Anmelden, Abmelden. |
| `bg/lock.js` | PIN-Sperre und Entsperren mit dem Gerät. |
| `bg/entries.js` | Einträge mit 5-Minuten-Zwischenspeicher, Zuordnung zu Seiten, Abgleich je Eintrag, Passwort, 2FA-Code, Favicon, Schreiben. |
| `bg/fill.js` | Ausfüllen: holt das Passwort und schickt es nur an Rahmen, deren Adresse zum Eintrag passt. |
| `bg/inpage.js` | Ansichten für den Rahmen der Erweiterung (Liste, Speichern-Hinweis, Passkey-Dialog, Meldung) und die Einmal-Marken dazu. |
| `bg/passkeys.js` · `bg/captures.js` · `bg/totp.js` · `bg/clipboard.js` · `bg/ui.js` | Passkeys, Speichern-Hinweis, vorgemerkte 2FA-Codes, Zwischenablage, Zähler am Symbol und Kontextmenü. |
| `bg/store.js` | Dünne Hülle um `chrome.storage` und ein kleiner Ereignisbus zwischen den Modulen. |
| `lib/urlmatch.js` · `lib/psl-data.js` | Zuordnung Eintrag ↔ Seite über die registrierbare Domain. `psl-data.js` ist die Public Suffix List, erzeugt von `tools/update_psl.js`. Beides lädt nur der Hintergrunddienst. |
| `lib/i18n.js` · `lang/en.js` | Sprache der Oberfläche. Die deutschen Texte im Code sind zugleich die Schlüssel; `lang/en.js` enthält die englischen Fassungen. |
| `content/fields.js` | Erkennt Benutzer-, Passwort- und 2FA-Felder (auch im Shadow-DOM, mehrstufige Anmeldungen, geteilte Code-Felder). |
| `content/frames.js` | Setzt den Rahmen der Erweiterung in die Seite: geschlossene Hülle, Lage und Größe, sonst nichts. |
| `content/main.js` | Inhaltsskript in jeder Seite und jedem eingebetteten Rahmen: meldet Felder, füllt aus, erkennt abgeschickte Anmeldungen. Zeigt selbst keine Daten des Tresors an. |
| `inpage.html` · `inpage.js` · `inpage.css` | Der **Rahmen der Erweiterung** in der Webseite: Vorschlagsliste, Speichern-Hinweis, Passkey-Dialoge, Meldungen. Läuft mit der Herkunft der Erweiterung. |
| `popup.html` · `popup.js` · `popup/*.js` | Popup: Liste, Suche, Eintrag, Formular mit Generator, PIN-Schirm, Auswahl der Instanz. |
| `options.html` · `options.js` | Einstellungen: Instanzen, Anmeldung, Sperre, Zwischenablage, Sprache, Geräteschlüssel. |
| `unlock.html` · `unlock.js` | Eigenes kleines Fenster für das Entsperren mit dem Gerät: WebAuthn braucht ein normales Fenster der Erweiterung, kein Popup. |
| `offscreen.html` · `offscreen.js` | Beschreibt und leert die Zwischenablage. Nimmt nur Nachrichten des Hintergrunddienstes an. |
| `passkey-page.js` | Läuft **im Kontext der Webseite** (`world: MAIN`, `document_start`): überschreibt `navigator.credentials.create/get` und reicht Anfragen per `postMessage` an die Brücke. Sieht nie Schlüsselmaterial. |
| `passkey-bridge.js` | Isolierte Welt, `document_start`: reicht Passkey-Anfragen an den Hintergrunddienst weiter und öffnet auf dessen Marke den Dialog im Rahmen der Erweiterung. |
| `generator.js` | Passwortgenerator (`VaultGen`) für Popup und Inhaltsskript. |
| `theme.css` | Einzige Quelle für Farben und Grundformen, hell und dunkel. |
| `_locales/` | Beschreibung und Name des Tastenkürzels für den Browser, deutsch und englisch. |

Der Hintergrunddienst und die Seiten der Erweiterung sind ES-Module. Die Inhaltsskripte sind klassische
Skripte; sie teilen sich je Welt die Namen `VaultFields`, `VaultFrames` und `VaultGen`.

## Nachrichten

Die vollständige Liste steht in `bg/messages.js`. Entscheidend ist, wer senden darf. Den Absender
bestimmt der Browser (`sender.url`, `sender.tab`, `sender.frameId`), nicht der Inhalt der Nachricht:

| Absender | Erkennung | Darf |
|----------|-----------|------|
| Seiten der Erweiterung (Popup, Einstellungen, Entsperr-Fenster) | eigene Herkunft, kein eingebetteter Rahmen | alles |
| Rahmen der Erweiterung in einer Webseite | eigene Herkunft, Pfad `inpage.html` | `INPAGE_HELLO`, `INPAGE_SIZE`, `INPAGE_ACT`, `GET_FAVICON`, `GET_API_VERSION` |
| Inhaltsskripte einer Webseite | Tab gesetzt, fremde Herkunft | `INPAGE_OPEN`, `INPAGE_CLOSE`, `PROBE_REPLY`, `TAKE_PENDING_FILL`, `SET_PENDING_CAPTURE`, `TAKE_PENDING_CAPTURE`, `TOTP_AFTER_FILL`, `TOTP_FOR_FIELD`, `GET_API_VERSION` |

Inhaltsskripte laufen im Prozess der Webseite. Der Hintergrunddienst behandelt ihre Nachrichten deshalb
wie Nachrichten der Seite. Keine der erlaubten Nachrichten liefert Titel, Benutzernamen, Passwörter oder
Signaturen an die Seite zurück. `tests/extension.test.js` hält die beiden Listen fest: Kommt eine Nachricht
dazu, schlägt der Test an.

## Elemente auf der Webseite

Vorschlagsliste, Speichern-Hinweis, Passkey-Dialog und Meldungen (2FA-Code, „gespeichert") zeigt die
Erweiterung in einem **eigenen Rahmen** (`inpage.html`). Der Rahmen hat die Herkunft der Erweiterung. Die
Webseite kann nicht hineinsehen und nicht hineinschreiben, auch nicht über ihr Inhaltsskript.

```
Inhaltsskript            Hintergrunddienst                    Rahmen der Erweiterung
     │  INPAGE_OPEN {list}      │                                     │
     │ ───────────────────────▶ │  sucht Einträge zur Adresse des     │
     │ ◀─────────── {token} ─── │  Absenders, legt eine Ansicht an    │
     │  setzt <iframe src=inpage.html#token> in eine geschlossene Hülle
     │                          │ ◀──────── INPAGE_HELLO {token} ──── │
     │                          │ ─── Inhalt der Ansicht ───────────▶ │  zeigt die Liste
     │                          │ ◀──────── INPAGE_ACT {fill, id} ─── │  echter Klick
     │ ◀── VAULT_FILL {Passwort, token} ── │  nur an den Rahmen der Seite, der die Liste bestellt hat
```

- **Einmal-Marken.** Die Seite erhält nur eine zufällige Marke. Der Inhalt gehört zu Tab und Rahmen des
  Bestellers; eingelöst wird die Marke einmal, vom ersten Rahmen der Erweiterung in diesem Tab. Die Ansichten
  liegen im Sitzungsspeicher und überstehen so das Beenden des Hintergrunddienstes. Nach zehn Minuten verfallen sie.
- **Nicht direkt ladbar.** `inpage.html` ist die einzige Datei unter `web_accessible_resources` und hat
  `use_dynamic_url`: Die Adresse wechselt je Sitzung. Über die feste Kennung der Erweiterung lässt sich der
  Rahmen aus einer Webseite nicht laden. Dass die Erweiterung installiert ist, kann eine Seite trotzdem
  feststellen: an der Hülle im Dokument und an den ersetzten Passkey-Funktionen. Verborgen bleibt, was im
  Tresor liegt.
- **Echte Klicks.** Eine Zeile reagiert nur auf echte Ereignisse (`event.isTrusted`).
- **Sichtbarkeit.** Jedes anklickbare Element prüft, ob es tatsächlich zu sehen ist (`IntersectionObserver`
  mit `trackVisibility`). Ein Klick zählt nur, wenn genau dieses Element mindestens 250 ms vollständig,
  unverdeckt, nicht durchscheinend und nicht verzerrt sichtbar war. Ein Ausschnitt genügt nicht.
  Die Prüfung kennt drei Zustände. *Bestätigt*: Der Klick zählt. *Noch offen*: Der Browser hat sich nach dem
  Erscheinen, nach einer Größenänderung von außen oder nach dem Blättern noch nicht gemeldet (höchstens
  900 ms); die Zeile bittet um einen zweiten Klick, statt vor einer verdeckten Liste zu warnen. *Widerlegt*:
  Es geschieht nichts, auch nicht beim zweiten Klick. Eine Zeile der Vorschlagsliste schließt dann die Liste
  und öffnet das Fenster der Erweiterung, das keine Seite überdecken kann (dort zählt in den ersten
  600 ms kein Mausklick auf einen Eintrag, damit der zweite Klick eines Doppelklicks nichts auslöst); Speichern, Aktualisieren und
  „Nie" im Speichern-Hinweis, die Auswahl und das Anlegen eines Passkeys und der 2FA-Chip nennen den Grund
  und verweisen auf das Symbol der Erweiterung. Kennt der Browser die Prüfung nicht, nimmt der Rahmen keine
  Klicks an.
- **Oberste Ebene.** Die Hülle ist ein Popover (`popover="manual"`) und liegt damit in der obersten Ebene
  des Browsers. Was die Seite auf ihren eigenen Inhalt legt, erreicht sie dort nicht: ein Filter oder eine
  Transparenz auf `<html>` (Dunkelmodus der Seite oder einer anderen Erweiterung) und Elemente mit höchstem
  `z-index`. Ohne das hielte die Sichtbarkeitsprüfung jede solche Seite für einen Angriff. Verdecken kann
  die Seite die Hülle weiterhin mit einem eigenen Element der obersten Ebene; das erkennt die Prüfung.
  Steht das Feld in einem sperrenden Dialog der Seite (`<dialog>` mit `showModal()`), hängt die Hülle in
  diesem Dialog, weil alles außerhalb für Klicks gesperrt ist.
- **Lage.** Die Liste erscheint in voller Höhe und ohne Schatten und schrumpft dann auf ihren Inhalt; so
  ist jede Zeile vom ersten Bild an vollständig zu sehen. Fehlt unter dem Feld der Platz, steht sie darüber;
  seitlich bleibt sie im Fenster.
- **Größe.** Die Seite kann den Rahmen per CSS verkleinern (`zoom`). Der Rahmen vergleicht deshalb sein
  Verhältnis von Bildpunkten zu CSS-Pixeln mit dem des Hauptfensters, das der Hintergrunddienst beim
  Inhaltsskript des Hauptfensters erfragt. Weicht es um mehr als ein Zehntel ab, zählt kein Klick.
  Hat sich der Maßstab seit der letzten Abfrage geändert (Zoom des Browsers), fragt der Rahmen erst neu.
- **Verweilen.** Ein einzelner Klick genügt nur, wenn der Zeiger schon 150 ms im Rahmen war. Schiebt die
  Seite die Liste erst im Moment des Klicks unter den Zeiger, fragt die Zeile nach; der zweite Klick zählt
  frühestens 350 ms später und nur, wenn das Element dann sicher zu sehen ist.
- **Hülle.** Verändert ein Skript der Seite die Hülle (anderes Aussehen, andere Stelle im Dokument),
  entfernt das Inhaltsskript den Rahmen. Die Wurzel des Dokuments holt es über den Getter des
  Browsers, damit ein Element namens `documentElement` sie nicht überdeckt.
- **Tastatur.** Drückt der Nutzer im Feld der Seite eine Pfeiltaste, gibt das Inhaltsskript dem Rahmen den
  Fokus. Pfeiltasten, Enter und Esc verarbeitet der Rahmen selbst; der Hintergrunddienst reicht keine Tasten
  mehr aus der Seite weiter. Enter wählt nur nach einer echten Pfeiltaste im Rahmen. Wer weitertippt,
  bekommt den Fokus zurück ins Feld. Die Seite erreicht den Rahmen nicht über `window.frames` und kann ihm
  den Fokus nicht geben.
- **Bildschirmleser.** Die Liste ist als `listbox` mit `option`-Zeilen ausgezeichnet. Anzahl und markierte
  Zeile werden über einen `aria-live`-Bereich angesagt, Dialoge sind `role="dialog"`.
- **Stylesheets.** Lage und Sichtbarkeit stehen mit `!important` im Element. Ein Stylesheet der Seite kommt
  nicht dagegen an.
- **2FA-Codes.** Einen Code bekommt ein Tab nur für einen Eintrag, den der Nutzer dort gerade ausgefüllt
  hat. In ein Feld der Seite gelangt er nur, wenn der Eintrag zur Adresse dieses Rahmens passt.
- **Mehrstufige Anmeldung.** Das vorgemerkte Passwort für den zweiten Schritt geht nur an denselben Host
  oder an eine Adresse, zu der der Eintrag passt.
- **Speichern-Angebot.** Nur ein echtes Absenden (Klick, Eingabetaste, `submit`) merkt eine Anmeldung vor.
  Je Host bewertet der Hintergrunddienst höchstens acht neue Anmeldungen in zehn Minuten. Ob das getippte
  Passwort dem gespeicherten entspricht, fragt er nur für Einträge, deren Passwort in diesem Browser schon
  benutzt wurde (`usedEntries`): Für den Vergleich geht das getippte Passwort an den Server. Der Vermerk
  gilt für die Domains, die der Eintrag beim Benutzen nannte. Hängt später jemand eine andere Adresse an
  einen geteilten Eintrag, zählt er dort nicht als benutzt.
- **Kontextmenü.** Das Menü wird für die Seite im Vordergrund gebaut, schon mit der neuen Adresse und nicht
  erst nach dem Laden. Beim Klick prüft der Hintergrunddienst noch einmal: Eingefügt wird nur, wenn der
  Eintrag zur Adresse des Rahmens mit dem Feld passt und die Seite nicht unverschlüsselt ist. Sonst öffnet
  sich das Popup.
- **Ausfüllen aus dem Popup.** Das Popup nennt den Tab, dessen Treffer es zeigt. Ausgefüllt wird nur dort,
  nur solange er im Vordergrund ist, und nur in das Dokument, das geprüft wurde. Eine bestätigte Warnung
  gilt für die Adresse, für die sie erschien.

Ausgefüllt wird in jedem Fall nur ein Eintrag, der zur Adresse des bestellenden Rahmens gehört.

### Eingebettete Rahmen der Seite

`content/main.js` läuft in jedem Rahmen der Seite, `passkey-bridge.js` nur in der Hauptseite. Ein Rahmen
arbeitet ausschließlich mit Einträgen seiner eigenen Adresse: Vorschläge, Ausfüllen aus dem Popup und über
das Tastenkürzel, hinterlegte Passwörter für den zweiten Schritt und 2FA-Codes. Der Speichern-Hinweis und
Passkeys bleiben der Hauptseite vorbehalten. Vor dem Ausfüllen aus dem Popup fragt der Hintergrunddienst
alle Rahmen des Tabs, wer ein Anmeldefeld hat, und schickt das Passwort nur an Rahmen, deren vom Browser
gemeldete Adresse zum Eintrag passt.

### Hinweis „Tresor gesperrt"

Nach jedem Lesen der Einträge merkt sich der Hintergrunddienst die Hosts, für die es Einträge gibt
(`knownHosts` in `chrome.storage.session`: nur Arbeitsspeicher, endet mit dem Browser, beim Abmelden und
beim Wechsel der Instanz gelöscht). Gesperrt erscheint der Hinweis damit nur auf Seiten mit Eintrag. Die
Liste enthält keine Titel, Benutzernamen oder Geheimnisse.

## Zuordnung von Einträgen zu Seiten

Die Regel steht in `lib/urlmatch.js` und gilt überall gleich: Vorschlagsliste, Zähler, Popup, Ausfüllen,
Passkeys.

- Grundlage ist die **registrierbare Domain** nach der [Public Suffix List](https://publicsuffix.org).
  Ein Eintrag für `firma.de` passt auf `login.firma.de`. Ein Eintrag für `github.io` oder `co.uk` passt
  nirgends, weil das öffentliche Endungen sind, unter denen jeder eine Adresse bekommt. Liegt zwischen
  Eintrag und Seite eine solche Endung (`anbieter.com` und `kunde.members.anbieter.com`), passt er ebenfalls
  nicht. Ein Punkt am Ende des Hosts ändert nichts.
- **Abgleich je Eintrag** (im Popup beim Eintrag, gespeichert in `matchModes` nur in diesem Browser):
  *Domain und Unterseiten* (Vorgabe), *genau dieser Host*, *ganze Domain* (auch Geschwister wie
  `app.firma.de` für einen Eintrag `login.firma.de`), *nie vorschlagen*.
- **Unverschlüsselte Seite.** Läuft die Seite über `http` und nennt der Eintrag nicht ausdrücklich
  `http://`, füllt die Erweiterung nicht ohne Bestätigung aus: in der Liste erst beim zweiten Klick, im Popup
  nach einer Warnung. Ausgenommen sind der eigene Rechner und, bei Einträgen ohne Schema, Hosts im eigenen
  Netz (private Adressen, Namen ohne Punkt, Endungen wie `.lan`, `.local`, `fritz.box`).
- **Passkeys.** Eine Seite darf nur für ihre eigene Adresse oder eine übergeordnete Domain innerhalb
  derselben registrierbaren Domain fragen, nie für eine öffentliche Endung, und nur über `https` oder vom
  eigenen Rechner. Eine IP-Adresse steht nur für sich.

Die Liste der Endungen liegt im Paket. Vor einer Version wird sie aus der aktuellen Liste neu erzeugt:
`curl -o psl.dat https://publicsuffix.org/list/public_suffix_list.dat`, dann `node tools/update_psl.js psl.dat`.
Ohne Datei nimmt das Werkzeug das npm-Paket `psl`, das nur selten neu erscheint.

## Mehrere Instanzen

Die Erweiterung kann mit mehreren OpenNIT-Instanzen verbunden sein. Aktiv ist immer genau eine; nur
deren Einträge erscheinen in Popup und Vorschlagsliste.

- Adresse und Erneuerungsschlüssel der aktiven Instanz stehen wie bisher in `serverUrl` und
  `apiRefreshToken`. Die übrigen Instanzen liegen in `instances`, jede mit ihrem eigenen Schlüssel.
- Wird eine Instanz verlassen (Wechsel, neue Adresse, Anmeldung an einer anderen), sperrt die Erweiterung
  sie am Server und verwirft alles Kurzlebige (Zugangsschlüssel, Entsperr-Status, bekannte Hosts,
  vorgemerkte Codes, offene Ansichten).
- Ersetzt eine neue Adresse die der aktiven Instanz oder eine neue Anmeldung die alte, wird die alte
  Anmeldung am Server widerrufen. Einstellungen je Eintrag gelten für den neuen Server nicht.
- Der Hintergrunddienst nimmt nur Adressen mit `https` an (oder `http` für den eigenen Rechner), ohne
  Zugangsdaten, Abfrage oder Anker. Nur eine klare Absage des Servers (400 oder 401) meldet ab; ein
  Serverfehler beim Erneuern lässt die Anmeldung stehen.
- Das Popup lädt neu, wenn die aktive Instanz von anderswo gewechselt wird. Eine Eintragsnummer aus der
  alten Liste trifft so keinen Eintrag der neuen Instanz.
- Ein Schlüssel wird nur an die Adresse gesendet, an der er ausgestellt wurde. Kommt eine Erneuerung
  zurück, nachdem gewechselt wurde, legt die Erweiterung den neuen Schlüssel bei der alten Instanz ab.
- Adresse, aktive Instanz und Schlüssel wechseln in einem einzigen Schreibvorgang, und alle Änderungen
  an der Liste laufen nacheinander. Der Zugangsschlüssel der Sitzung trägt die Adresse, für die er gilt
  (`accessFor`); passt sie nicht zur aktiven Instanz, wird er nicht verwendet.
- Der Abgleich je Eintrag gilt je Instanz.

## Sprache

Die Oberfläche gibt es deutsch und englisch. Vorgabe ist die Sprache des Browsers, umstellbar in den
Einstellungen (`lang`: `auto`, `de`, `en`). Texte stehen deutsch im Code (`t('Tresor gesperrt')`) und in
den HTML-Dateien (`data-i18n`); `lang/en.js` ordnet jedem die englische Fassung zu.
`tests/unit.test.mjs` prüft, dass keine Übersetzung fehlt und die Platzhalter übereinstimmen.

## Zähler am Symbol

Der Hintergrunddienst setzt je Tab die Zahl der Einträge, die zur Adresse des Tabs passen (`chrome.action.setBadgeText`).
Erneuert wird beim Laden und Wechseln eines Tabs sowie für alle Tabs, wenn sich der Stand ändert (sperren,
entsperren, Eintrag geschrieben, Einstellung umgeschaltet). Gesperrt oder abgeschaltet (`showBadge` in
`chrome.storage.local`) bleibt das Symbol leer; es wird dann nichts vom Server abgerufen.

## Server-API (in OpenNIT)

Alle Endpunkte unter `/api/vault/extension/` mit `Authorization: Bearer <token>`:

- `GET  /status` – zusätzlich `api_version` (Stand der Schnittstelle; neue Funktionen ab 2. Die Erweiterung kennt
  Stand 5; was ein älterer Server nicht kann, blendet sie aus und nennt es in den Einstellungen)
- `GET  /entries` – Liste (Titel, Benutzer, URL, Notizen, `has_totp`, `favicon_domain`, `has_favicon`, `can_write`,
  `folder_id`/`folder_name`, `expires_at`, `updated_at`, `field_count`, `passkey_count`)
- `GET  /entries/health` – je Eintrag `weak` / `reused` (serverseitig bewertet, keine Passwörter in der Antwort)
- `GET  /targets` – persönliche Ordner sowie Teams mit Schreibrecht und deren Ordner
- `GET  /entries/{id}/fields` – Zusatzfelder (geheime Felder im Audit-Log)
- `POST /entries/{id}/password/check` – stimmt ein Passwort mit dem gespeicherten überein? (nur `match`, kein Klartext)
- `POST /entries/{id}/favorite` – Favorit umschalten; `GET /entries` liefert `favorite` und `last_used_at` (Server ≥ 3)
- `GET /device-keys` · `POST /device-keys/register/begin|complete` · `POST /device-keys/{id}/delete` – Geräteschlüssel
  für das Entsperren (Registrieren nur entsperrt, ab Server 5 zusätzlich mit `pin` in `register/begin`); `POST /unlock/device/begin` · `POST /unlock/device` – Entsperren per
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
  Ab Server 5 mit `session_bound=1` (auch bei `/unlock/device`): Die Antwort trägt `unlock_secret`. Der Server
  merkt sich nur dessen Hash und lässt die Entsperrung allein mit der Kopfzeile `X-Vault-Unlock` gelten. Die
  Erweiterung hält das Geheimnis im Sitzungsspeicher und schickt es nur an die Instanz, die es ausgestellt hat.
- `POST /lock` – Token sofort wieder sperren (Entsperr-Fenster zurücksetzen)
- `GET  /oauth/authorize` · `POST /oauth/authorize` – SSO-Anmeldung/Zustimmung (Session, PKCE)
- `POST /oauth/token` – Authorization-Code- bzw. Refresh-Grant (öffentlich, PKCE) → Access/Refresh
- `POST /oauth/revoke` – Refresh-Kette widerrufen (Logout)

Die Erweiterung meldet sich über `chrome.identity` an (OAuth 2.0 mit PKCE). Zugangsschlüssel erneuert sie
im Hintergrund; der Erneuerungsschlüssel wechselt dabei jedes Mal.

## Passkeys

```
Webseite ──navigator.credentials.get()──▶ passkey-page.js (MAIN)
                                              │ postMessage {rpId, challenge, allowCredentials}
                                              ▼
                                        passkey-bridge.js (isoliert)
                                              │ INPAGE_OPEN {passkey-get}
                                              ▼
                                        Hintergrunddienst ── prüft rpId gegen die Adresse des Absenders,
                                              │               holt die Passkeys, gibt eine Marke zurück
                                              ▼
                                        Rahmen der Erweiterung: Auswahl mit echtem Klick
                                              │ INPAGE_ACT {pick}
                                              ▼
                                        Hintergrunddienst ──Bearer──▶ Server: signiert authData‖clientDataHash
                                              ▼
                                        Seite erhält PublicKeyCredential (authenticatorData, signature, userHandle)
```

Die Relying Party prüft der **Hintergrunddienst** gegen die vom Browser gemeldete Adresse der Seite. Die
Client-Daten samt Herkunft baut er selbst; die Seite liefert nur die Aufgabe (Challenge). Eine Signatur
entsteht erst nach der Auswahl im Rahmen der Erweiterung. Findet sich kein Passkey im Tresor, läuft der
Dialog des Browsers; jeder Dialog bietet „Browser verwenden" an. Registrierung (`create`) legt den Passkey
an einem bestehenden oder neuen Eintrag ab; `excludeCredentials` mit einem Tresor-Passkey ergibt
`InvalidStateError`.

Liegt im Tresor kein einziger Passkey, fragt die Erweiterung den Server gar nicht erst – er erfährt dann
nicht, welche Seite nach einem Passkey fragt. Gibt es Passkeys, geht die Relying Party der Seite an den
Server, weil nur er weiß, zu welcher ein Passkey gehört.

Anmeldung an einer Instanz: Nennt die Antwort des Servers ihren Aussteller (`iss`, RFC 9207), muss es die
Adresse sein, bei der die Anmeldung begann. Sonst könnte eine Instanz die Zustimmung auf eine andere
umlenken und deren Autorisierungscode einsammeln.

## Sperre (am Server erzwungen)

Ist für den Nutzer ein **Tresor-PIN** aktiv, liefern die Server-Endpunkte für Einträge/Passwort/TOTP
erst nach frischer PIN-Entsperrung Daten (`unlocked_until` pro Token) und antworten sonst mit **HTTP 423**.
Der Client spiegelt den Zustand nur (PIN-Schirm) – die eigentliche Durchsetzung liegt im Server, damit ein
**gestohlener Token allein wertlos** ist. Der Client hält seinen Entsperr-Status zusätzlich in
`chrome.storage.session` (verfällt beim Schließen des Browsers). Die Einstellung „PIN-Sperre" legt nur die
Fensterdauer fest; „Bis der Browser geschlossen wird" nutzt ein langes Serverfenster + Client-Sitzungsende.

Damit das Fenster am Server nicht länger offen bleibt, als der Nutzer annimmt (`bg/lock.js`):

- Einmal je Browsersitzung sperrt die Erweiterung beim Server, wenn sie selbst keine Entsperrung kennt.
  Das schließt das Serverfenster nach einem Neustart des Browsers.
- Vor jeder Sperre steht ein Vermerk je Adresse (`lockPending`); er fällt weg, wenn der Server bestätigt.
  Erreicht die Sperre ihn nicht oder endet der Hintergrunddienst mittendrin, wird sie beim Start, bei der
  nächsten Statusabfrage und per Wecker nachgeholt, längstens zwölf Stunden. Das gilt auch für eine Instanz,
  die inzwischen nicht mehr aktiv ist: Sie wird mit ihrem eigenen Schlüssel bei ihrer eigenen Adresse
  gesperrt. Das Popup sagt, dass der Server nicht erreichbar war.
- Geht beim Entsperren die Antwort verloren, kann der Server offen sein, obwohl die Erweiterung „gesperrt"
  zeigt. Auch dann steht ein Vermerk, und es wird nachgesperrt.
- „Bis der Browser geschlossen wird" endet auch mit dem letzten Fenster, wenn der Browser im Hintergrund
  weiterläuft.
- Ab Server-Stand 5 ist die Entsperrung an ein Geheimnis gebunden, das nur im Sitzungsspeicher liegt. Mit
  dem Schließen des Browsers ist es weg; Schlüssel, die jemand von der Festplatte kopiert, öffnen den Tresor
  dann nicht, auch wenn das Fenster am Server noch läuft.
- Ab Server-Stand 5 verlangt das Registrieren eines Geräteschlüssels die PIN. Ein entsperrter Browser allein
  reicht nicht, um ein fremdes Gerät zu hinterlegen.
- Ein offenes Popup verwirft, was es geladen hat, sobald die Entsperrung endet, und zeigt die Sperrseite.
  Die Sperrseite nennt die Adresse des Servers, an den die PIN geht.
- Läuft die Zeit ab, zieht ein Wecker den Stand nach: Zähler, Kontextmenü und Zwischenspeicher werden geleert.
- Ziele, Zustandsprüfung und Symbole der Einträge gibt der Hintergrunddienst nur entsperrt heraus.

## Tests

```bash
npm ci
npx playwright install chromium
npm test
```

| Datei | Prüft |
|-------|-------|
| `tests/run.js` | Startet alles (`npm test`): Syntax aller Skripte, Manifest, ESLint, Typprüfung, dann die drei Tests darunter. |
| `tests/unit.test.mjs` | Ohne Browser: Zuordnung über die registrierbare Domain, Abgleich je Eintrag, Warnung bei unverschlüsselter Seite, Passkey-Regel, Vollständigkeit der englischen Texte. |
| `tests/popup.test.js` | Popup mit nachgestellten `chrome.*`-Schnittstellen, hell und dunkel: Liste, Ein-Klick-Ausfüllen, Formular, Löschen mit Rückgängig, Abgleich, Instanzen, ältere Serverstände, Ersteinrichtung, fehlende Verbindung. Mit `SHOTS_DIR=<Ordner>` entstehen Bildschirmfotos. |
| `tests/extension.test.js` | Die entpackte Erweiterung in Chromium gegen einen nachgestellten OpenNIT-Server: Rahmen der Erweiterung und sein Schutz (nachgemachte Klicks, verdeckte Liste, Hülle), Nachrichtentabelle und Absenderprüfung, 2FA-Code je Tab, Passkey-Anmeldung, Speichern-Hinweis mit angepassten Angaben (auch nach beendetem Hintergrunddienst), eingebettete Rahmen, Abgleich, unverschlüsselte Seite, Sperrhinweis, Zähler, Einstellungen, mehrere Instanzen, Sprache. |
| `tests/live.test.js` | Die entpackte Erweiterung gegen ein **echtes OpenNIT** (`npm run test:live`, siehe Kopf der Datei): Anmeldung, Sperre, Eintrag anlegen, Passwort, 2FA-Code, Ausfüllen, Löschen. Läuft nicht in der CI, weil dafür eine Testinstanz nötig ist. |

Regeln und Typen: `npm run lint` (ESLint, `eslint.config.mjs`) und `npm run typecheck` (TypeScript liest
die JSDoc-Angaben, `jsconfig.json`).

`.github/workflows/tests.yml` führt `npm test` bei jedem Pull Request und auf `main` aus. `CHROMIUM_PATH`
gibt bei Bedarf ein anderes Chromium vor.

## Veröffentlichung

Ein Versions-Tag (`v2.10.0`) startet `.github/workflows/release.yml`. Der Ablauf hat drei getrennte
Schritte, damit fremder Code das Paket nicht anfassen kann:

- **Paket:** packt den unveränderten Stand des Tags mit `build.sh`, ohne npm und ohne Downloads, und
  schreibt die Prüfsumme in die Notizen. Der Tag muss auf `main` liegen; Tag, Manifest und
  Änderungsprotokoll müssen dieselbe Version nennen.
- **Prüfen:** installiert die Abhängigkeiten, lässt die Tests laufen und erzeugt die Store-Bilder
  (`tools/make_store_images.js`).
- **Ablegen:** hat als einziger Schritt Schreibrecht, führt nichts aus dem Repository aus und legt Paket,
  Bilder und Notizen als Veröffentlichung auf GitHub ab.

Der Upload in den Store bleibt ein Handgriff.

## Sicherheitsprinzipien

- **Kein Remote-Code** – alle Skripte im Paket (MV3-CSP-konform, keine Inline-Skripte). Die Seiten der
  Erweiterung betten keine Rahmen ein und laden Bilder nur aus dem Paket oder als eingebettete Daten.
- **Serverdaten sind keine Vorlage** – was eine Instanz liefert (Nummern, Titel, Bildtypen), wird nie
  ungeprüft zu Markup. Symbole kommen nur mit einem Bildtyp aus einer festen Liste ins Popup.
- **Die Webseite sieht nichts vom Tresor** – Titel, Benutzernamen und Codes erscheinen nur im Rahmen der
  Erweiterung. In die Seite gelangt ausschließlich, was in ein Feld geschrieben wird.
- **Secrets on demand** – Passwörter und 2FA-Codes erst bei Nutzung, nie in der Liste.
- **Kein persistentes Secret** – nur Adresse, Zugangsschlüssel und Einstellungen in `chrome.storage`. Das
  Passwort für eine mehrstufige Anmeldung liegt ausschließlich im Speicher des Hintergrunddienstes (je Tab,
  30 s). Beim Anmelden erfasste Zugangsdaten warten bis zur Entscheidung höchstens 90 s in
  `chrome.storage.session`: nur Arbeitsspeicher, für Webseiten nicht lesbar.
- **Anmeldung je Server** – Zugangsschlüssel gelten für die Adresse, an der sie ausgestellt wurden.
- **Server-seitige Krypto** – Ver- und Entschlüsselung im OpenNIT-Server, nicht im Browser.
