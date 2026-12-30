# Changelog – OpenNIT Vault (Browser-Erweiterung)

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/).
Die Erweiterungsversion (`manifest.json`) ist unabhängig von der OpenNIT-Serverversion.

## [Unreleased]

## [2.10.2] - 2026-12-30

### Behoben
- **Falsche Meldung „Nicht sicher sichtbar" an der Vorschlagsliste.** Die Liste am Passwortfeld hat sich
  auf manchen Seiten grundlos geweigert und auf das Symbol der Erweiterung verwiesen. Das hatte zwei
  Ursachen, beide sind behoben:
  - Seiten, die ihr ganzes Dokument mit einem Filter oder einer Transparenz belegen (Dunkelmodus der Seite
    oder einer anderen Erweiterung), galten als „verdeckt". Die Liste liegt jetzt in der obersten Ebene des
    Browsers, dort erreicht sie so etwas nicht mehr.
  - Wer sehr schnell nach dem Erscheinen klickte, bekam dieselbe Warnung, obwohl nur die Bestätigung der
    Sichtbarkeit noch ausstand. Jetzt bittet die Zeile um einen zweiten Klick.
- **Feld am unteren Fensterrand.** Die Liste erscheint über dem Feld, wenn darunter kein Platz ist, und
  bleibt seitlich im Fenster. Bisher ragte sie hinaus und ließ sich dann nicht anklicken.
- **Anmeldung in einem Dialog der Seite.** Sperrt die Seite alles außerhalb eines Dialogs, war die Liste
  nicht anklickbar. Sie erscheint jetzt im Dialog.

- **2FA-Code kam nicht in der Zwischenablage an.** Nach dem Ausfüllen zeigte der Hinweis „2FA-Code
  kopiert", die Zwischenablage blieb aber unverändert. Dasselbe galt für das Kopieren über das
  Kontextmenü und für das automatische Leeren nach 30 Sekunden. Der Erweiterung fehlte dafür die
  Berechtigung zum Schreiben der Zwischenablage. Das Kopieren im Fenster der Erweiterung war nicht
  betroffen.
- **Ehrlicher Hinweis.** Gelingt das Kopieren nicht, sagt der Hinweis das, statt „kopiert" zu melden.

### Geändert
- **Neue Berechtigung „Daten ändern, die Sie kopieren und einfügen".** Nach dem Update hält Chrome die
  Erweiterung an, bis du der Berechtigung zustimmst. Die Erweiterung schreibt nur in die Zwischenablage
  und liest sie nie.
- **Wirklich verdeckte Liste.** Legt eine Seite tatsächlich etwas über die Vorschlagsliste oder verkleinert
  sie, öffnet ein Klick auf einen Vorschlag jetzt von selbst das Fenster der Erweiterung. Dort kann die
  Seite nichts überdecken. Eingefügt wird in diesem Fall weiterhin nichts.
- **Fenster der Erweiterung.** In den ersten 0,6 Sekunden nach dem Öffnen zählt kein Mausklick auf einen
  Eintrag. So kann der zweite Klick eines Doppelklicks auf der Webseite nichts auslösen. Die Tastatur ist
  nicht betroffen.
- **Datenschutzerklärung auf der Projektseite:** Die gültige Fassung steht jetzt auf Deutsch und Englisch unter
  <https://opennit.de/datenschutz-vault>.

## [2.10.1] - 2026-12-25

### Sicherheit
- **Kontextmenü prüft beim Klick:** Passwort, Benutzername oder 2FA-Code werden nur eingefügt, wenn der
  Eintrag zur Adresse des Feldes passt und die Seite nicht unverschlüsselt ist. Sonst öffnet sich das Popup.
  Bisher galt das Menü der Seite, die beim Aufbau im Vordergrund war, auch für einen fremden Rahmen darin.
- **Sperre wird für jede Instanz nachgeholt:** War der Server beim Sperren nicht erreichbar und ist
  inzwischen eine andere Instanz aktiv, sperrt die Erweiterung trotzdem nach. Das gilt auch, wenn beim
  Entsperren die Antwort verloren ging.
- **„Bis der Browser geschlossen wird" endet mit dem letzten Fenster,** auch wenn der Browser im
  Hintergrund weiterläuft (macOS, Apps im Hintergrund).
- **Offenes Popup nach einer Sperre:** Ein Popup, das beim Sperren oder beim Ablauf der Frist noch offen
  ist, verwirft alles Geladene und zeigt die Sperrseite. Die Sperrseite nennt den Server, an den die PIN geht.
- **Entsperrung an die Browser-Sitzung gebunden** (mit OpenNIT ab Schnittstelle 5): Beim Entsperren gibt der
  Server ein Geheimnis aus, das nur bis zum Schließen des Browsers existiert. Wer Schlüssel von der Festplatte
  kopiert, kommt damit nicht in einen Tresor, der am Server noch als entsperrt gilt.
- **Gerät registrieren nur mit PIN** (mit OpenNIT ab Schnittstelle 5): „Dieses Gerät registrieren" fragt die
  Tresor-PIN ab. Ein kurz unbeaufsichtigter, entsperrter Browser reicht nicht mehr, um ein fremdes Gerät zu
  hinterlegen.
- **Anmeldung bei mehreren Instanzen:** Nennt die Antwort ihren Aussteller, muss es der Server sein, bei
  dem die Anmeldung begann. Wirksam wird das mit einem OpenNIT, das den Aussteller mitschickt.
- **„Passwort aktualisieren?" nur für die Domain, auf der du den Eintrag benutzt hast.** Hängt jemand
  später eine andere Adresse an einen geteilten Eintrag, wird dein dort getipptes Passwort nicht verglichen
  und nicht zum Speichern angeboten. Bestehende Vermerke gelten nicht weiter; nach dem nächsten Benutzen
  eines Eintrags ist alles wie zuvor.
- **Ausfüllen aus dem Popup** geht nur in den Tab, dessen Treffer das Popup zeigt, und nur in die Seite, die
  dabei geprüft wurde.
- **Passkeys:** Ohne Passkeys im Tresor fragt die Erweiterung den Server nicht mehr, wenn eine Seite nach
  einem Passkey fragt.
- **Veröffentlichung:** Das Paket entsteht in einem eigenen Schritt aus dem unveränderten Stand des Tags,
  bevor Abhängigkeiten installiert werden. Nur der letzte Schritt darf veröffentlichen. Die Notizen nennen
  die Prüfsumme des Pakets.
- **Liste der öffentlichen Endungen auf dem Stand vom 25.12.2026.** Die bisherige stammte von Ende 2024;
  Anbieter-Domains, die seither dazukamen, galten als eine gemeinsame Domain.
- Kleinere Härtungen: Rechtschreibprüfung in den Feldern der Erweiterung aus, engere Regeln für
  Stylesheets und Schriften, Obergrenzen für Angaben, die eine Seite mitschickt.

### Geändert
- **„Neuer Eintrag" übernimmt die Adresse ohne Abfrage und Anker.** Was hinter `?` und `#` steht, kann ein
  Sitzungs- oder Rücksetzschlüssel sein.
- **Mindestversion des Browsers: 130.** Ältere Versionen setzen einzelne Schutzmechanismen nicht
  zuverlässig um.
- Datenschutzerklärung und Store-Angaben nennen jetzt genau, was an die eigene Instanz geht.
- Die Einstellungen nennen, welche Schutzmechanismen fehlen, solange der Server noch Schnittstelle 4 hat.
  Alles Übrige läuft mit älteren Servern wie bisher.

## [2.10.0] - 2026-12-25

### Sicherheit
- **Elemente auf der Webseite in einem eigenen Rahmen der Erweiterung:** Vorschlagsliste, Speichern-Hinweis,
  Passkey-Dialog und Meldungen laufen jetzt in einem Rahmen mit der Herkunft der Erweiterung. Die Webseite
  kann nicht hineinsehen und nichts darin auslösen, auch nicht über das Inhaltsskript. Bisher lagen diese
  Elemente abgeschirmt, aber im Dokument der Seite.
- **Die Webseite erfährt nichts mehr vom Tresor:** Titel, Benutzernamen, Passwörter auf Anfrage, Signaturen
  und der Name der Instanz verlassen den Hintergrunddienst nicht mehr in Richtung Seite. In die Seite gelangt
  nur, was in ein Feld geschrieben wird.
- **Schutz vor untergeschobenen Klicks:** Liste, Speichern-Hinweis und Passkey-Dialog nehmen einen Klick
  nur an, wenn das angeklickte Element vollständig, unverdeckt und in normaler Größe zu sehen war. Kann die
  Erweiterung das nicht bestätigen, füllt sie auf der Seite nicht aus und verweist auf ihr Symbol. Verändert
  ein Skript der Seite die Hülle der Liste, verschwindet die Liste.
- **Tastatur in der Liste:** Nach der ersten Pfeiltaste liegt die Tastatur in der Liste der Erweiterung.
  Auswahl und Eingabetaste kommen dort an und nicht mehr über die Webseite.
- **2FA-Codes nur nach eigenem Ausfüllen:** Einen Code bekommt ein Tab nur für einen Eintrag, den du dort
  gerade ausgefüllt hast.
- **Mehrstufige Anmeldung:** Das vorgemerkte Passwort für den zweiten Schritt geht nicht mehr an eine fremde
  Adresse, wenn der Tab inzwischen woanders ist.
- **Speichern-Angebot:** Nur ein echtes Absenden merkt eine Anmeldung vor. Speichern, Aktualisieren und
  „Nie" brauchen einen sicher sichtbaren Knopf.
- **Getippte Passwörter bleiben eher im Browser:** Ob ein getipptes Passwort dem gespeicherten entspricht,
  fragt die Erweiterung den Server nur noch für Einträge, deren Passwort in diesem Browser schon benutzt
  wurde. „Passwort aktualisieren?" erscheint deshalb erst, wenn du den Eintrag hier einmal verwendet hast.
- **Sperre kommt sicher am Server an:** Nach einem Neustart des Browsers sperrt die Erweiterung den Tresor
  auch beim Server. War der Server beim Sperren nicht erreichbar, sagt das Popup das und holt die Sperre nach.
  Beim Wechsel zu einer anderen Adresse oder Anmeldung wird die bisherige Instanz gesperrt.
- **Alte Anmeldungen werden widerrufen:** beim Ändern der Adresse und bei einer neuen Anmeldung an derselben
  Adresse. Ein kurzer Serverfehler meldet dich nicht mehr ab.
- **Engerer Abgleich:** Ein Eintrag passt nicht mehr auf Kundenadressen unter der Domain eines Anbieters
  (etwa `kunde.members.anbieter.com` für `anbieter.com`). Einträge ohne `https://` lösen auf
  unverschlüsselten Seiten im Internet jetzt ebenfalls die Warnung aus; im eigenen Netz bleibt alles wie bisher.
- **Passkeys nur über https:** Anfragen von unverschlüsselten Seiten gehen an den Browser. Der Dialog zum
  Anlegen nennt die echte Adresse der Seite und nicht nur den Namen, den die Seite selbst angibt.
- **Popup und Einstellungen:** Was der Server liefert, wird nie ungeprüft zu Inhalt der Oberfläche. Die
  Seiten der Erweiterung betten keine fremden Inhalte ein.
- **Veröffentlichung:** Die Abläufe auf GitHub lassen keinen Zugangsschlüssel im Arbeitsverzeichnis zurück.
- **Zuordnung über die registrierbare Domain:** Welche Einträge zu einer Seite passen, richtet sich nach der
  Public Suffix List. Ein Eintrag für eine öffentliche Endung wie `github.io` oder `co.uk` passt nirgends
  mehr. Dieselbe Regel gilt für die Adresse, für die eine Seite einen Passkey anfragen darf.
- **Warnung vor unverschlüsselten Seiten:** Nennt ein Eintrag eine `https`-Adresse und die Seite läuft über
  `http`, füllt die Erweiterung erst nach einer Bestätigung aus.
- **Nachrichtentabelle im Hintergrunddienst:** Jede Nachricht steht mit der Angabe, ob Webseiten sie senden
  dürfen, in einer Tabelle. Unbekannte Nachrichten werden abgelehnt. Die Zwischenablage lässt sich aus
  Webseiten nicht mehr beschreiben.
- **Ausfüllen aus dem Popup:** Das Passwort holt und verschickt jetzt der Hintergrunddienst, und nur an
  Rahmen, deren Adresse zum Eintrag passt. Das Popup selbst fasst es dafür nicht mehr an.
- Zwei Protokollzeilen mit der Anmeldeadresse aus den Einstellungen entfernt.

### Hinzugefügt
- **Abgleich je Eintrag:** Im Eintrag lässt sich festlegen, auf welchen Seiten er vorgeschlagen wird: Domain
  und Unterseiten (Vorgabe), genau dieser Host, ganze Domain oder nie. Die Einstellung gilt nur in diesem
  Browser.
- **Mehrere OpenNIT-Instanzen:** In den Einstellungen lassen sich weitere Instanzen hinzufügen, jede mit
  eigener Anmeldung. Gewechselt wird im Popup oder in den Einstellungen; die verlassene Instanz wird dabei
  gesperrt.
- **Englische Oberfläche:** Die Erweiterung folgt der Sprache des Browsers und lässt sich in den
  Einstellungen auf Deutsch oder Englisch festlegen.
- **Speichern-Hinweis anpassbar:** Titel und Benutzername lassen sich vor dem Speichern ändern.
- **Bildschirmleser:** Die Vorschlagsliste ist als Auswahlliste ausgezeichnet und sagt Anzahl und markierte
  Zeile an; die Dialoge sind als Dialog ausgezeichnet.

### Geändert
- Die Liste der Einträge im Popup lädt nach einer Änderung am Abgleich neu, damit die Treffer stimmen.
- `README` und Installationsanleitung nennen die Rücksprungadresse richtig: Ohne Einstellung am Server
  kann sich nur die Erweiterung aus dem Chrome Web Store anmelden.

### Intern
- Hintergrunddienst, Inhaltsskript und Popup sind in Module aufgeteilt (`bg/`, `content/`, `popup/`, `lib/`).
- ESLint und eine Typprüfung über die JSDoc-Angaben laufen mit `npm test` und in der CI.
- Neuer Test gegen ein echtes OpenNIT (`npm run test:live`) und Prüfungen ohne Browser für Zuordnung und
  Übersetzungen.
- Ein Versions-Tag baut Paket und Store-Bilder und legt sie als Veröffentlichung auf GitHub ab. Die
  Store-Bilder entstehen aus der echten Erweiterung.
- `docs/BROWSERS.md` beschreibt Edge und was für Firefox fehlt.

## [2.9.1] - 2026-12-19

### Sicherheit
- **Hintergrunddienst prüft jede Anfrage aus Webseiten:** Aus einer Webseite heraus nimmt er nur noch die
  Anfragen an, die Vorschlagsliste, Speichern-Hinweis und Passkey-Dialog brauchen. Die ganze Liste,
  Zusatzfelder, Anlegen, Ändern und Löschen bleiben Popup und Einstellungen vorbehalten. Bisher galt die
  Prüfung der Adresse nur für Passwörter.
- **Weniger Daten in der Webseite:** Die Vorschlagsliste erhält nur noch, was sie anzeigt. Notizen und
  Ablaufdatum verlassen den Hintergrunddienst nicht mehr in Richtung Seite.
- **2FA-Code nur im Tab der Anmeldung:** Der Code für den zweiten Schritt liegt nur in dem Tab bereit, in dem
  der Eintrag ausgefüllt wurde. Bisher konnte ihn fünf Minuten lang jeder Tab mit einem 2FA-Feld erhalten.
  Wurde in einem eingebetteten Rahmen ausgefüllt, bekommt die umgebende Seite den Code nicht.
- **Passkeys an die Adresse gebunden:** Eine Seite erhält Passkeys und Signaturen nur für ihre eigene Adresse.
  Die Herkunft in der signierten Anfrage setzt jetzt die Erweiterung aus der echten Adresse der Seite und
  nicht mehr die Seite selbst. Eine Unterdomain kann sich so nicht als Hauptdomain ausgeben.
- **Speichern-Hinweis nicht umlenkbar:** Für welche Adresse gespeichert und welcher Eintrag aktualisiert wird,
  legt die Erweiterung fest. Angaben der Webseite dazu zählen nicht.
- **Anmeldung an den Server gebunden:** Wird in den Einstellungen oder im Popup eine andere Adresse
  gespeichert, verwirft die Erweiterung die bisherige Anmeldung. Vorher wären die Zugangsschlüssel des alten
  Servers an die neue Adresse gesendet worden. „Abmelden" widerruft beim Server der Anmeldung und nicht bei
  der Adresse, die gerade im Feld steht.
- **Name der Instanz bleibt verborgen:** Der Hinweis nach „Starkes Passwort erzeugen" liegt jetzt abgeschirmt
  in der Seite wie die übrigen Elemente.

### Geändert
- **„Ausgefüllt" nur, wenn ausgefüllt wurde:** Hat die Seite kein Anmeldefeld, meldet das Popup das und
  bleibt offen.
- **Passkey-Gerät nur bei verbundenem Tresor:** Die Erweiterung meldet sich einer Webseite nur dann als
  Passkey-Gerät, wenn sie mit einem Server verbunden ist, der Passkeys kann. Sonst antwortet der Browser wie
  ohne Erweiterung.

### Behoben
- **„Passwort speichern?" nach längerem Zögern:** Die Entscheidung schlug mit „Abgelaufen" fehl, wenn der
  Hinweis länger als etwa 30 Sekunden offen stand.
- **Leeres Passwort ausgefüllt:** War der Tresor inzwischen gesperrt oder die Verbindung weg, zeigte ein
  geöffneter Eintrag „(leer)" und füllte ein leeres Passwort aus. Jetzt erscheint die PIN-Abfrage oder ein
  Hinweis.
- **Falsches Passwort angezeigt:** Wer nach „Zeigen" sehr schnell den Eintrag wechselte, sah das Passwort des
  vorigen Eintrags.
- **Eingaben verloren beim Speichern:** War der Tresor beim Speichern gesperrt, verwarf das Popup das
  Formular. Es bleibt jetzt erhalten und erscheint nach der PIN wieder.
- **Ordner beim Bearbeiten entfernt:** Ein Eintrag konnte beim Speichern ohne Änderung seinen Ordner
  verlieren, wenn der Ordner in der Auswahl fehlte.
- **Zusatzfelder:** Ein Feld mit leerem Wert wurde beim Speichern gelöscht, und nur angesehene Felder wurden
  unverändert erneut gesendet. Ein Wert ohne Namen wird jetzt gemeldet statt still verworfen.
- **Suche beim Laden:** Was während des Ladens der Liste getippt wurde, gilt jetzt als Suche.
- **Esc nach „Erzeugen":** Ein erzeugtes Passwort zählt als Eingabe. Esc schließt das Formular nicht mehr
  ohne Warnung.
- **Doppelter 2FA-Hinweis:** Bei Seiten mit eingebettetem Anmelderahmen erschien der Code-Hinweis zweimal.
- **Favoritenstern in der Liste:** Nach dem Umschalten im Eintrag zeigte die Liste noch den alten Stand.

## [2.9.0] - 2026-12-19

### Sicherheit
- **Vorschlagsliste vor der Webseite geschützt:** Die Liste im Anmeldefeld und der Hinweis mit dem 2FA-Code
  liegen jetzt abgeschirmt in der Seite. Skripte der Webseite können Titel, Benutzernamen und Codes nicht
  mehr auslesen.
- **Ausfüllen nur nach echtem Klick:** Ein Vorschlag wird nur durch einen echten Mausklick oder Tastendruck
  übernommen. Von der Webseite nachgemachte Klicks und Tastendrücke bewirken nichts. Das gilt auch für die
  Passkey-Dialoge und den Speichern-Hinweis.
- **Schutz vor untergeschobenen Klicks:** Die Liste nimmt in der ersten Viertelsekunde nach dem Erscheinen
  keinen Klick an, und die Webseite kann sie per Stylesheet weder verschieben noch unsichtbar machen.
- **Passwörter nur für die eigene Adresse:** Der Hintergrunddienst gibt einer Webseite nur Passwörter von
  Einträgen heraus, die zu ihrer Adresse gehören. Bisher verließ er sich dafür auf die Vorschlagsliste.

### Hinzugefügt
- **Anmeldungen in eingebetteten Bereichen:** Vorschläge und Ausfüllen funktionieren auch, wenn das
  Anmeldeformular in einem eingebetteten Rahmen liegt, etwa bei einem zentralen Anmeldedienst. Ein Rahmen
  bekommt nur Einträge, die zu seiner eigenen Adresse gehören. Fremde Rahmen wie Werbung erhalten nichts.
- **Übriger Tresor unter den Treffern:** Gibt es Einträge für die geöffnete Seite, zeigt das Popup darunter
  weiterhin Favoriten, zuletzt verwendete und alle weiteren Einträge. Ein anderer Eintrag ist ohne Suche
  erreichbar.
- **Automatische Tests:** Das Repository enthält Tests für das Popup und für die echte Erweiterung in
  Chromium. Sie laufen bei jedem Pull Request (`npm test`).
- **Ausfüllen mit einem Klick:** Im Popup füllt ein Klick auf einen Eintrag unter „Für diese Seite" die
  Anmeldung sofort aus. Die Einzelheiten des Eintrags öffnet der Pfeil am Zeilenende.
- **Hinweis bei gesperrtem Tresor:** In Anmeldefeldern zeigt die Vorschlagsliste „Tresor gesperrt – hier
  entsperren", statt leer zu bleiben. Ein Klick öffnet das Popup mit dem Sperrschirm; nach dem Entsperren
  erscheinen die Vorschläge.
- **Zähler am Symbol:** Am Symbol der Erweiterung steht, wie viele Einträge es für die geöffnete Seite gibt.
  Bei gesperrtem Tresor bleibt es leer. Abschaltbar in den Einstellungen unter „Anzeige".
- **Ersteinrichtung im Popup:** Ist die Erweiterung noch nicht verbunden oder die Anmeldung abgelaufen, fragt
  das Popup direkt nach der Adresse der OpenNIT-Instanz und startet die Anmeldung.
- **Löschen rückgängig machen:** Nach dem Löschen bietet die Meldung acht Sekunden lang „Rückgängig" an. Die
  Rückfrage vor dem Löschen entfällt dafür. Benötigt Server-Schnittstelle 4; mit älterem Server fragt der
  Knopf wie bisher nach, jetzt direkt am Knopf statt in einem Browser-Dialog.
- **Ablaufdatum und Zusatzfelder bearbeiten:** Beides lässt sich im Formular setzen, ändern und entfernen.
  Vorhandene Zusatzfelder werden erst auf Wunsch geladen. Benötigt Server-Schnittstelle 4.
- **Tastatur:** Die Einträge der Liste sind mit Tab erreichbar. Enter führt die Hauptaktion aus (ausfüllen
  oder öffnen), Umschalt + Enter öffnet immer den Eintrag. Esc geht eine Ebene zurück, statt das Popup zu
  schließen. Im geöffneten Eintrag kopieren U, P und T Benutzername, Passwort und 2FA-Code.

### Geändert
- **Hinweis „Tresor gesperrt" gezielter:** Hat die Erweiterung den Tresor seit dem Start des Browsers schon
  einmal gelesen, erscheint der Hinweis nur noch auf Seiten, für die es einen Eintrag gibt. Davor gilt wie
  bisher: nur an eindeutigen Anmeldeformularen.
- **„Auf dieser Seite ausfüllen" immer im Blick:** Im geöffneten Eintrag stehen Ausfüllen, Bearbeiten und
  Löschen fest am unteren Rand. Bei langen Einträgen rollt nur der Inhalt darüber.
- **Einstellungen wirken sofort:** Die Schalter und die Sperrdauer unter „Sicherheit" speichern beim Ändern,
  der Speichern-Knopf dort entfällt. Nur eine neue Sperrdauer sperrt den Tresor einmal; das Umschalten der
  anderen Schalter sperrt nicht mehr. Die Serveradresse behält ihren Knopf.
- Seiten fragen den Namen der Instanz nicht mehr einzeln beim Server ab; er kommt aus dem Zwischenspeicher
  der Erweiterung.
- **Formular mit Beschriftungen:** Beim Anlegen und Bearbeiten steht über jedem Feld, was hineingehört,
  statt nur als Platzhalter im Feld. Der Speichern-Knopf bleibt unten sichtbar.
- **Fußzeile nur in der Liste:** „Neuer Eintrag", „Sperren" und „Einstellungen" erscheinen nicht mehr auf dem
  Sperrschirm, im Formular und im geöffneten Eintrag. Der Sperrschirm hat einen eigenen Weg in die
  Einstellungen.
- **Ausfüllen auf fremder Seite:** Passt die Seite nicht zur Adresse des Eintrags, erscheint die Warnung im
  Eintrag und der Knopf verlangt einen zweiten Klick („Trotzdem hier ausfüllen"), statt einen Browser-Dialog
  zu öffnen. Dasselbe gilt für das Entfernen eines Passkeys.
- Ohne Verbindung zum Server bietet das Popup „Erneut versuchen" und den Weg in die Einstellungen an.
- Die Einstellungen sprechen durchgehend per Du.
- **Neues, ruhigeres Erscheinungsbild:** Popup, Einstellungen, Entsperr-Fenster und alle Elemente auf der
  Webseite (Vorschlagsliste, Speichern-Hinweis, Passkey-Dialoge) sind neu gestaltet. Heller Kopf mit dem
  OpenNIT-Logo, Einträge in ruhigen Gruppen, beschriftete Knöpfe („Kopieren", „Zeigen") statt Symbolen,
  das OpenNIT-Blau als einzige Akzentfarbe. Farbverlauf, bunte Buchstabenkacheln und Emoji sind entfallen.
  Der dunkle Modus folgt weiterhin dem Farbschema des Systems.
- **Symbol der Erweiterung:** Das Schloss auf Farbverlauf ist durch die OpenNIT-Bildmarke ersetzt. Sie
  steht auf einer weißen Kachel, damit sie auch auf dunklen Browserleisten erkennbar bleibt.
- **Status im Kopf des Popups:** Statt eines grünen Punkts steht dort in Worten, ob der Tresor entsperrt,
  gesperrt oder nicht verbunden ist.
- Die Liste zeigt je Eintrag Titel und Benutzername; die Adresse erscheint als Tooltip und bleibt
  durchsuchbar. Marken (2FA, Team, Passwort-Gesundheit) stehen rechts in der Zeile.
- Die Einstellungen melden den Server-Stand jetzt gegen die Schnittstelle 4 und nennen, was mit einem
  älteren Server fehlt.

### Behoben
- **2FA auf Seiten ohne HTTPS:** Auf Seiten ohne HTTPS, etwa Geräten im internen Netz, wurde der 2FA-Code
  nach dem Ausfüllen weder kopiert noch angezeigt.
- Nach dem Ausfüllen ging die Vorschlagsliste unter dem Passwortfeld erneut auf.
- **Ablageort beim Anlegen:** Die Auswahl von Ordner oder Team im Formular war unsichtbar, neue Einträge
  landeten deshalb immer im persönlichen Tresor. Die Auswahl erscheint wieder, beim Bearbeiten als Ordnerwahl.
- **Enter in der Vorschlagsliste:** Ein mit den Pfeiltasten markierter Vorschlag ließ sich nicht mit Enter
  übernehmen.
- Das Kopieren eines nicht geheimen Zusatzfelds im Eintrag schlug fehl.
- **Lesbarkeit:** Graue Hinweistexte und Adressen waren zu kontrastarm; alle Texte erfüllen jetzt den
  üblichen Mindestkontrast. Bei Tastaturbedienung ist der Fokus überall sichtbar.
- Die Einstellungsseite ordnete „Entsperren mit dem Gerät" und das Tastenkürzel in die Knopfzeile der
  Sicherheitseinstellungen ein; beide haben jetzt eigene Abschnitte.

## [2.8.0] - 2026-10-04

### Hinzugefügt
- **Entsperren mit dem Gerät:** Windows Hello, Touch ID oder ein Sicherheitsschlüssel lässt sich in den
  Einstellungen registrieren (nur im entsperrten Zustand, also nach PIN-Eingabe) und ersetzt danach den
  PIN: Auf dem Sperrschirm erscheint „Mit Gerät entsperren", ein kleines Fenster fragt das Gerät, der
  Server prüft die Signatur. Der PIN bleibt als Rückfall. Benötigt Server-Schnittstelle 3.
- **Starkes Passwort auf Registrierungsseiten:** Erkennt die Erweiterung ein Feld für ein neues Passwort
  (Registrierung, Passwortwechsel, Wiederholungsfeld), steht „Starkes Passwort erzeugen" oben in der
  Vorschlagsliste. Es füllt das Feld samt Wiederholung; beim Absenden folgt der Speichern-Hinweis.
- **Favoriten und „zuletzt verwendet":** Ohne Treffer für die aktuelle Seite zeigt das Popup zuerst die
  Favoriten, dann die fünf zuletzt verwendeten Einträge. Ein Stern in der Detailansicht schaltet den
  Favoriten um (derselbe wie im Web-Tresor); Passwort- und 2FA-Abrufe zählen als Verwendung.
- **Kontextmenü:** Rechtsklick in ein Eingabefeld → „OpenNIT Vault" → Eintrag → Benutzername, Passwort
  oder 2FA-Code einfügen. Hilft auf Seiten, deren Felder die automatische Erkennung nicht trifft.
- **Dunkler Modus für die Elemente auf der Seite:** Vorschlagsliste, Speichern-Hinweis und Passkey-Dialoge
  folgen jetzt dem Farbschema des Systems; bisher waren sie immer hell.
- Einstellungen und Popup erkennen die Server-Schnittstelle 3 (Favoriten, Geräte-Entsperrung).

### Behoben
- **Kein „Passwort speichern?" mehr, wenn die Seite schon einen Eintrag hat:** Der Hinweis erschien auch
  nach einer Anmeldung mit einem Zugang aus dem Tresor, sobald der erfasste Benutzername nicht exakt zum
  Eintrag passte – etwa bei mehrstufigen Anmeldungen, bei denen die Passwortseite kein Benutzerfeld mehr
  zeigt. Gibt es für die Seite bereits einen Eintrag, schlägt die Erweiterung das Speichern jetzt nie vor.
  „Passwort aktualisieren?" kommt weiterhin nur, wenn zum selben Benutzernamen nachweislich ein anderes
  Passwort verwendet wurde.

## [2.7.0] - 2026-09-24

### Hinzugefügt
- **Passkeys aus dem Tresor:** Fragt eine Webseite nach einem Passkey, bietet die Erweiterung die im
  OpenNIT-Tresor gespeicherten Passkeys für diese Seite an – als Dialog oder, bei der Autofill-Variante,
  direkt in der Vorschlagsliste am Benutzerfeld. Beim Registrieren eines neuen Passkeys fragt sie, ob er
  im Tresor (an einem bestehenden oder neuen Eintrag, persönlich oder im Team) abgelegt werden soll.
  „Browser verwenden" bleibt in jedem Dialog als Ausweg für die Passkeys des Browsers selbst. Der private
  Schlüssel verlässt den Server nie; die Erweiterung reicht nur Signaturen weiter. In der Detailansicht
  sind die Passkeys eines Eintrags sichtbar und löschbar. Benötigt Chrome 111 und Server-Schnittstelle 2.
- **„Passwort speichern?" und „Passwort aktualisieren?":** Nach dem Absenden einer Anmeldung, für die
  kein Eintrag existiert, erscheint oben rechts ein Hinweis mit Zielauswahl (persönlich, Ordner, Team).
  Wurde für einen bekannten Eintrag ein anderes Passwort verwendet, bietet die Erweiterung das
  Aktualisieren an – der Vergleich läuft auf dem Server, ohne dass das gespeicherte Passwort die
  Instanz verlässt. „Nie für diese Seite" merkt sich die Domain. Das erfasste Passwort liegt bis zur
  Entscheidung nur im Arbeitsspeicher der Erweiterung und verfällt nach 90 Sekunden.
- **Ziel beim Anlegen:** Neue Einträge lassen sich in einem Ordner oder in einem Team mit Schreibrecht
  anlegen; bisher landeten sie immer im persönlichen Tresor. Beim Bearbeiten lässt sich der Ordner
  innerhalb des bestehenden Tresors wechseln.
- **Zusatzfelder und Ablaufdatum:** Die Detailansicht zeigt das Ablaufdatum eines Eintrags (mit Hinweis
  ab 14 Tagen vorher) und lädt Zusatzfelder auf Abruf – geheime Felder maskiert, mit Anzeigen und
  Kopieren; der Abruf geheimer Felder steht im Audit-Log.
- **Passwort-Gesundheit:** Schwache und mehrfach verwendete Passwörter sind in Liste und Detailansicht
  markiert. Die Bewertung liefert der Server; Passwörter werden dafür nicht übertragen.
- **Tastenkürzel:** Strg + Umschalt + L (Mac: ⌘ + Umschalt + L) füllt die Anmeldung aus, wenn genau ein
  Eintrag zur Seite passt; sonst öffnet sich das Popup. Änderbar unter chrome://extensions/shortcuts.
- **Server-Stand sichtbar:** Die Einstellungen zeigen, ob der Server die Schnittstelle in der nötigen
  Fassung anbietet, und welche Funktionen sonst verborgen bleiben. Ein 2FA-Secret, das ein älterer
  Server verwirft, meldet die Erweiterung nach dem Speichern statt zu schweigen.

### Behoben
- **Mehrere Adressen je Eintrag bleiben erhalten:** Das Adressfeld beim Anlegen und Bearbeiten war ein
  einzeiliges URL-Feld; der Browser entfernte daraus die Zeilenumbrüche, sodass ein Eintrag mit mehreren
  Adressen beim Speichern zu einer zusammengeklebten Adresse wurde. Das Feld ist jetzt mehrzeilig
  (eine Adresse je Zeile), und der Server nimmt die Zeilen so an, wie der Web-Tresor sie speichert.

## [2.6.0] - 2026-09-24

### Hinzugefügt
- **2FA-Secret in der Erweiterung hinterlegen:** Beim Anlegen und Bearbeiten eines Eintrags gibt es
  ein Feld für das TOTP-Secret. Angenommen wird das Base32-Secret oder der `otpauth://`-Link, den ein
  Dienst als QR-Code zeigt (nur Standard-TOTP: SHA1, 6 Stellen, 30 s). Beim Bearbeiten bleibt ein
  vorhandenes Secret erhalten, solange das Feld leer bleibt; „Hinterlegtes 2FA-Secret entfernen" löscht
  es. Unbrauchbare Eingaben werden mit einer Meldung abgewiesen. Benötigt eine OpenNIT-Version, deren
  Erweiterungs-Schnittstelle das Feld `totp` annimmt.

### Behoben
- **Team-Einträge lassen sich wieder bearbeiten und löschen:** Der Server meldete auch mit Schreibrecht
  im Team „Nur Leserechte für dieses Team", weil er den Team-Schlüssel aus der Web-Sitzung holte, die
  es bei der Anmeldung per Token nicht gibt. Die Korrektur liegt im OpenNIT-Server (Erweiterungs-
  Schnittstelle); die Erweiterung blendet „Bearbeiten" und „Löschen" zusätzlich aus, wenn der Server
  für einen Team-Eintrag nur Leserecht meldet, statt erst beim Speichern zu scheitern.
- **Ablaufdatum bleibt beim Bearbeiten erhalten:** Ein in OpenNIT gesetztes Ablaufdatum ging beim
  Speichern aus der Erweiterung verloren (Korrektur im OpenNIT-Server).

## [2.5.0] - 2026-07-31

### Hinzugefügt
- **Einträge bearbeiten und löschen:** In der Detailansicht gibt es jetzt „Bearbeiten" und „Löschen".
  Beim Bearbeiten bleibt das Passwortfeld leer – wer es leer lässt, behält das gespeicherte Passwort;
  2FA-Secret und Ordner bleiben unangetastet. Für Team-Einträge greift das Schreibrecht des Teams.
- **Passwort-Generator einstellbar:** Länge (12–48) und Sonderzeichen lassen sich beim Anlegen wählen –
  hilfreich bei Seiten, die Sonderzeichen ablehnen.
- **2FA-Code wird für den nächsten Schritt bereitgelegt:** Nach dem Ausfüllen eines Eintrags mit 2FA
  landet beim nächsten 2FA-Feld automatisch ein **frischer** Code in der Zwischenablage – auch dann,
  wenn die Abfrage erst auf einer Folgeseite kommt (z. B. Microsoft-Anmeldung). Einfügen genügt mit
  Strg + V; der bisherige Inhalt der Zwischenablage wird dabei überschrieben und der Code nach 30
  Sekunden wieder entfernt. Abschaltbar unter „Sicherheit → 2FA-Code beim Anmelden bereitlegen".

### Sicherheit
- **Passwort für mehrstufige Logins nicht mehr auf der Festplatte:** Verteilt eine Anmeldung Benutzername
  und Passwort auf zwei Schritte, wurde das Passwort bisher im lokalen Speicher der Erweiterung abgelegt –
  und blieb dort liegen, wenn der zweite Schritt nie erreicht wurde. Es wird jetzt nur noch im Arbeits-
  speicher gehalten, an den jeweiligen Tab gebunden und nach 30 Sekunden bzw. beim Sperren verworfen.
- **Warnung bei fremder Domain greift zuverlässiger:** Ein Eintrag für `vpn.firma.de` galt auf `firma.de`
  fälschlich als passend, sodass die Warnung ausblieb. Zuordnung und Warnung nutzen jetzt dieselbe Regel:
  nur die hinterlegte Adresse selbst und deren Unteradressen gelten als passend.
- **Weniger Berechtigungen:** `scripting` und `activeTab` werden nicht mehr angefordert – beide wurden
  nicht benötigt.
- **Passwort-Generator:** Der Zufall für die Mischreihenfolge wird jetzt getrennt von der Zeichenauswahl
  gezogen, und die Zeichenwahl ist gleichverteilt.
- Notizen werden beim Kopieren wie andere Geheimnisse behandelt und nach 30 Sekunden aus der
  Zwischenablage entfernt.

### Geändert
- **Benutzername immer sichtbar:** Das Auge zum Ausblenden des Benutzernamens in der Detailansicht ist
  entfallen – ein Benutzername ist kein Geheimnis. Das Passwort bleibt weiterhin maskiert.
- **Vorschläge weichen der Seite:** Sobald in ein Feld getippt wird, verschwindet die Vault-Liste –
  darunter erscheint typischerweise die Suche der Seite selbst. Bei Feldern, die erkennbar eine eigene
  Auswahlliste öffnen (etwa Benutzer-Auswahlfelder), erscheinen gar keine Vault-Vorschläge mehr.
  Ausdrücklich als Anmeldefeld ausgezeichnete Felder sind davon ausgenommen.
- **Anmeldung nur noch per SSO:** Das Feld für den manuell erzeugten API-Token samt „Verbindung testen"
  ist aus den Einstellungen entfernt. Die Verbindung entsteht ausschließlich über „Mit OpenNIT anmelden".
  Ein aus einer früheren Version übernommener Token wird beim Update aus dem lokalen Speicher gelöscht;
  wer bisher nur damit verbunden war, meldet sich einmal per SSO an.

### Behoben
- **Restlaufzeit des 2FA-Codes wird wieder korrekt angezeigt:** Der Countdown blieb am Ende eines
  Zeitfensters stehen und lief mit der Zeit aus dem Takt. Er rechnet nun gegen den tatsächlichen
  Ablaufzeitpunkt und holt den neuen Code beim Wechsel genau einmal nach. Lässt sich kein neuer Code
  laden (Tresor gesperrt oder Verbindung weg), zeigt die Anzeige das an, statt auf einem abgelaufenen
  Wert stehen zu bleiben.
- **Neuen Eintrag anlegen funktioniert wieder nach SSO-Anmeldung:** Das Speichern eines im Popup
  erzeugten Passworts brach bisher mit „Nicht konfiguriert." ab, wenn die Erweiterung über
  „Mit OpenNIT anmelden" verbunden war – es wurde ausschließlich der manuelle Token akzeptiert.
  Das Anlegen nutzt nun denselben Zugang wie alle übrigen Aufrufe (inkl. automatischer
  Token-Erneuerung). Ist der Tresor gesperrt, erscheint die PIN-Abfrage statt einer Fehlermeldung.

## [2.4.0] - 2026-07-01

### Hinzugefügt
- **SSO-Anmeldung (OAuth 2.0 + PKCE):** „Mit OpenNIT anmelden" – Anmeldung wie an OpenNIT
  (lokal + 2FA / Microsoft 365 / Keycloak) über `chrome.identity`. Die Erweiterung erhält kurzlebige
  Access-Tokens und einen langlebigen, **rotierenden** Refresh-Token; der Zugang wird automatisch erneuert.
  „Abmelden" widerruft die Sitzung serverseitig.
- Der bisherige **manuelle Token** bleibt als „Erweitert"-Option erhalten (Kiosk/Headless).

### Sicherheit
- Kurzlebige Access-Tokens + Refresh-Token-**Rotation mit Reuse-Detection** (bei Wiederverwendung eines
  bereits rotierten Tokens wird die gesamte Sitzungskette widerrufen).

## [2.3.0] - 2026-07-01

### Sicherheit
- **Token-Härtung:** Bei aktivem Tresor-PIN wird die PIN-Sperre nun **serverseitig erzwungen** – die
  Endpunkte für Einträge/Passwort/TOTP liefern erst nach frischer PIN-Entsperrung Daten. Ein gestohlener
  Token allein ist damit wertlos, solange keine gültige Entsperrung vorliegt (neuer `POST /unlock`
  mit Fensterdauer, `POST /lock` zum sofortigen Sperren).
- **HTTPS-Zwang:** In den Einstellungen werden nur noch `https://`-Adressen akzeptiert (Ausnahme:
  `localhost`) – verhindert Klartext-Übertragung von Token und Passwörtern.
- **Warnung bei fremder Domain:** „Auf dieser Seite ausfüllen" warnt, wenn die aktive Seite nicht zur
  hinterlegten Adresse des Eintrags passt.

### Geändert
- Die Einstellung „PIN-Sperre" legt nur noch die **Dauer** der Entsperrung fest (die Option „Aus" entfällt,
  da die Sperre bei gesetztem Tresor-PIN serverseitig gilt).

## [2.2.2] - 2026-07-01

### Geändert
- Fester Name **„OpenNIT Vault"** (unabhängig vom Instanznamen).
- Berechtigung **`tabs` entfernt** – die aktive Tab-Adresse ist bereits durch die Website-Berechtigungen
  abgedeckt; die Warnung „Browserverlauf lesen" entfällt.

## [2.2.0] - 2026-07-01

### Hinzugefügt
- **PIN-Sperre** mit demselben PIN wie der Web-Tresor, konfigurierbare Sperrdauer (5 Min / 15 Min /
  1 Std / bis der Browser geschlossen wird).
- **Passwort-Generator** und Anzeigen-Auge beim Anlegen.
- **Notizen** in der Detailansicht (anzeigen/kopieren) und in der Suche.
- **Zwischenablage-Auto-Clear** nach dem Kopieren (abschaltbar).
- **Tastatur-Navigation** in der Liste und **Dark Mode**.

## [2.1.0] - 2026-06-30

### Hinzugefügt
- **Detailansicht** je Eintrag mit Anzeigen/Kopieren von Benutzername und Passwort sowie 2FA-Code.
- **Favicons** der hinterlegten Seiten (serverseitig gecacht).

### Behoben
- Klick auf einen Eintrag öffnet nun die Detailansicht.
- Vorschlags-Dropdown an das Design der Erweiterung angeglichen.

## [2.0.0]

### Hinzugefügt
- Erstveröffentlichung: Autofill für Benutzer-, Passwort- und 2FA-Felder, Popup mit Liste/Suche,
  Anlegen neuer Einträge, Einstellungen für Server-URL und Token.
