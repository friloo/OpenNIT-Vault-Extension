'use strict';
// Schreibt für den Hintergrunddienst in die Zwischenablage. Nachrichten von
// Inhaltsskripten (also aus dem Prozess einer Webseite) haben einen Tab als
// Absender und werden nicht angenommen.
chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || msg.target !== 'offscreen' || sender.tab || sender.id !== chrome.runtime.id) return;
    if (msg.type === 'CLIP_WRITE') {
        const text = msg.text || '';
        // Bevorzugt die Clipboard-API; Fallback über execCommand.
        Promise.resolve()
            .then(() => navigator.clipboard.writeText(text))
            .catch(() => {
                const ta = /** @type {HTMLTextAreaElement} */ (document.getElementById('t'));
                ta.value = text || ' ';
                ta.select();
                try { document.execCommand('copy'); } catch (e) { /* ignore */ }
                ta.value = '';
            });
    }
});
