# Installation & Einrichtung

## Voraussetzungen

- Eine erreichbare **OpenNIT-Instanz** mit aktiviertem Modul **Passwort-Tresor**.
- Ein Chromium-basierter Browser (Chrome, Edge, Brave, Vivaldi …).

## 1. Erweiterung laden

### A) Entpackt aus dem Quellcode (Entwicklung / self-hosted)

1. `chrome://extensions` öffnen.
2. Oben rechts **Entwicklermodus** einschalten.
3. **„Entpackte Erweiterung laden"** klicken und den Ordner **`extension/`** auswählen.
4. Die Erweiterung erscheint in der Liste; per Puzzle-Symbol an die Toolbar anheften.

### B) Aus dem Chrome Web Store (empfohlen)

[**OpenNIT Vault im Chrome Web Store**](https://chromewebstore.google.com/detail/opennit-vault/fpiehdghpckoggcbhlojajhjhihommob)
öffnen und **„Hinzufügen"** klicken. Updates kommen automatisch über den Store. Das OpenNIT-Backend
verweist unter **Administration → Vault-Erweiterung** auf denselben Eintrag.

## 2. Anmelden

**Empfohlen – SSO:** In den Erweiterungs-Einstellungen die **Server-URL** eintragen und auf
**„Mit OpenNIT anmelden"** klicken. Es öffnet sich die gewohnte OpenNIT-Anmeldung (lokal + 2FA /
Microsoft 365 / Keycloak). Nach erfolgreicher Anmeldung und Zustimmung ist die Erweiterung verbunden –
der Zugang wird automatisch erneuert. Über **„Abmelden"** wird die Sitzung serverseitig widerrufen.

> Die Erweiterung aus dem Chrome Web Store kann sich ohne weitere Einrichtung anmelden. Für eine entpackt
> geladene Erweiterung oder eine aus einem anderen Store (andere Kennung) trägt der Betreiber deren
> Rücksprungadresse `https://<Kennung>.chromiumapp.org/` unter Administration → **Vault-Erweiterung** ein.

## 3. Erweiterung konfigurieren

1. Auf das OpenNIT-Vault-Symbol klicken → Zahnrad **Einstellungen** (oder `chrome://extensions` →
   Details → Erweiterungsoptionen).
2. **Server-URL** eintragen (z. B. `https://vault.firma.de`, ohne `/` am Ende).
3. **„Mit OpenNIT anmelden"** klicken und die Anmeldung bestätigen.
4. Danach zeigt die Erweiterung „Verbunden als …" an.

### Mehrere Instanzen

Unter **Einstellungen → Verbindung** fügt **„Weitere Instanz hinzufügen"** eine zweite OpenNIT-Instanz
hinzu, etwa die eines Kunden. Jede Instanz hat ihre eigene Anmeldung. Gewechselt wird im Popup über die
Auswahl unter dem Kopf oder in den Einstellungen. Es ist immer genau eine Instanz aktiv; beim Wechsel wird
die verlassene gesperrt.

### Sprache

Die Oberfläche richtet sich nach der Sprache des Browsers (Deutsch oder Englisch) und lässt sich unter
**Einstellungen → Anzeige** fest einstellen.

## 4. Optional: PIN-Sperre

1. In OpenNIT unter **Tresor-PIN** einen PIN festlegen (falls noch nicht geschehen).
2. In den Erweiterungs-Einstellungen unter **Sicherheit** eine **Sperrdauer** wählen
   (5 Min / 15 Min / 1 Std / bis der Browser geschlossen wird).
3. Ab jetzt verlangt die Erweiterung nach Ablauf den **Tresor-PIN**, bevor Zugangsdaten sichtbar werden.

## 5. Nutzung

- **Autofill:** Login-Feld auf einer Website anklicken → Vorschläge erscheinen → Eintrag wählen.
- **Popup:** Symbol anklicken → suchen → Eintrag anklicken für Details (Anzeigen/Kopieren, 2FA,
  „Auf dieser Seite ausfüllen").
- **Neu anlegen:** im Popup auf **Neuer Eintrag** → Felder ausfüllen, Passwort per Generator erzeugen → Speichern.
- **Abgleich:** Im Eintrag legt **Abgleich** fest, auf welchen Seiten er vorgeschlagen wird: Domain und
  Unterseiten (Vorgabe), genau dieser Host, ganze Domain oder nie. Die Einstellung gilt nur in diesem Browser.
- **Unverschlüsselte Seite:** Nennt ein Eintrag eine `https`-Adresse und die Seite läuft über `http`, fragt
  die Erweiterung vor dem Ausfüllen nach.

## Fehlerbehebung

| Problem | Ursache / Lösung |
|--------|------------------|
| „Nicht verbunden" | Server-URL prüfen (endet ohne `/`?); ggf. über **„Mit OpenNIT anmelden"** neu verbinden. Ist die Instanz erreichbar (HTTPS/Zertifikat)? |
| Keine Vorschläge auf einer Seite | Ist der Tresor per PIN gesperrt? Passt eine hinterlegte URL zur Domain? Steht der Abgleich des Eintrags auf „nie" oder „genau dieser Host"? Ist die richtige Instanz aktiv? Seite neu laden. |
| „Erneut klicken zum Bestätigen" in der Vorschlagsliste | Der Klick kam im selben Moment, in dem der Zeiger die Liste erreichte, oder die Seite ist unverschlüsselt. Ein zweiter Klick wählt den Eintrag. |
| „Nicht sicher sichtbar" in der Vorschlagsliste | Die Erweiterung konnte nicht bestätigen, dass die Liste vollständig, unverdeckt und in normaler Größe zu sehen ist, etwa weil die Seite etwas darüberlegt oder ein Farbfilter über der ganzen Seite liegt. Dann füllt die Liste nicht aus. Der Weg über das Symbol der Erweiterung oder das Tastenkürzel funktioniert weiterhin. |
| Kein „Passwort aktualisieren?" nach einer Passwortänderung | Das Angebot erscheint nur für Einträge, deren Passwort in diesem Browser schon einmal ausgefüllt, kopiert oder angesehen wurde. Den Eintrag einmal über die Erweiterung benutzen. |
| Anmeldung scheitert bei entpackter Erweiterung | Die Rücksprungadresse der Erweiterung muss am Server eingetragen sein (siehe Abschnitt 2). |
| „Seite nicht bereit" beim Ausfüllen | Seite einmal neu laden, damit das Inhaltsskript aktiv ist. |
| Favicons fehlen | Werden serverseitig per Cron nachgeladen; erscheinen nach dem ersten Durchlauf. |
