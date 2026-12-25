# Browser

## Chrome und andere Chromium-Browser

Die Erweiterung wird für **Chrome** entwickelt und getestet (Manifest V3). Das Paket aus `./build.sh`
läuft unverändert in **Edge, Brave, Vivaldi und Opera**, weil sie dieselbe Erweiterungsplattform nutzen.
Die Tests laufen in Chromium.

Aus dem Chrome Web Store lässt sich die Erweiterung auch in Edge, Brave und Vivaldi installieren. Sie
behält dabei ihre Kennung, die Anmeldung an OpenNIT funktioniert ohne weitere Einrichtung.

## Microsoft Edge Add-ons

Für einen eigenen Eintrag bei Microsoft Edge Add-ons ist kein anderer Code nötig:

1. Paket bauen (`./build.sh`) oder aus der Veröffentlichung auf GitHub laden.
2. Im [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/) eine neue Erweiterung
   anlegen und dasselbe ZIP hochladen. Texte und Bilder liegen unter `store/`.
3. **Rücksprungadresse am Server eintragen.** Edge vergibt für den eigenen Store-Eintrag eine andere
   Kennung als der Chrome Web Store. OpenNIT erlaubt ohne Einstellung nur die Kennung aus dem Chrome Web
   Store. Betreiber tragen deshalb unter Administration → **Vault-Erweiterung** zusätzlich
   `https://<Edge-Kennung>.chromiumapp.org/` ein. Die Kennung steht nach der Veröffentlichung in
   `edge://extensions`.

Solange es den Eintrag nicht gibt, ist die Installation aus dem Chrome Web Store der einfachere Weg für
Edge.

## Firefox

Firefox wird **nicht unterstützt**. Die Erweiterung ist dort nicht lauffähig und wurde dort nicht getestet.
Für eine Firefox-Fassung wäre nötig:

| Stelle | Chrome | Firefox | Aufwand |
|--------|--------|---------|---------|
| Hintergrunddienst | `background.service_worker` (Modul) | `background.scripts` (Ereignisseite); einen Service Worker gibt es für Erweiterungen dort nicht | Zweites Manifest beim Bauen. Der Code in `bg/` ist bereits so geschrieben, dass er nach einem Neustart aus dem Sitzungsspeicher weiterarbeitet. |
| Zwischenablage | `chrome.offscreen` mit eigenem Dokument | `offscreen` fehlt; die Ereignisseite darf selbst in die Zwischenablage schreiben | `bg/clipboard.js` braucht einen zweiten Weg. |
| Rahmen der Erweiterung | `use_dynamic_url`, `sender.documentId` | Die Adresse ist je Installation zufällig; `documentId` fehlt | `bg/inpage.js` muss die Zuordnung der Marke ohne `documentId` lösen. |
| Sichtbarkeitsprüfung | `IntersectionObserver` mit `trackVisibility` | fehlt | Ohne diese Prüfung nimmt die Liste auf der Webseite keine Klicks an; es bleibt das Ausfüllen über Popup und Tastenkürzel. Für Firefox braucht es einen anderen Nachweis der Sichtbarkeit. |
| Anmeldung | Rücksprung an `https://<Kennung>.chromiumapp.org/` | Rücksprung an `https://<Kennung>.extensions.allizom.org/` | Der Betreiber muss diese Adresse am Server eintragen; ob OpenNIT sie annimmt, ist zu prüfen. |
| Passkeys | `world: MAIN` im Manifest | ab Firefox 128 | zu prüfen |
| Entsperren mit dem Gerät | WebAuthn in einer Seite der Erweiterung mit `chrome-extension://…` als Relying Party | andere Herkunft (`moz-extension://…`), Verhalten ungeklärt | Zu prüfen, auch am Server; der PIN bleibt in jedem Fall. |
| Manifest | – | `browser_specific_settings.gecko.id` | Zweites Manifest beim Bauen. |

Das ist eine Einschätzung aus der Dokumentation der Browser, keine erprobte Anleitung. Eine Firefox-Fassung
braucht einen eigenen Testlauf in Firefox, bevor sie jemand mit echten Zugangsdaten benutzt.

## Safari

Nicht unterstützt. Safari verlangt eine in eine macOS- oder iOS-App verpackte Erweiterung.
