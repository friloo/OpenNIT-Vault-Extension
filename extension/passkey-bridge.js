'use strict';

/*
 * OpenNIT Vault – Passkey-Brücke (isolierte Welt, ab document_start)
 *
 * Nimmt die WebAuthn-Anfragen des Seitenskripts entgegen und reicht sie an den
 * Hintergrunddienst weiter. Der prüft die Relying Party gegen die Adresse, die der
 * Browser für die Seite meldet, und bestellt den Dialog. Auswahl und Speichern
 * laufen in einem Rahmen der Erweiterung; hier kommen nur das Ergebnis und die
 * Signatur an, die ohnehin für die Seite bestimmt sind.
 */
(function () {
    if (window.__onvPasskeyBridge || window.top !== window) return;
    window.__onvPasskeyBridge = true;

    const REQ = '__onv_passkey_req__';
    const RES = '__onv_passkey_res__';
    let apiVersion = null;
    const active = new Map(); // id -> { close() }
    const CANCELLED = () => ({ ok: false, name: 'NotAllowedError', error: 'Abgebrochen' });

    function send(msg) {
        return new Promise(resolve => {
            try { chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError ? null : r)); }
            catch (e) { resolve(null); }
        });
    }
    // Die Antwort geht nur an ein Dokument dieser Herkunft – nicht an eines, zu dem das
    // Fenster inzwischen gewechselt haben könnte.
    const ownOrigin = (location.origin && location.origin !== 'null') ? location.origin : '*';
    function reply(id, result) { window.postMessage({ [RES]: true, id, result }, ownOrigin); }

    async function serverReady() {
        if (apiVersion === null) {
            // Aus dem Zwischenspeicher des Hintergrunddienstes – ohne Statusabfrage je Seite.
            const v = await send({ type: 'GET_API_VERSION' });
            apiVersion = Number((v && v.apiVersion) || 0);
        }
        return apiVersion >= 2;
    }

    // Antwort des Hintergrunddienstes auf eine Bestellung: sofortiges Ergebnis,
    // Dialog im Rahmen, Vorschläge am Feld oder Dialog des Browsers.
    function settle(id, r, p) {
        if (!r) return { fallback: true };
        if (r.result) return r.result;
        if (r.conditional) {
            // Autofill-Variante: Die Passkeys erscheinen in der Vorschlagsliste am
            // Benutzerfeld (content/main.js); hier nur den Auftrag bereithalten.
            return new Promise(resolve => {
                const state = {
                    rpId: p.rpId, challenge: p.challenge, allow: p.allowCredentials || [],
                    resolve(res) { if (window.__onvConditionalPasskey === state) window.__onvConditionalPasskey = null; resolve(res); },
                };
                window.__onvConditionalPasskey = state;
                active.set(id, { close() { if (window.__onvConditionalPasskey === state) window.__onvConditionalPasskey = null; } });
            });
        }
        if (r.token) {
            return new Promise(resolve => {
                const h = VaultFrames.create(r.token, 'modal', {
                    on(ev, msg) { if (ev === 'result') resolve(msg.result || CANCELLED()); },
                    // ohne Ergebnis geschlossen (Tresor gesperrt, Seite wechselt): wie abgebrochen
                    onClose() { resolve(CANCELLED()); },
                });
                active.set(id, { close() { h.remove(); } });
            });
        }
        return { fallback: true };
    }

    async function handleGet(id, p) {
        const r = await send({ type: 'INPAGE_OPEN', kind: 'passkey-get', rpId: p.rpId, challenge: p.challenge, allow: p.allowCredentials || [], mediation: p.mediation });
        return settle(id, r, p);
    }
    async function handleCreate(id, p) {
        const r = await send({
            type: 'INPAGE_OPEN', kind: 'passkey-create', rpId: p.rpId, rpName: p.rpName || '', challenge: p.challenge,
            userHandle: p.userHandle, userName: p.userName || '', userDisplay: p.userDisplay || '', exclude: p.excludeCredentials || [],
        });
        return settle(id, r, p);
    }

    // ── Nachrichten des Seitenskripts ──────────────────────────────────────
    window.addEventListener('message', async e => {
        if (e.source !== window || !e.data || !e.data[REQ]) return;
        const { id, kind, payload } = e.data;
        if (kind === 'cancel') {
            const a = active.get(id);
            if (a) { a.close(); active.delete(id); }
            return;
        }
        let result;
        try {
            result = kind === 'get' ? await handleGet(id, payload || {})
                   : kind === 'create' ? await handleCreate(id, payload || {})
                   : kind === 'available' ? { available: await serverReady() }
                   : { fallback: true };
        } catch (err) {
            result = { fallback: true };
        }
        active.delete(id);
        reply(id, result);
    });
})();
