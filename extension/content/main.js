'use strict';

/*
 * OpenNIT Vault – Inhaltsskript
 *
 * Verbindet die Felder der Seite mit dem Tresor: fordert die Vorschlagsliste an,
 * füllt aus, was der Hintergrunddienst schickt, legt 2FA-Codes bereit und meldet
 * abgesendete Anmeldungen. Dieses Skript läuft im Prozess der Webseite. Es bekommt
 * deshalb nur, was ohnehin in die Seite geschrieben wird: Titel und Benutzernamen
 * der Einträge sieht es nie, ein Passwort erst in dem Moment, in dem es ins Feld kommt.
 */
(function () {
if (window.__vaultInjected) return;
window.__vaultInjected = true;

const F = VaultFields;
const IS_TOP = window.top === window;   // eingebettete Rahmen bekommen nur Vorschläge für ihre eigene Adresse
let currentField = null;
/** Offene Vorschlagsliste: Hülle, Feld, und ob mit den Pfeiltasten gewählt wurde. */
let drop = null;
let showGen = 0;
let askingFor = null;           // Feld, für das gerade eine Liste angefordert wird
let typedField = null;          // Feld, in das der Nutzer zuletzt selbst getippt hat
let fillingInProgress = false;  // unterdrückt die Tipp-Erkennung beim Autofill
let pendingFillInFlight = false; // der Auftrag wird beim Abholen verbraucht – nur einmal gleichzeitig

function send(msg) {
    return new Promise(resolve => {
        try { chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError ? null : r)); }
        catch (e) { resolve(null); }
    });
}

// ── Events ──────────────────────────────────────────────────────────────────
function init() {
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('submit', onSubmitCapture, true);
    window.addEventListener('scroll', repositionDrop, true);
    window.addEventListener('resize', repositionDrop, true);
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg) return;
        // Rundfrage vor dem Ausfüllen: Welche Rahmen haben Anmeldefelder?
        if (msg.type === 'VAULT_PROBE') {
            const f = F.findLoginFields();
            if (IS_TOP || f.user || f.pass) send({ type: 'PROBE_REPLY', nonce: msg.nonce, user: !!f.user, pass: !!f.pass });
            return;
        }
        // Der Hintergrunddienst schickt das Passwort nur an Rahmen, die es bekommen dürfen.
        if (msg.type === 'VAULT_FILL') {
            if (msg.token) {
                // aus der Vorschlagsliste: am Feld, an dem sie hängt
                if (!drop || drop.handle.token !== msg.token) return;
                sendResponse(fillAt(drop.field, msg));
            } else {
                sendResponse(fillFromPopup(msg));
            }
            return;
        }
        if (msg.type === 'VAULT_INSERT') {
            const el = /** @type {HTMLElement} */ (F.deepActiveElement());
            let inserted = false;
            if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
                if (el.isContentEditable) { try { document.execCommand('insertText', false, msg.value); } catch (e) { /* ignore */ } }
                else setFieldValue(el, msg.value);
                inserted = true;
            }
            sendResponse({ inserted });
            return;
        }
        // Der Tresor wurde eben entsperrt: Steht der Fokus noch in einem Anmeldefeld,
        // ersetzt die Vorschlagsliste den Hinweis „Tresor gesperrt".
        if (msg.type === 'VAULT_UNLOCKED') {
            const el = F.deepActiveElement();
            if (el && document.hasFocus() && F.isLoginField(el)) maybeShow(el, true);
            else hideDrop();
        }
    });
    // Nach einem Seitenwechsel liegt ggf. eine erfasste Anmeldung vom vorigen Schritt vor.
    if (IS_TOP) setTimeout(checkCapture, 600);
}

// Vom Popup oder per Tastenkürzel angestoßenes Ausfüllen (ohne fokussiertes Feld):
// bestes Passwort-/Benutzerfeld der Seite suchen und befüllen.
function fillFromPopup(msg) {
    const f = F.findLoginFields();
    // In einem Rahmen ohne Anmeldefelder gibt es nichts zu tun.
    if (!IS_TOP && !f.user && !f.pass) return { filled: false };
    if (f.user && msg.username) setFieldValue(f.user, msg.username);
    if (f.pass && msg.password) setFieldValue(f.pass, msg.password);
    // Ein Rahmen meldet sich nur, wenn bei ihm selbst ein 2FA-Feld steht – sonst
    // erschiene der Hinweis doppelt, einmal von der Hauptseite und einmal aus dem Rahmen.
    if (msg.has_totp && msg.id != null) {
        const otp = F.findOtpFields(f.pass || f.user || document.body);
        if (IS_TOP || otp.length) totpAfterFill(msg.id, otp);
    }
    // Ohne Passwortfeld merkt der Hintergrunddienst das Passwort für den nächsten Schritt vor.
    return { filled: !!(f.user || f.pass), pending: !f.pass && !!msg.password };
}

// Aus der Vorschlagsliste: Benutzername und Passwort rund um das Feld mit dem Fokus.
function fillAt(focused, msg) {
    const kind = F.fieldKind(focused) || 'username';
    let userField = null, passField = null;
    if (kind === 'password') { passField = focused; userField = F.findUsernameField(focused); }
    else { userField = focused; passField = F.findPasswordField(focused); }

    if (userField && msg.username) setFieldValue(userField, msg.username);
    if (passField) setFieldValue(passField, msg.password || '');
    // Der 2FA-Schritt folgt oft erst nach dem Absenden – ggf. auf der nächsten Seite.
    // Vorgemerkt hat den Eintrag bereits der Hintergrunddienst.
    if (msg.has_totp && msg.id != null) totpAfterFill(msg.id, F.findOtpFields(passField || userField || focused));
    return { filled: true, pending: !passField };
}

function onFocusIn(e) {
    // Beim Betreten des 2FA-Feldes einen frischen Code bereitlegen.
    if (F.isOtpField(e.target) && F.isVisible(e.target)) serveArmedTotp([e.target], false);
    // Setzt das Ausfüllen selbst den Fokus, soll die Liste nicht erneut aufgehen.
    if (fillingInProgress || quietRefocus) return;
    maybeShow(e.target);
}
function onPointerDown(e) {
    if (drop && drop.handle.host.contains(e.target)) return;
    maybeShow(e.target);
}

// Sobald der Nutzer selbst tippt, gehört der Platz unter dem Feld der Seite –
// dort erscheint typischerweise deren eigene Suche. Das Feld bleibt bis zum
// Leeren gesperrt, damit ein erneuter Klick die Liste nicht zurückholt.
function onInput(e) {
    const el = e.target;
    if (fillingInProgress || !el || !el.value) {
        if (el && !el.value && typedField === el) typedField = null;
        return;
    }
    typedField = el;
    if (el === currentField) hideDrop();
}
function isTypingSuppressed(el) { return el === typedField && !!el.value; }

function maybeShow(el, force) {
    if (!F.isLoginField(el) || !F.isVisible(el)) return;
    // Eigene Vorschlagsliste der Seite hat Vorrang.
    if (F.hasOwnSuggestionList(el) && !F.isDeclaredLoginField(el)) return;
    if (isTypingSuppressed(el)) return;
    currentField = el;
    showSuggestions(el, force);
}
function onFocusOut(e) {
    const blurred = e.target;
    setTimeout(() => {
        const active = document.activeElement;
        if (active === blurred || active === currentField || (drop && drop.handle.host === active)) return;
        hideDrop();
        currentField = null;
    }, 200);
}
function onDocClick(e) {
    if (drop && drop.handle.host.contains(e.target)) return;
    if (e.target === currentField) return;
    hideDrop();
    // Absenden per Knopf (auch ohne <form>): das Passwortfeld im selben Bereich erfassen.
    const btn = e.isTrusted && e.target && e.target.closest ? e.target.closest('button,input[type="submit"],[role="button"]') : null;
    if (btn && F.isVisible(btn) && F.looksLikeSubmit(btn)) {
        const pw = F.findPasswordField(btn);
        if (pw && pw.value) captureFrom(pw);
    }
}
function onKeyDown(e) {
    // Nur echte Tastendrücke zählen – nachgestellte der Seite nicht.
    if (!e.isTrusted) return;
    if (e.key === 'Enter' && e.target && F.isPasswordField(e.target)) captureFrom(e.target);
    if (!drop) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Die Liste übernimmt die Tastatur. Gewählt wird dort, im Rahmen der Erweiterung:
        // Enter und die Pfeiltasten kommen bei ihm an, nicht mehr hier.
        e.preventDefault();
        drop.handle.focus();
    } else if (e.key === 'Escape') {
        hideDrop();
        currentField = null;
    }
}

// ── Vorschläge ──────────────────────────────────────────────────────────────
// Was die Liste zeigt, entscheidet der Hintergrunddienst anhand der Adresse, die der
// Browser für diesen Rahmen meldet. Hierher kommt nur eine Marke für den Rahmen.
function showSuggestions(field, force) {
    if (!force && ((drop && drop.field === field) || askingFor === field)) return;
    const gen = ++showGen;
    askingFor = field;
    const mode = F.fieldKind(field) === 'otp' ? 'otp' : 'login';
    const cond = mode === 'login' && IS_TOP ? window.__onvConditionalPasskey : null;
    send({
        type: 'INPAGE_OPEN', kind: 'list', mode,
        newPassword: mode === 'login' && F.isNewPasswordField(field),
        sure: sureLoginField(field),
        cond: cond ? { rpId: cond.rpId, challenge: cond.challenge, allow: cond.allow } : null,
    }).then(resp => {
        if (askingFor === field) askingFor = null;
        const token = resp && resp.token;
        if (gen !== showGen) { if (token) send({ type: 'INPAGE_CLOSE', token }); return; }
        if (!token) { hideDrop(); return; }
        if (!field.isConnected || !F.isVisible(field)) { send({ type: 'INPAGE_CLOSE', token }); return; }
        renderDrop(field, token);
    });
}

// Ist der Tresor gesperrt und weiß die Erweiterung nichts über die Adresse, erscheint
// der Hinweis nur an Feldern, die sicher zu einer Anmeldung gehören: Passwortfeld
// (kein neues Passwort), vom Seitenautor ausgezeichnetes Feld oder Benutzerfeld mit
// einem Passwortfeld im selben Formular.
function sureLoginField(field) {
    if (F.isPasswordField(field)) return !F.isNewPasswordField(field);
    if (F.isDeclaredLoginField(field)) return true;
    return F.isUsernameField(field) && !!F.findPasswordField(field);
}

function renderDrop(field, token) {
    hideDrop();
    const rect = field.getBoundingClientRect();
    if (rect.width === 0) { send({ type: 'INPAGE_CLOSE', token }); return; }
    const mine = { handle: null, field };
    mine.handle = VaultFrames.create(token, 'list', {
        rect,
        anchor: field,
        on(ev, msg) {
            if (ev === 'refocus') quietFocus(field);
            else if (ev === 'otp') fillOtp(field, msg.code);
            else if (ev === 'generate') fillGeneratedPassword(field);
            else if (ev === 'passkey') {
                const c = window.__onvConditionalPasskey;
                if (c) c.resolve(msg.result);
            }
        },
        onClose(hadFocus) {
            if (drop === mine) drop = null;
            // Lag die Tastatur in der Liste, geht sie zurück ins Feld.
            if (hadFocus) quietFocus(field);
        },
    });
    drop = mine;
}
// Fokus zurück ins Feld, ohne dass die Liste deshalb erneut aufgeht.
let quietRefocus = false;
function quietFocus(field) {
    if (!field || !field.isConnected) return;
    quietRefocus = true;
    try { field.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    quietRefocus = false;
}
function hideDrop() {
    showGen++;
    askingFor = null;
    if (!drop) return;
    const h = drop.handle;
    drop = null;
    h.remove();
}
function repositionDrop() {
    if (!drop) return;
    const r = drop.field.getBoundingClientRect();
    if (r.width === 0) { hideDrop(); return; }
    drop.handle.place(r);
}

// Neues Passwort erzeugen und in das Feld sowie dessen Wiederholung setzen.
// Beim Absenden bietet die Erweiterung dann das Speichern an.
function fillGeneratedPassword(field) {
    const pw = VaultGen.generate(VaultGen.DEFAULT_LENGTH, true);
    const targets = [field].concat(F.collectInputs(F.scopeOf(field)).filter(f => f !== field && F.isPasswordField(f) && F.isVisible(f)));
    targets.forEach(f => setFieldValue(f, pw));
    try { field.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}

// ── 2FA-Code für den nächsten Schritt bereitlegen ───────────────────────────
// Nach dem Ausfüllen eines Eintrags mit 2FA bleibt der Eintrag kurz vorgemerkt.
// Taucht danach ein 2FA-Feld auf – auf derselben oder einer Folgeseite –, landet
// ein frischer Code in der Zwischenablage, sodass Strg+V genügt. Kopieren und
// Anzeigen übernimmt der Hintergrunddienst; hierher kommt der Code nur, wenn er
// in ein 2FA-Feld geschrieben wird.
const TOTP_RECOPY_MS = 5000;          // Mindestabstand zwischen zwei Kopiervorgängen
let lastTotpCopy = 0;
let totpRequestPending = false;  // Fokus und Seiten-Scan können gleichzeitig auslösen
const totpServedFields = new WeakSet();

function totpAfterFill(entryId, fields) {
    send({ type: 'TOTP_AFTER_FILL', id: entryId, fill: fields.length > 0 }).then(r => {
        if (!r || !r.ok) return;
        lastTotpCopy = Date.now();
        if (r.code && fields.length) distributeOtp(fields, r.code);
    });
}

/**
 * Automatischer Weg: nur kopieren und anzeigen. Ins Feld geschrieben wird ein Code
 * ausschließlich, wenn der Nutzer den Eintrag selbst ausgewählt hat.
 *
 * @param {Element[]} fields  erkannte 2FA-Felder
 * @param {boolean} oncePerField  true beim automatischen Auftauchen (je Feld einmal),
 *                                false beim Fokussieren – dort darf nach Ablauf des
 *                                Codes erneut ein frischer kopiert werden.
 */
function serveArmedTotp(fields, oncePerField) {
    const relevant = oncePerField ? fields.filter(f => !totpServedFields.has(f)) : fields;
    if (!relevant.length || totpRequestPending) return;
    if (Date.now() - lastTotpCopy < TOTP_RECOPY_MS) return;
    totpRequestPending = true;
    // Der Hintergrunddienst entscheidet: nur für den Tab der Anmeldung, in einem
    // eingebetteten Rahmen nur für Einträge seiner eigenen Adresse, und nur wenn eingeschaltet.
    send({ type: 'TOTP_FOR_FIELD' }).then(r => {
        totpRequestPending = false;
        if (!r || !r.ok) return;
        relevant.forEach(f => totpServedFields.add(f));
        lastTotpCopy = Date.now();
    });
}

// Aus der Liste am 2FA-Feld gewählt: Der Code kommt in genau dieses Feld.
function fillOtp(field, code) {
    if (!code) return;
    const group = F.segmentGroup(field);
    if (group.length >= 4) distributeOtp(group, code);
    else setFieldValue(field, String(code));
    lastTotpCopy = Date.now();
}

function distributeOtp(fields, code) {
    const digits = String(code).replace(/\s+/g, '').split('');
    if (fields.length >= digits.length && fields.length > 1) {
        fields.forEach((f, i) => setFieldValue(f, digits[i] || ''));
        const last = fields[Math.min(digits.length, fields.length) - 1];
        if (last) last.focus({ preventScroll: true });
    } else {
        setFieldValue(fields[0], String(code).replace(/\s+/g, ''));
    }
}

// Wert über den nativen Setter setzen und die üblichen Ereignisse auslösen, damit
// auch React, Vue und Angular die Eingabe übernehmen.
function setFieldValue(field, value) {
    fillingInProgress = true;
    try {
        field.focus({ preventScroll: true });
        const proto = (typeof HTMLTextAreaElement !== 'undefined' && field instanceof HTMLTextAreaElement)
            ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value');
        if (setter && setter.set) setter.set.call(field, value); else field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
        field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
        field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        field.dispatchEvent(new Event('blur', { bubbles: true }));
    } catch (e) { /* ignore */ }
    fillingInProgress = false;
}

// ── Mehrstufiger Login: Passwort/2FA nach dem Erscheinen bedienen ────────────
// Der Scan ist entkoppelt vom Mutations-Takt: eine Seite kann pro Sekunde
// hunderte Mutationen erzeugen, die Feldsuche läuft davon unabhängig gedrosselt.
const SCAN_DEBOUNCE_MS = 250;
let scanTimer = null;

function scanForPendingWork() {
    const inputs = F.collectInputs(document).filter(F.isVisible);

    const otps = inputs.filter(F.isOtpField);
    if (otps.length) serveArmedTotp(otps, true);

    const pw = inputs.filter(F.isPasswordField);
    if (!pw.length || pendingFillInFlight) return;
    pendingFillInFlight = true;
    send({ type: 'TAKE_PENDING_FILL' }).then(resp => {
        pendingFillInFlight = false;
        const p = resp && resp.fill;
        if (!p) return;
        pw.forEach(f => setFieldValue(f, p.pw));
        if (p.user) {
            const uf = F.findUsernameField(pw[0]);
            if (uf && !uf.value) setFieldValue(uf, p.user);
        }
    });
}

const observer = new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; scanForPendingWork(); }, SCAN_DEBOUNCE_MS);
});
try { observer.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
// Bei einem Seitenwechsel steht das 2FA-Feld oft schon im ersten Rendering.
scanForPendingWork();

// ── „Passwort speichern / aktualisieren?" ───────────────────────────────────
// Beim Absenden einer Anmeldung wandern Benutzername und Passwort in den
// Hintergrunddienst (nur im Arbeitsspeicher, je Tab, 90 s). Kurz darauf – auf dieser
// oder der nächsten Seite – fragt die Seite nach, ob daraus ein Hinweis wird. Den
// Hinweis zeigt ein Rahmen der Erweiterung; die Seite erfährt nicht, was er anbietet.
let captureSent = 0;
let captureCheck = false;

function onSubmitCapture(e) {
    const form = e.target;
    if (!e.isTrusted || !form || !form.querySelector) return;
    const pw = F.collectInputs(form).find(F.isPasswordField);
    if (pw && pw.value) captureFrom(pw);
}
function captureFrom(passField) {
    if (!IS_TOP || fillingInProgress) return;
    const pw = passField.value;
    if (!pw || Date.now() - captureSent < 1500) return;
    const userField = F.findUsernameField(passField);
    const user = userField ? String(userField.value || '').trim() : '';
    captureSent = Date.now();
    send({ type: 'SET_PENDING_CAPTURE', data: { user, pw } });
    // Bleibt die Seite (SPA), erscheint der Hinweis hier; sonst auf der Folgeseite.
    setTimeout(checkCapture, 1200);
}
function checkCapture() {
    if (captureCheck || VaultFrames.find('save')) return;
    captureCheck = true;
    send({ type: 'TAKE_PENDING_CAPTURE' }).then(resp => {
        captureCheck = false;
        if (resp && resp.token) VaultFrames.create(resp.token, 'save');
    });
}

init();
})();
