'use strict';

/*
 * OpenNIT Vault – Content-Script
 * Robuste Erkennung von Passwort-, Benutzer-/E-Mail- und TOTP-Feldern
 * inkl. Shadow-DOM, dynamischen Formularen, mehrstufigen Logins und
 * segmentierten OTP-Eingaben. Autofill via nativem Value-Setter + Events
 * (framework-kompatibel: React/Vue/Angular).
 */
if (!window.__vaultInjected) {
window.__vaultInjected = true;

const DROPDOWN_ID = '__vault_dropdown__';
let appLabel = 'Vault';
let currentField = null;
let showGen = 0;
let typedField = null;          // Feld, in das der Nutzer zuletzt selbst getippt hat
let fillingInProgress = false;  // unterdrückt die Tipp-Erkennung beim Autofill
let pendingFillInFlight = false; // der Auftrag wird beim Abholen verbraucht – nur einmal gleichzeitig

// ── Heuristik-Muster ────────────────────────────────────────────────────────
const RE_USER     = /(user(name|id)?|login|logon|sign[-_ ]?in|account|konto|benutzer|kennung|anmeld|e[-_ ]?mail|email|mail|uid|userid|handle|identifier|ident\b|loginid)/i;
const RE_USER_NEG = /(search|suche|query|coupon|promo|voucher|gift|zip|postal|plz|phone|tel|mobile|firstname|lastname|first[-_ ]?name|last[-_ ]?name|vorname|nachname|street|strasse|address|adresse|city|stadt|country|land|company|firma|captcha|amount|menge|quantity|qty)/i;
const RE_PASS     = /(pass(word|wort)?|pwd|passwd|kennwort|passphrase)/i;
const RE_PASS_NEG = /(hint|frage|question|reminder|recovery|forgot|vergessen)/i;
const RE_OTP      = /(otp|totp|2fa|mfa|one[-_ ]?time|einmal|verification|verify|verifizier|authenticat|auth[-_ ]?code|security[-_ ]?code|sms[-_ ]?code|passcode|one_?time_?code|2[-_ ]?step|two[-_ ]?factor|bestätigungscode|einmalkennwort|einmalpasswort)/i;
const RE_CODEONLY = /(\b|_)(code|pin|token)(\b|_)/i;

// ── Farben: aus theme.js, folgen dem Farbschema des Systems ─────────────────
const T = VaultTheme.current();
const C = {
    bg: T.bg, line: T.line, sep: T.line, text: T.ink, muted: T.muted, hover: T.surface, footer: T.hover,
    teamBg: T.tagBg, teamText: T.tagInk, brand: T.brand, chipBg: T.okBg, chipLine: T.okBg, chipText: T.okInk,
    pkBg: T.brandPale, pkText: T.brand, tile: T.surface, tileText: T.tagInk, shadow: T.shadow, empty: T.faint,
};

// ── kleine Helfer ───────────────────────────────────────────────────────────
function lc(s) { return String(s || '').toLowerCase(); }
function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function vaultClipCopy(text) {
    // Ohne frische Nutzerinteraktion verweigert der Browser den direkten Zugriff;
    // dann schreibt der Hintergrund über das Offscreen-Dokument.
    navigator.clipboard.writeText(text).catch(() => {
        try { chrome.runtime.sendMessage({ type: 'CLIP_WRITE', text: text }); } catch (e) { /* ignore */ }
    });
    try { chrome.runtime.sendMessage({ type: 'SCHEDULE_CLIP_CLEAR', text: text }); } catch (e) { /* ignore */ }
}
function attr(el, n) { try { return el.getAttribute(n) || ''; } catch { return ''; } }
function ac(el) { return lc(attr(el, 'autocomplete')); }

function isVisible(el) {
    if (!el) return false;
    if (el.disabled || el.readOnly) return false;
    if (lc(el.type) === 'hidden') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return false;
    if (parseFloat(s.opacity || '1') === 0) return false;
    return true;
}

function labelText(el) {
    const parts = [];
    try {
        if (el.id) {
            const sel = (window.CSS && CSS.escape) ? CSS.escape(el.id) : el.id;
            const l = document.querySelector('label[for="' + sel + '"]');
            if (l) parts.push(l.textContent);
        }
    } catch {}
    const wrap = el.closest ? el.closest('label') : null;
    if (wrap) parts.push(wrap.textContent);
    const lb = attr(el, 'aria-labelledby');
    if (lb) lb.split(/\s+/).forEach(id => { const n = document.getElementById(id); if (n) parts.push(n.textContent); });
    return parts.join(' ').slice(0, 200);
}

function sig(el) {
    return lc([
        el.name, el.id, attr(el, 'autocomplete'), el.placeholder,
        attr(el, 'aria-label'), el.title, attr(el, 'data-testid'),
        attr(el, 'ng-model'), el.className, labelText(el),
    ].join(' '));
}

function isTextLike(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    return ['text', 'email', 'tel', 'search', 'url', 'number', ''].includes(lc(el.type || 'text'));
}

// ── Feld-Klassifikation ─────────────────────────────────────────────────────
function isPasswordField(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    if (lc(el.type) === 'password') return true;
    const a = ac(el);
    if (a.includes('current-password') || a.includes('new-password')) return true;
    // sichtbar geschaltetes Passwortfeld (type=text)
    if (isTextLike(el)) {
        const s = sig(el);
        if (RE_PASS.test(s) && !RE_PASS_NEG.test(s) && !RE_USER.test(lc(el.name + ' ' + el.id))) return true;
    }
    return false;
}

// Feld für ein NEUES Passwort (Registrierung, Passwortwechsel): ausgezeichnet
// per autocomplete, erkennbar am Namen oder an einem zweiten Passwortfeld
// (Wiederholung) im selben Bereich.
const RE_NEWPW = /(new|neu|confirm|repeat|wiederhol|best(ä|ae)tig|register|signup|sign[-_ ]?up|create|anlegen|verify)/i;
function isNewPasswordField(el) {
    if (!isPasswordField(el)) return false;
    const a = ac(el);
    if (a.includes('current-password')) return false;
    if (a.includes('new-password')) return true;
    if (RE_NEWPW.test(sig(el))) return true;
    return collectInputs(scopeOf(el)).filter(f => f !== el && isPasswordField(f) && isVisible(f)).length >= 1;
}

function isOtpField(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    const t = lc(el.type);
    if (['password', 'checkbox', 'radio', 'submit', 'button', 'file', 'hidden', 'range', 'color', 'date'].includes(t)) return false;
    if (ac(el).includes('one-time-code')) return true;
    const s = sig(el);
    const ml = parseInt(attr(el, 'maxlength') || '0', 10);
    const pat = lc(attr(el, 'pattern'));
    const numeric = lc(el.inputMode || '') === 'numeric' || pat.includes('0-9') || pat.includes('\\d') || t === 'number' || t === 'tel';
    if (RE_OTP.test(s)) return true;
    if (RE_CODEONLY.test(s) && (numeric || (ml > 0 && ml <= 8))) return true;
    // segmentierte OTP-Eingabe (mehrere 1-Zeichen-Felder)
    if (ml === 1 && numeric) return segmentGroup(el).length >= 4;
    return false;
}

function isUsernameField(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    const t = lc(el.type || 'text');
    if (['password', 'submit', 'button', 'hidden', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'date', 'datetime-local', 'month', 'week', 'time'].includes(t)) return false;
    if (isOtpField(el)) return false;
    const a = ac(el);
    if (a.includes('username') || a === 'email') return true;
    if (t === 'email') return true;
    const s = sig(el);
    return RE_USER.test(s) && !RE_USER_NEG.test(s);
}

// Felder, die eine eigene Vorschlagsliste unter sich aufklappen (ARIA-Combobox,
// <input list>). Dort verdeckt unser Dropdown die Treffer der Seite.
function hasOwnSuggestionList(el) {
    if (!el) return false;
    if (attr(el, 'list')) return true;                                  // datalist
    const isCombo = lc(attr(el, 'role')) === 'combobox'
        || !!(el.closest && el.closest('[role="combobox"]'));
    if (!isCombo) return false;
    const auto = lc(attr(el, 'aria-autocomplete'));
    if (auto === 'list' || auto === 'both') return true;
    // Verweist die Combobox auf ein eigenes Listenelement bzw. meldet ihren
    // Auf-/Zuklapp-Zustand, hat sie eine eigene Trefferliste.
    return !!(attr(el, 'aria-controls') || attr(el, 'aria-owns') || attr(el, 'aria-expanded'));
}

// Vom Seitenautor ausdrücklich als Login-Feld ausgezeichnet – wiegt schwerer als
// die Combobox-Erkennung, damit echte Anmeldeformulare weiter Vorschläge bekommen.
function isDeclaredLoginField(el) {
    const a = ac(el);
    return a.includes('username') || a.includes('password') || a.includes('one-time-code');
}

function isLoginField(el) { return isPasswordField(el) || isUsernameField(el) || isOtpField(el); }
function fieldKind(el) {
    if (isPasswordField(el)) return 'password';
    if (isOtpField(el)) return 'otp';
    if (isUsernameField(el)) return 'username';
    return null;
}

// ── Shadow-DOM-fähige Feldsammlung ──────────────────────────────────────────
function collectInputs(container) {
    const out = [];
    const visit = (root) => {
        let nodes;
        try { nodes = root.querySelectorAll('input, textarea'); } catch { nodes = []; }
        nodes.forEach(n => out.push(n));
        let all;
        try { all = root.querySelectorAll('*'); } catch { all = []; }
        all.forEach(n => { if (n.shadowRoot) visit(n.shadowRoot); });
    };
    visit(container || document);
    return out;
}

function scopeOf(field) {
    const form = field.closest ? field.closest('form') : null;
    if (form) return form;
    const root = field.getRootNode ? field.getRootNode() : null;
    if (root && root.host && root.host.closest) {
        const f = root.host.closest('form');
        if (f) return f;
    }
    return document.body;
}

function segmentGroup(el) {
    const parent = el.parentElement;
    if (!parent) return [el];
    const sibs = [...parent.querySelectorAll('input')].filter(i => parseInt(attr(i, 'maxlength') || '0', 10) === 1);
    return sibs.length >= 4 ? sibs : [el];
}

function findUsernameField(ref) {
    const inputs = collectInputs(scopeOf(ref)).filter(isVisible);
    const idx = inputs.indexOf(ref);
    for (let i = idx - 1; i >= 0; i--) if (isUsernameField(inputs[i])) return inputs[i];
    for (let i = idx + 1; i < inputs.length; i++) if (isUsernameField(inputs[i])) return inputs[i];
    // positionaler Fallback: Textfeld direkt vor dem Passwort
    for (let i = idx - 1; i >= 0; i--) if (isTextLike(inputs[i]) && !isOtpField(inputs[i])) return inputs[i];
    return null;
}

function findPasswordField(ref) {
    const inputs = collectInputs(scopeOf(ref));
    const vis = inputs.filter(isVisible);
    return vis.find(isPasswordField) || inputs.find(isPasswordField) || null;
}

function findOtpFields(ref) {
    return collectInputs(scopeOf(ref)).filter(el => isVisible(el) && isOtpField(el));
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
        if (msg && msg.type === 'VAULT_FILL') {
            fillFromPopup(msg);
            sendResponse({ ok: true });
            return true;
        }
        if (msg && msg.type === 'VAULT_INSERT') {
            const el = deepActiveElement();
            if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
                if (el.isContentEditable) { try { document.execCommand('insertText', false, msg.value); } catch {} }
                else setFieldValue(el, msg.value);
                sendResponse({ ok: true });
            } else {
                vaultClipCopy(msg.value);
                showToastNotice(msg.kind === 'user' ? 'Benutzername kopiert' : 'In die Zwischenablage kopiert');
                sendResponse({ ok: true, copied: true });
            }
            return true;
        }
        // Der Tresor wurde eben entsperrt: Steht der Fokus noch in einem Anmeldefeld,
        // ersetzt die Vorschlagsliste den Hinweis „Tresor gesperrt".
        if (msg && msg.type === 'VAULT_UNLOCKED') {
            const el = deepActiveElement();
            if (el && document.hasFocus() && isLoginField(el)) maybeShow(el);
            else hideDrop();
        }
    });
    chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, resp => { if (resp && resp.app_name) appLabel = resp.app_name; });
    // Nach einem Seitenwechsel liegt ggf. eine erfasste Anmeldung vom vorigen Schritt vor.
    if (window.top === window) setTimeout(checkCapture, 600);
}

// Aktives Element auch hinter offenen Shadow-Roots.
function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
}

// Vom Popup angestoßenes Ausfüllen (ohne fokussiertes Feld): bestes
// Passwort-/Benutzerfeld der Seite suchen und befüllen.
function fillFromPopup(msg) {
    const inputs = collectInputs(document).filter(isVisible);
    const passField = inputs.find(isPasswordField) || null;
    let userField = passField ? findUsernameField(passField) : null;
    if (!userField) userField = inputs.find(isUsernameField) || null;

    if (userField && msg.username) setFieldValue(userField, msg.username);
    if (passField && msg.password) setFieldValue(passField, msg.password);
    else if (msg.password) chrome.runtime.sendMessage({ type: 'SET_PENDING_FILL', id: msg.id, pw: msg.password, user: msg.username || '' });

    if (msg.has_totp && msg.id != null) {
        armTotp(msg.id);
        deliverTotp(msg.id, findOtpFields(passField || userField || document.body));
    }
}

function onFocusIn(e) {
    // Beim Betreten des 2FA-Feldes einen frischen Code bereitlegen.
    if (isOtpField(e.target) && isVisible(e.target)) serveArmedTotp([e.target], false);
    maybeShow(e.target);
}
function onPointerDown(e) {
    const drop = document.getElementById(DROPDOWN_ID);
    if (drop && drop.contains(e.target)) return;
    maybeShow(e.target);
}

// Sobald der Nutzer selbst tippt, gehört der Platz unter dem Feld der Seite –
// dort erscheint typischerweise deren eigene Suche. Das Feld bleibt bis zum
// Leeren gesperrt, damit ein erneuter Klick das Dropdown nicht zurückholt.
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

function maybeShow(el) {
    if (!isLoginField(el) || !isVisible(el)) return;
    // Eigene Vorschlagsliste der Seite hat Vorrang.
    if (hasOwnSuggestionList(el) && !isDeclaredLoginField(el)) return;
    if (isTypingSuppressed(el)) return;
    currentField = el;
    showSuggestions(el);
}
function onFocusOut(e) {
    const blurred = e.target;
    setTimeout(() => {
        const active = document.activeElement;
        const drop = document.getElementById(DROPDOWN_ID);
        if (active === blurred || active === currentField || (drop && drop.contains(active))) return;
        hideDrop();
        currentField = null;
    }, 200);
}
function onDocClick(e) {
    const drop = document.getElementById(DROPDOWN_ID);
    if (drop && drop.contains(e.target)) return;
    if (e.target === currentField) return;
    hideDrop();
    // Absenden per Knopf (auch ohne <form>): das Passwortfeld im selben Bereich erfassen.
    const btn = e.target && e.target.closest ? e.target.closest('button,input[type="submit"],[role="button"]') : null;
    if (btn && isVisible(btn) && looksLikeSubmit(btn)) {
        const pw = findPasswordField(btn);
        if (pw && pw.value) captureFrom(pw);
    }
}
// Nur Knöpfe, die eine Anmeldung/Registrierung absenden – keine „Passwort
// anzeigen"-Schalter und keine Links.
const RE_SUBMIT_TXT = /(log ?in|sign ?in|sign ?up|anmeld|einlogg|registr|weiter|next|continue|submit|senden|absenden|konto erstellen|create account|speichern|save|fortfahren)/i;
const RE_TOGGLE_TXT = /(show|hide|anzeigen|verbergen|toggle|eye|sichtbar|reveal)/i;
function looksLikeSubmit(btn) {
    const kind = lc(attr(btn, 'type'));
    if (btn.tagName === 'A' || kind === 'reset' || kind === 'checkbox' || kind === 'button' && !btn.closest('form')) return false;
    const txt = (btn.textContent || '') + ' ' + attr(btn, 'aria-label') + ' ' + attr(btn, 'title') + ' ' + attr(btn, 'value');
    if (RE_TOGGLE_TXT.test(txt)) return false;
    return kind === 'submit' || RE_SUBMIT_TXT.test(txt);
}
function onKeyDown(e) {
    if (e.key === 'Enter' && e.target && isPasswordField(e.target)) captureFrom(e.target);
    const drop = document.getElementById(DROPDOWN_ID);
    if (!drop) return;
    const items = [...drop.querySelectorAll('.vi')];
    if (!items.length) return;
    let idx = items.findIndex(i => i.classList.contains('selected'));
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(items, idx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(items, idx - 1); }
    else if (e.key === 'Enter' && idx >= 0) {
        e.preventDefault();
        items[idx].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    }
    else if (e.key === 'Escape') { hideDrop(); currentField = null; }
}
function setSelected(items, idx) {
    items.forEach(i => i.classList.remove('selected'));
    const next = items[Math.max(0, Math.min(idx, items.length - 1))];
    if (next) { next.classList.add('selected'); next.scrollIntoView({ block: 'nearest' }); }
}

// ── Vorschläge ──────────────────────────────────────────────────────────────
function showSuggestions(field) {
    const gen = ++showGen;
    const mode = fieldKind(field) === 'otp' ? 'otp' : 'login';
    const offerGen = mode === 'login' && isNewPasswordField(field);
    chrome.runtime.sendMessage({ type: 'GET_MATCHING_ENTRIES', url: location.href }, resp => {
        if (gen !== showGen) return;
        let entries = (resp && resp.entries || []).filter(e => VaultUrl.matches(e.url, location.href));
        if (mode === 'otp') entries = entries.filter(e => e.has_totp);
        const cond = mode === 'login' ? window.__onvConditionalPasskey : null;
        const locked = !!(resp && resp.locked) && wantsLockedHint(field);
        if (!entries.length && !offerGen && !locked && !(cond && cond.passkeys && cond.passkeys.length)) { hideDrop(); return; }
        if (document.contains(field) && isVisible(field)) renderDrop(field, entries, mode, offerGen, locked);
    });
}

// Gesperrt lässt sich nicht sagen, ob es für die Seite einen Eintrag gibt. Der
// Hinweis erscheint deshalb nur an Feldern, die sicher zu einer Anmeldung gehören:
// Passwortfeld (kein neues Passwort), vom Seitenautor ausgezeichnetes Feld oder
// Benutzerfeld mit einem Passwortfeld im selben Formular.
function wantsLockedHint(field) {
    if (isPasswordField(field)) return !isNewPasswordField(field);
    if (isDeclaredLoginField(field)) return true;
    return isUsernameField(field) && !!findPasswordField(field);
}

// Neues Passwort erzeugen und in das Feld sowie dessen Wiederholung setzen.
// Beim Absenden bietet die Erweiterung dann das Speichern an.
function fillGeneratedPassword(field) {
    const pw = VaultGen.generate(VaultGen.DEFAULT_LENGTH, true);
    const targets = [field].concat(collectInputs(scopeOf(field)).filter(f => f !== field && isPasswordField(f) && isVisible(f)));
    targets.forEach(f => setFieldValue(f, pw));
    try { field.focus({ preventScroll: true }); } catch {}
    showToastNotice('Starkes Passwort eingesetzt – nach dem Absenden bietet ' + appLabel + ' das Speichern an');
}

function repositionDrop() {
    const drop = document.getElementById(DROPDOWN_ID);
    if (!drop || !currentField) return;
    const r = currentField.getBoundingClientRect();
    if (r.width === 0) { hideDrop(); return; }
    drop.style.top = (r.bottom + 2) + 'px';
    drop.style.left = r.left + 'px';
    drop.style.width = Math.max(r.width, 300) + 'px';
}

function renderDrop(field, entries, mode, offerGen, locked) {
    hideDrop();
    const rect = field.getBoundingClientRect();
    if (rect.width === 0) return;

    const drop = document.createElement('div');
    drop.id = DROPDOWN_ID;
    Object.assign(drop.style, {
        position: 'fixed', top: (rect.bottom + 4) + 'px', left: rect.left + 'px',
        width: Math.max(rect.width, 300) + 'px', background: C.bg, border: '1px solid ' + C.line,
        borderRadius: '10px', boxShadow: C.shadow, zIndex: '2147483647',
        fontFamily: VaultTheme.FONT, fontSize: '13px', lineHeight: '1.35',
        overflow: 'hidden', maxHeight: '320px', overflowY: 'auto', color: C.text,
    });

    // Hover-/Auswahl-Highlight (scoped auf unser Dropdown – page-safe)
    const styleEl = document.createElement('style');
    styleEl.textContent = '#' + DROPDOWN_ID + ' .vi:hover,#' + DROPDOWN_ID + ' .vi.selected{background:' + C.hover + ' !important;}';
    drop.appendChild(styleEl);

    const hd = document.createElement('div');
    Object.assign(hd.style, {
        padding: '8px 12px', background: C.bg, borderBottom: '1px solid ' + C.line,
        display: 'flex', alignItems: 'center', gap: '8px',
    });
    hd.innerHTML = VaultTheme.wordmarkHtml(T, 16)
        + '<span style="margin-left:auto;font-size:11px;color:' + C.muted + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'
        + (mode === 'otp' ? '2FA-Code' : esc(appLabel)) + '</span>';
    drop.appendChild(hd);

    // Neues Passwort: Generator als ersten Vorschlag anbieten.
    if (offerGen) {
        const item = document.createElement('div');
        item.className = 'vi';
        Object.assign(item.style, {
            padding: '9px 13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px',
            borderBottom: '1px solid ' + C.sep, background: C.bg,
        });
        item.innerHTML = '<span style="width:26px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;background:' + C.chipBg + ';color:' + C.chipText + ';flex-shrink:0;">'
            + '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></span>'
            + '<div style="flex:1;min-width:0;"><div style="font-weight:600;color:' + C.text + ';font-size:12.5px;">Starkes Passwort erzeugen</div>'
            + '<div style="color:' + C.muted + ';font-size:11px;">' + VaultGen.DEFAULT_LENGTH + ' Zeichen, Buchstaben, Ziffern und Sonderzeichen</div></div>';
        item.addEventListener('mouseenter', () => {
            [...drop.querySelectorAll('.vi')].forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
        });
        item.addEventListener('mousedown', ev => { ev.preventDefault(); ev.stopPropagation(); hideDrop(); fillGeneratedPassword(field); });
        drop.appendChild(item);
    }

    // Wartet die Seite auf einen Passkey (Autofill-Variante), stehen die
    // Passkeys des Tresors für diese Domain oben in der Liste.
    const cond = mode === 'login' ? window.__onvConditionalPasskey : null;
    if (cond && cond.passkeys && cond.passkeys.length) {
        cond.passkeys.forEach(k => {
            const item = document.createElement('div');
            item.className = 'vi';
            Object.assign(item.style, {
                padding: '9px 13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px',
                borderBottom: '1px solid ' + C.sep, background: C.bg,
            });
            item.innerHTML = '<span style="width:26px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;background:' + C.pkBg + ';color:' + C.pkText + ';flex-shrink:0;">'
                + '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.85 12.15 19 4"/><path d="M18 5l2 2"/><path d="M15 8l2 2"/></svg></span>'
                + '<div style="flex:1;min-width:0;"><div style="font-weight:600;color:' + C.text + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;">' + esc(k.title) + '</div>'
                + '<div style="color:' + C.pkText + ';font-size:11px;font-weight:600;">Mit Passkey anmelden' + (k.user_display || k.user_name ? ' &middot; ' + esc(k.user_display || k.user_name) : '') + '</div></div>'
                + (k.team_name ? '<span style="font-size:11px;background:' + C.teamBg + ';color:' + C.teamText + ';border-radius:10px;padding:2px 8px;white-space:nowrap;flex-shrink:0;font-weight:500;">' + esc(k.team_name) + '</span>' : '');
            item.addEventListener('mouseenter', () => {
                [...drop.querySelectorAll('.vi')].forEach(i => i.classList.remove('selected'));
                item.classList.add('selected');
            });
            item.addEventListener('mousedown', ev => { ev.preventDefault(); ev.stopPropagation(); hideDrop(); cond.choose(k); });
            drop.appendChild(item);
        });
    }

    // Tresor gesperrt: statt der Einträge eine Zeile, die das Entsperren öffnet.
    if (locked) {
        const item = document.createElement('div');
        item.className = 'vi';
        Object.assign(item.style, {
            padding: '9px 13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px',
            borderBottom: '1px solid ' + C.sep, background: C.bg,
        });
        item.innerHTML = '<span style="width:26px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;background:' + C.tile + ';color:' + C.tileText + ';flex-shrink:0;">'
            + '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>'
            + '<div style="flex:1;min-width:0;"><div style="font-weight:600;color:' + C.text + ';font-size:12.5px;">Tresor gesperrt</div>'
            + '<div style="color:' + C.brand + ';font-size:11px;font-weight:600;">Hier entsperren</div></div>';
        item.addEventListener('mouseenter', () => {
            [...drop.querySelectorAll('.vi')].forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
        });
        item.addEventListener('mousedown', ev => {
            ev.preventDefault(); ev.stopPropagation();
            try { chrome.runtime.sendMessage({ type: 'OPEN_POPUP' }); } catch (e) { /* ignore */ }
        });
        drop.appendChild(item);
    }

    entries.forEach(entry => {
        const item = document.createElement('div');
        item.className = 'vi';
        item.dataset.id = entry.id;
        Object.assign(item.style, {
            padding: '9px 13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px',
            borderBottom: '1px solid ' + C.sep, background: C.bg, transition: 'background .1s',
        });

        const favSpan = document.createElement('span');
        Object.assign(favSpan.style, {
            width: '26px', height: '26px', borderRadius: '6px', display: 'inline-flex', alignItems: 'center',
            justifyContent: 'center', fontSize: '12px', fontWeight: '600', flexShrink: '0', overflow: 'hidden',
            background: C.tile, color: C.tileText,
        });
        favSpan.textContent = (entry.title || '?').charAt(0).toUpperCase();
        // Serverseitig gecachtes Favicon nachladen (kein externer Call)
        if (entry.has_favicon) {
            chrome.runtime.sendMessage({ type: 'GET_FAVICON', id: entry.id }, r => {
                if (r && r.dataUrl) {
                    favSpan.innerHTML = '<img src="' + r.dataUrl + '" alt="" style="width:16px;height:16px;object-fit:contain;">';
                }
            });
        }

        const team = entry.team_name
            ? '<span style="font-size:11px;background:' + C.teamBg + ';color:' + C.teamText + ';border-radius:10px;padding:2px 8px;white-space:nowrap;flex-shrink:0;font-weight:500;">' + esc(entry.team_name) + '</span>'
            : '';
        const sub = mode === 'otp'
            ? '<span style="color:' + C.brand + ';font-size:11px;font-weight:600;">2FA-Code einfügen</span>'
            : '<div style="color:' + C.muted + ';font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (esc(entry.username) || '<em style="color:' + C.empty + '">Kein Benutzername</em>') + '</div>';

        const info = document.createElement('div');
        info.style.cssText = 'flex:1;min-width:0;';
        info.innerHTML = '<div style="font-weight:600;color:' + C.text + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;">'
            + esc(entry.title) + '</div>' + sub;

        item.appendChild(favSpan);
        item.appendChild(info);
        if (team) {
            const t = document.createElement('span');
            t.innerHTML = team;
            item.appendChild(t.firstChild);
        }

        item.addEventListener('mouseenter', () => {
            [...drop.querySelectorAll('.vi')].forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
        });

        // optionaler 2FA-Chip im Login-Modus
        if (mode === 'login' && entry.has_totp) {
            const chip = document.createElement('button');
            Object.assign(chip.style, {
                background: C.chipBg, border: '1px solid ' + C.chipLine, borderRadius: '10px', padding: '2px 8px',
                fontSize: '11px', fontWeight: '500', color: C.chipText, cursor: 'pointer', flexShrink: '0',
                letterSpacing: '.03em', fontFamily: 'inherit',
            });
            chip.textContent = '2FA';
            chip.title = '2FA-Code kopieren';
            chip.addEventListener('mousedown', ev => {
                ev.preventDefault(); ev.stopPropagation();
                chrome.runtime.sendMessage({ type: 'GET_TOTP', id: entry.id }, r => {
                    if (r && r.code) { vaultClipCopy(r.code); showTotpNotification(r.code, r.remaining); }
                });
            });
            item.appendChild(chip);
        }

        item.addEventListener('mousedown', ev => {
            if (ev.target.tagName === 'BUTTON') return;
            ev.preventDefault(); ev.stopPropagation();
            if (mode === 'otp') fillOtp(field, entry);
            else fillEntry(entry, field);
            hideDrop();
        });
        drop.appendChild(item);
    });

    const ft = document.createElement('div');
    Object.assign(ft.style, { padding: '5px 12px', color: C.muted, fontSize: '10px', textAlign: 'center', background: C.footer, borderTop: '1px solid ' + C.line });
    ft.innerHTML = '&uarr;&darr; Navigieren &middot; Enter Ausw&auml;hlen &middot; Esc Schlie&szlig;en';
    drop.appendChild(ft);

    document.documentElement.appendChild(drop);
}

function hideDrop() {
    const d = document.getElementById(DROPDOWN_ID);
    if (d) d.remove();
}

// ── Befüllen ────────────────────────────────────────────────────────────────
async function fillEntry(entry, focused) {
    let pw = '';
    try { const r = await chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id: entry.id }); pw = (r && r.password) || ''; } catch {}

    const kind = fieldKind(focused) || 'username';
    let userField = null, passField = null;
    if (kind === 'password') { passField = focused; userField = findUsernameField(focused); }
    else { userField = focused; passField = findPasswordField(focused); }

    if (userField && entry.username) setFieldValue(userField, entry.username);
    if (passField) setFieldValue(passField, pw);
    else chrome.runtime.sendMessage({ type: 'SET_PENDING_FILL', id: entry.id, pw: pw, user: entry.username || '' });

    if (entry.has_totp) {
        // Der 2FA-Schritt folgt oft erst nach dem Absenden – ggf. auf der nächsten
        // Seite. Deshalb den Eintrag vormerken, damit dort ein frischer Code
        // bereitgestellt werden kann.
        armTotp(entry.id);
        deliverTotp(entry.id, findOtpFields(passField || userField || focused));
    }
}

// ── 2FA-Code für den nächsten Schritt bereitlegen ───────────────────────────
// Nach dem Ausfüllen eines Eintrags mit 2FA bleibt der Eintrag kurz vorgemerkt.
// Taucht danach ein 2FA-Feld auf – auf derselben oder einer Folgeseite –, landet
// ein frischer Code in der Zwischenablage, sodass Strg+V genügt.
const TOTP_ARM_TTL   = 5 * 60 * 1000; // Vormerkung nach dem Ausfüllen
const TOTP_RECOPY_MS = 5000;          // Mindestabstand zwischen zwei Kopiervorgängen
let lastTotpCopy = 0;
let totpRequestPending = false;  // Fokus und Seiten-Scan können gleichzeitig auslösen
const totpServedFields = new WeakSet();

function armTotp(entryId) {
    try { chrome.storage.local.set({ __armedTotp: { id: entryId, ts: Date.now() } }); } catch (e) { /* ignore */ }
}

function deliverTotp(entryId, fields, done) {
    chrome.runtime.sendMessage({ type: 'GET_TOTP', id: entryId }, t => {
        if (t && t.code) {
            if (fields && fields.length) distributeOtp(fields, t.code);
            lastTotpCopy = Date.now();
            vaultClipCopy(t.code);
            showTotpNotification(t.code, t.remaining);
        }
        if (done) done();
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
    chrome.storage.local.get(['__armedTotp', 'totpAutoCopy'], res => {
        const armed = res.__armedTotp;
        if (res.totpAutoCopy === false || !armed || Date.now() - armed.ts > TOTP_ARM_TTL) {
            totpRequestPending = false;
            return;
        }
        relevant.forEach(f => totpServedFields.add(f));
        deliverTotp(armed.id, null, () => { totpRequestPending = false; });
    });
}

function fillOtp(field, entry) {
    chrome.runtime.sendMessage({ type: 'GET_TOTP', id: entry.id }, t => {
        if (!t || !t.code) return;
        const group = segmentGroup(field);
        if (group.length >= 4) distributeOtp(group, t.code);
        else setFieldValue(field, t.code);
        vaultClipCopy(t.code);
        showTotpNotification(t.code, t.remaining);
    });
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
    } catch {}
    fillingInProgress = false;
}

// ── Mehrstufiger Login: Passwort/2FA nach dem Erscheinen bedienen ────────────
// Der Scan ist entkoppelt vom Mutations-Takt: eine Seite kann pro Sekunde
// hunderte Mutationen erzeugen, die Feldsuche läuft davon unabhängig gedrosselt.
const SCAN_DEBOUNCE_MS = 250;
let scanTimer = null;

function scanForPendingWork() {
    const inputs = collectInputs(document).filter(isVisible);

    const otps = inputs.filter(isOtpField);
    if (otps.length) serveArmedTotp(otps, true);

    const pw = inputs.filter(isPasswordField);
    if (!pw.length || pendingFillInFlight) return;
    pendingFillInFlight = true;
    chrome.runtime.sendMessage({ type: 'TAKE_PENDING_FILL' }, resp => {
        pendingFillInFlight = false;
        const p = resp && resp.fill;
        if (!p) return;
        pw.forEach(f => setFieldValue(f, p.pw));
        if (p.user) {
            const uf = findUsernameField(pw[0]);
            if (uf && !uf.value) setFieldValue(uf, p.user);
        }
    });
}

const _obs = new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; scanForPendingWork(); }, SCAN_DEBOUNCE_MS);
});
try { _obs.observe(document.documentElement, { childList: true, subtree: true }); } catch {}
// Bei einem Seitenwechsel steht das 2FA-Feld oft schon im ersten Rendering.
scanForPendingWork();

// ── „Passwort speichern / aktualisieren?" ───────────────────────────────────
// Beim Absenden einer Anmeldung wandern Benutzername und Passwort in den
// Hintergrund-Worker (nur im Speicher, je Tab, 90 s). Kurz darauf – auf dieser
// oder der nächsten Seite – fragt die Seite nach, ob daraus ein Hinweis wird.
const BANNER_ID = '__vault_capture_banner__';
let captureSent = 0;

function onSubmitCapture(e) {
    const form = e.target;
    if (!form || !form.querySelector) return;
    const pw = collectInputs(form).find(isPasswordField);
    if (pw && pw.value) captureFrom(pw);
}
function captureFrom(passField) {
    if (window.top !== window || fillingInProgress) return;
    const pw = passField.value;
    if (!pw || Date.now() - captureSent < 1500) return;
    const userField = findUsernameField(passField);
    const user = userField ? String(userField.value || '').trim() : '';
    captureSent = Date.now();
    chrome.runtime.sendMessage({ type: 'SET_PENDING_CAPTURE', data: {
        host: location.hostname.replace(/^www\./, '').toLowerCase(), origin: location.origin, url: location.href, user, pw,
    } }, () => { void chrome.runtime.lastError; });
    // Bleibt die Seite (SPA), erscheint der Hinweis hier; sonst auf der Folgeseite.
    setTimeout(checkCapture, 1200);
}
function checkCapture() {
    if (document.getElementById(BANNER_ID)) return;
    chrome.runtime.sendMessage({ type: 'TAKE_PENDING_CAPTURE' }, resp => {
        if (chrome.runtime.lastError) return;
        const c = resp && resp.capture;
        if (c) showCaptureBanner(c);
    });
}
function decideCapture(decision, done) {
    chrome.runtime.sendMessage({ type: 'CAPTURE_DECISION', decision }, r => { if (done) done(chrome.runtime.lastError ? null : r); });
}
function showCaptureBanner(c) {
    const old = document.getElementById(BANNER_ID);
    if (old) old.remove();
    const host = document.createElement('div');
    host.id = BANNER_ID;
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = ':host{all:initial}'
        + VaultTheme.cssVars('.b')
        + '.b{position:fixed;top:16px;right:16px;width:340px;max-width:calc(100vw - 32px);box-sizing:border-box;padding:14px;background:var(--bg);border-radius:10px;box-shadow:var(--shadow);z-index:2147483647;font-family:' + VaultTheme.FONT + ';font-size:13px;line-height:1.35;color:var(--ink)}'
        + '.hd{display:flex;align-items:center;gap:8px;margin-bottom:8px}.hd img{display:block}.t{font-weight:600;font-size:14px}'
        + '.s{color:var(--muted);font-size:12.5px;margin-bottom:10px}'
        + 'select{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line-strong);border-radius:8px;font:inherit;background:var(--bg);color:var(--ink);margin-bottom:10px}'
        + '.row{display:flex;gap:6px;align-items:center}'
        + 'button{padding:7px 12px;border-radius:8px;border:1px solid var(--line-strong);background:var(--bg);font:inherit;font-size:12.5px;color:var(--tag-ink);cursor:pointer;white-space:nowrap}'
        + 'button:hover{background:var(--hover)}button:focus-visible,select:focus-visible{outline:2px solid var(--brand);outline-offset:2px}'
        + 'button.never{border:0;background:none;padding:0;color:var(--brand);font-size:12px;text-decoration:underline;margin-right:auto}'
        + 'button.p{background:var(--brand-btn);border-color:var(--brand-btn);color:#fff;font-weight:600}button.p:hover{background:var(--brand-btn-hover)}'
        + '.m{font-size:12px;color:var(--danger);min-height:0;margin-top:6px}';
    root.appendChild(style);
    const box = document.createElement('div');
    box.className = 'b';
    const isUpdate = c.kind === 'update';
    const head = title => '<div class="hd"><img src="' + VaultBrand.mark + '" alt="" width="' + VaultBrand.markW + '" height="' + VaultBrand.markH + '"><span class="t">' + title + '</span></div>';
    let html = '<div class="bd">';
    if (isUpdate) {
        html += head('Passwort aktualisieren?') + '<div class="s">Für <b>' + esc(c.entry.title) + '</b>' + (c.user ? ' (' + esc(c.user) + ')' : '') + ' wurde ein anderes Passwort verwendet als gespeichert.</div>';
    } else {
        html += head('Passwort speichern?') + '<div class="s">Anmeldung bei <b>' + esc(c.host) + '</b>' + (c.user ? ' als <b>' + esc(c.user) + '</b>' : '') + ' im Tresor ablegen.</div>';
        if (c.targets) {
            html += '<select class="target"><option value="p:0">Persönlich</option>';
            (c.targets.personal && c.targets.personal.folders || []).forEach(f => { html += '<option value="p:' + esc(f.id) + '">Persönlich / ' + esc(f.name) + '</option>'; });
            (c.targets.teams || []).forEach(t => {
                if (!t.can_write) return;
                html += '<option value="t:' + esc(t.id) + ':0">Team ' + esc(t.name) + '</option>';
                (t.folders || []).forEach(f => { html += '<option value="t:' + esc(t.id) + ':' + esc(f.id) + '">Team ' + esc(t.name) + ' / ' + esc(f.name) + '</option>'; });
            });
            html += '</select>';
        }
    }
    html += '<div class="row"><button class="never">Nie für diese Seite</button><button class="later">Später</button><button class="p ok">' + (isUpdate ? 'Aktualisieren' : 'Speichern') + '</button></div><div class="m"></div></div>';
    box.innerHTML = html;
    root.appendChild(box);
    document.documentElement.appendChild(host);

    const msg = box.querySelector('.m');
    box.querySelector('.later').addEventListener('click', () => { decideCapture({ action: 'dismiss' }); host.remove(); });
    box.querySelector('.never').addEventListener('click', () => { decideCapture({ action: 'never' }); host.remove(); });
    box.querySelector('.ok').addEventListener('click', () => {
        const btn = box.querySelector('.ok');
        btn.disabled = true;
        let decision;
        if (isUpdate) {
            decision = { action: 'update', entryId: c.entry.id };
        } else {
            decision = { action: 'save' };
            const sel = box.querySelector('.target');
            if (sel) {
                const tv = String(sel.value || 'p:0').split(':');
                if (tv[0] === 't') { decision.team_id = tv[1]; decision.folder_id = tv[2]; } else { decision.folder_id = tv[1]; }
            }
        }
        decideCapture(decision, r => {
            if (r && r.ok) { host.remove(); showToastNotice(isUpdate ? 'Passwort aktualisiert' : 'Eintrag gespeichert'); return; }
            btn.disabled = false;
            msg.textContent = (r && r.error) || 'Speichern fehlgeschlagen.';
        });
    });
    setTimeout(() => { if (host.isConnected) { decideCapture({ action: 'dismiss' }); host.remove(); } }, 60000);
}
function showToastNotice(text) {
    const n = document.createElement('div');
    Object.assign(n.style, {
        position: 'fixed', bottom: '18px', right: '18px', background: '#111827', color: '#fff', padding: '9px 13px',
        borderRadius: '8px', fontSize: '12.5px', fontFamily: VaultTheme.FONT,
        zIndex: '2147483647', boxShadow: '0 4px 16px rgba(0,0,0,.35)',
    });
    n.textContent = text;
    document.documentElement.appendChild(n);
    setTimeout(() => n.remove(), 2200);
}

// ── TOTP-Benachrichtigung (unten rechts) ────────────────────────────────────
const TOTP_PERIOD = 30; // Sekunden pro Code (RFC 6238, Serverseite nutzt denselben Wert)

function showTotpNotification(code, remaining) {
    const ID = '__vault_totp_notif__';
    const old = document.getElementById(ID);
    if (old) old.remove();

    const formatted = String(code).length === 6 ? code.slice(0, 3) + ' ' + code.slice(3) : code;
    const notif = document.createElement('div');
    notif.id = ID;
    Object.assign(notif.style, {
        position: 'fixed', bottom: '18px', right: '18px', background: '#111827', color: '#fff',
        padding: '10px 14px', borderRadius: '8px', fontSize: '12.5px',
        fontFamily: VaultTheme.FONT, zIndex: '2147483647',
        boxShadow: '0 4px 16px rgba(0,0,0,.35)', display: 'flex', flexDirection: 'column', gap: '6px',
        minWidth: '180px', cursor: 'pointer',
    });
    notif.innerHTML =
        '<div style="color:#d1d5db;font-size:11.5px;">2FA-Code kopiert</div>'
        + '<div style="font-size:18px;font-weight:600;letter-spacing:.06em;font-variant-numeric:tabular-nums;">' + esc(formatted) + '</div>'
        + '<div style="display:flex;align-items:center;gap:7px;"><div style="flex:1;height:3px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden;">'
        + '<div id="__vault_totp_bar" style="height:100%;background:#4ade80;width:' + Math.min(100, remaining / TOTP_PERIOD * 100) + '%;transition:width 1s linear;"></div></div>'
        + '<span id="__vault_totp_t" style="font-size:11px;color:#d1d5db;min-width:22px;text-align:right;">' + remaining + 's</span></div>';
    document.documentElement.appendChild(notif);

    // Gegen einen festen Ablaufzeitpunkt rechnen, damit die Anzeige auch nach
    // gedrosselten oder ausgefallenen Timer-Ticks stimmt.
    const deadline = Date.now() + (Number(remaining) > 0 ? Number(remaining) : TOTP_PERIOD) * 1000;
    const iv = setInterval(() => {
        const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        const t = document.getElementById('__vault_totp_t');
        const bar = document.getElementById('__vault_totp_bar');
        if (secs === 0 || !t) { clearInterval(iv); notif.style.transition = 'opacity .4s'; notif.style.opacity = '0'; setTimeout(() => notif.remove(), 400); return; }
        t.textContent = secs + 's';
        if (bar) { bar.style.width = Math.min(100, secs / TOTP_PERIOD * 100) + '%'; if (secs <= 10) bar.style.background = '#f87171'; }
    }, 1000);
    notif.addEventListener('click', () => { clearInterval(iv); notif.remove(); });
}

init();
}