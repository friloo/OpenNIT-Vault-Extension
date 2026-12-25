'use strict';

/*
 * OpenNIT Vault – Rahmen der Erweiterung auf der Webseite
 *
 * Vorschlagsliste, Speichern-Hinweis, Passkey-Dialoge und Meldungen zeigt die
 * Erweiterung in einem eigenen Rahmen (inpage.html). Dieses Skript läuft im Prozess
 * der Webseite und kennt den Inhalt nicht: Es legt nur die Hülle an, bestimmt ihre
 * Lage und Größe und nimmt Ereignisse des Hintergrunddienstes entgegen. Die Hülle
 * liegt in einem geschlossenen Shadow-DOM, damit die Seite den Rahmen weder findet
 * noch umgestaltet.
 *
 * Die Hülle selbst ist ein Element der Seite. Verändert ein Skript der Seite sie –
 * anderes Aussehen, andere Stelle im Dokument –, verschwindet der Rahmen: Was die
 * Seite umgestaltet hat, soll niemand mehr anklicken. Unabhängig davon prüft der
 * Rahmen selbst, ob er unverdeckt und in normaler Größe zu sehen ist.
 */
var VaultFrames = (function () {
    /** @type {Map<string, any>} */
    const open = new Map();
    // Lage und Sichtbarkeit stehen mit `!important` im Element selbst, damit ein
    // Stylesheet der Seite die Hülle weder verschieben noch unsichtbar machen kann.
    const HOST_CSS = 'all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;'
        + 'opacity:1!important;visibility:visible!important;pointer-events:auto!important;transform:none!important;filter:none!important;clip-path:none!important;';
    const dark = () => !!(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
    const shadow = () => (dark() ? '0 1px 2px rgba(0,0,0,.5),0 10px 28px rgba(0,0,0,.55)' : '0 1px 2px rgba(17,24,39,.10),0 8px 24px rgba(17,24,39,.14)');

    // Die Wurzel des Dokuments über den Getter des Browsers: `document.documentElement`
    // ließe sich durch ein Element mit diesem Namen überdecken.
    const rootGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'documentElement').get;
    const rootEl = () => rootGetter.call(document);
    /** @type {WeakMap<Element, string>} was die Erweiterung zuletzt selbst gesetzt hat */
    const ownStyle = new WeakMap();

    function set(host, props) {
        Object.keys(props).forEach(k => host.style.setProperty(k, props[k], 'important'));
        ownStyle.set(host, host.getAttribute('style') || '');
    }
    /**
     * Hat die Seite die Hülle angefasst? Es zählen Lage im Dokument und Aussehen. Weitere
     * Attribute (wie sie andere Erweiterungen an Elemente hängen) richten gegen die
     * Angaben im Element nichts aus und gelten nicht als Eingriff.
     */
    function tampered(host) {
        return host.parentNode !== rootEl() || host.getAttribute('style') !== ownStyle.get(host);
    }
    function send(msg) {
        try { chrome.runtime.sendMessage(msg, () => { void chrome.runtime.lastError; }); } catch (e) { /* Erweiterung neu geladen */ }
    }

    /**
     * @param {string} token  Marke des Hintergrunddienstes für diese Ansicht
     * @param {'list'|'save'|'modal'|'toast'} kind
     * @param {{rect?: DOMRect, on?: (ev: string, msg: any) => void, onClose?: (hadFocus: boolean) => void}} [opts]
     */
    function create(token, kind, opts) {
        opts = opts || {};
        closeKind(kind);
        const host = document.createElement('div');
        host.style.cssText = HOST_CSS;
        ownStyle.set(host, host.getAttribute('style') || '');
        const root = host.attachShadow({ mode: 'closed' });
        /** @type {MutationObserver|null} */
        let watcher = null;
        const frame = document.createElement('iframe');
        frame.title = 'OpenNIT Vault';
        frame.style.cssText = 'display:block;width:100%;height:100%;border:0;margin:0;padding:0;background:transparent;'
            + (kind === 'modal' ? '' : 'border-radius:10px;box-shadow:' + (kind === 'toast' ? '0 4px 16px rgba(0,0,0,.35)' : shadow()) + ';');
        const handle = {
            token, kind, host, frame,
            /** Lage unter einem Feld der Seite (nur Liste). */
            place(rect) {
                set(host, { top: (rect.bottom + 4) + 'px', left: rect.left + 'px', width: Math.max(rect.width, 300) + 'px' });
            },
            /** Entfernt die Hülle und meldet die Ansicht ab. */
            remove() {
                if (open.get(token) !== handle) return;
                open.delete(token);
                const hadFocus = document.activeElement === host;
                if (watcher) watcher.disconnect();
                host.remove();
                send({ type: 'INPAGE_CLOSE', token });
                if (opts.onClose) opts.onClose(hadFocus);
            },
            // vom Hintergrunddienst geschlossen: nicht zurückmelden
            closed() {
                if (open.get(token) !== handle) return;
                open.delete(token);
                const hadFocus = document.activeElement === host;
                if (watcher) watcher.disconnect();
                host.remove();
                if (opts.onClose) opts.onClose(hadFocus);
            },
            /** Gibt dem Rahmen die Tastatur (Pfeiltasten in der Liste). */
            focus() { try { frame.focus(); } catch (e) { /* ignore */ } },
            event(ev, msg) {
                if (ev === 'size') { size(handle, msg); return; }
                if (ev === 'close') { handle.closed(); return; }
                if (opts.on) opts.on(ev, msg);
            },
        };
        if (kind === 'list') {
            set(host, { height: '46px' });
            if (opts.rect) handle.place(opts.rect);
        } else if (kind === 'save') {
            set(host, { top: '16px', right: '16px', width: 'min(340px, calc(100vw - 32px))', height: '150px' });
        } else if (kind === 'modal') {
            set(host, { top: '0', left: '0', width: '100vw', height: '100vh' });
        } else {
            set(host, { bottom: '18px', right: '18px', width: '200px', height: '40px' });
        }
        // Die Adresse ist nur dem Browser bekannt (use_dynamic_url); die Marke im
        // Anhang gilt für genau einen Rahmen in diesem Tab.
        frame.src = chrome.runtime.getURL('inpage.html') + '#' + encodeURIComponent(token);
        root.appendChild(frame);
        rootEl().appendChild(host);
        open.set(token, handle);
        // Fasst die Seite die Hülle an, verschwindet der Rahmen.
        watcher = new MutationObserver(() => { if (tampered(host)) handle.remove(); });
        watcher.observe(host, { attributes: true, attributeFilter: ['style'] });
        watcher.observe(rootEl(), { childList: true });
        // Ein Dialog übernimmt die Tastatur; Liste und Hinweis lassen den Fokus im Feld.
        if (kind === 'modal') setTimeout(() => { try { frame.focus(); } catch (e) { /* ignore */ } }, 50);
        return handle;
    }
    function size(handle, msg) {
        const w = Number(msg.w) || 0, h = Number(msg.h) || 0;
        if (handle.kind === 'list' || handle.kind === 'save') { if (h > 0) set(handle.host, { height: h + 'px' }); }
        else if (handle.kind === 'toast') { if (w > 0 && h > 0) set(handle.host, { width: w + 'px', height: h + 'px' }); }
    }
    function find(kind) {
        for (const h of open.values()) if (h.kind === kind) return h;
        return null;
    }
    function closeKind(kind) {
        for (const h of Array.from(open.values())) if (h.kind === kind) h.remove();
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg) return;
        // Maßstab des Hauptfensters, an dem ein Rahmen prüft, ob er verkleinert wurde.
        if (msg.type === 'VAULT_SCALE') {
            if (window.top === window) sendResponse({ dpr: window.devicePixelRatio });
            return;
        }
        if (msg.type === 'INPAGE_EVENT') {
            const h = open.get(String(msg.token || ''));
            if (h) h.event(msg.ev, msg);
        } else if (msg.type === 'VAULT_TOAST' && window.top === window && msg.token) {
            create(String(msg.token), 'toast');
        }
    });

    return { create, find, closeKind };
})();
