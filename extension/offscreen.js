'use strict';
// Schreibt für den Hintergrunddienst in die Zwischenablage. Nachrichten von
// Inhaltsskripten (also aus dem Prozess einer Webseite) haben einen Tab als
// Absender und werden nicht angenommen.
//
// Dieses Dokument hat nie den Fokus und keine Nutzereingabe. `navigator.clipboard`
// verweigert deshalb immer; es bleibt `execCommand('copy')`, das die Berechtigung
// `clipboardWrite` braucht. Die Antwort sagt, ob das Kopieren gelungen ist.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen' || sender.tab || sender.id !== chrome.runtime.id) return;
    if (msg.type === 'CLIP_WRITE') {
        const ta = /** @type {HTMLTextAreaElement} */ (document.getElementById('t'));
        // Leeren heißt: ein Leerzeichen ablegen. Eine leere Auswahl kopiert nichts.
        ta.value = String(msg.text || '') || ' ';
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy') === true; } catch (e) { /* ignore */ }
        ta.value = '';
        sendResponse({ ok });
    }
});
