/*
 * OpenNIT Vault – Elemente auf der Webseite
 *
 * Diese Seite läuft als Rahmen der Erweiterung auf einer Webseite und zeigt die
 * Vorschlagsliste, den Speichern-Hinweis, die Passkey-Dialoge und kurze Meldungen.
 * Die Webseite kann den Inhalt weder lesen noch Klicks darin auslösen. Was sie
 * kann, ist den Rahmen überdecken, verschieben oder verkleinern, um einen Klick
 * unterzuschieben. Deshalb zählt ein Klick nur, wenn der Browser bestätigt, dass
 * genau das angeklickte Element eine Weile vollständig, unverdeckt und in normaler
 * Größe zu sehen war. Kann er das nicht bestätigen, geschieht nichts – dann bleibt
 * der Weg über das Symbol der Erweiterung.
 *
 * Der Rahmen erfährt beim Hintergrunddienst mit seiner Marke, was er zeigen soll,
 * und meldet dorthin, was der Nutzer gewählt hat. Mit der Webseite spricht er nicht.
 */
import { setLang, t } from './lib/i18n.js';

const token = decodeURIComponent(location.hash.slice(1));
const root = /** @type {HTMLElement} */ (document.getElementById('root'));
const live = /** @type {HTMLElement} */ (document.getElementById('live'));
const bornAt = performance.now();
const ARM_MS = 250;        // so lange muss das Element sichtbar gewesen sein
const DWELL_MS = 150;      // so lange muss der Zeiger schon im Rahmen gewesen sein
const KEY_ARM_MS = 600;    // frühestens dann zählt eine Taste in einem Dialog
const CONFIRM_MIN = 350;   // frühestens so viel später zählt der zweite Klick
const CONFIRM_MAX = 6000;
const SETTLE_MS = 900;     // so lange darf die Bestätigung der Sichtbarkeit noch ausstehen

/** @return {Promise<any>} */
function send(msg) {
    return new Promise(resolve => {
        try { chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError ? null : r)); }
        catch { resolve(null); }
    });
}
const act = (name, more) => send(Object.assign({ type: 'INPAGE_ACT', act: name }, more || {}));
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function say(text) { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 30); }

// ── Ist das Element wirklich zu sehen? ──────────────────────────────────────
// Je Element: seit wann es vollständig und unverdeckt sichtbar ist. Ein Ausschnitt
// genügt nicht – sonst ließe sich die Liste bis auf einen Streifen beschneiden.
/** @type {WeakMap<Element, number>} */
const visibleSince = new WeakMap();
/** @type {IntersectionObserver|null} */
let io = null;
try {
    if ('isVisible' in IntersectionObserverEntry.prototype) {
        io = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                const e = /** @type {any} */ (entry);
                if (e.isIntersecting && e.isVisible && e.intersectionRatio >= 0.99) {
                    if (!visibleSince.has(e.target)) visibleSince.set(e.target, performance.now());
                } else {
                    visibleSince.delete(e.target);
                }
            });
        }, /** @type {any} */ ({ threshold: [0, 0.5, 0.99, 1], trackVisibility: true, delay: 100 }));
    }
} catch { /* ohne diese Prüfung zählt kein Klick */ }
/** @type {WeakMap<Element, number>} seit wann ein Element beobachtet wird */
const watchedAt = new WeakMap();
/** Nimmt ein anklickbares Element in die Prüfung auf. */
function watch(el) { watchedAt.set(el, performance.now()); if (io) io.observe(el); }
// Nach dem Blättern in einer langen Liste braucht die Prüfung einen Moment.
let scrolledAt = 0;
document.addEventListener('scroll', () => { scrolledAt = performance.now(); }, true);

// Die Seite kann den Rahmen per CSS verkleinern (zoom). Im Rahmen zeigt sich das am
// Verhältnis von Bildpunkten zu CSS-Pixeln: Es muss dem des Hauptfensters entsprechen,
// das der Hintergrunddienst nennt. Nach jeder Größenänderung gilt alles neu.
let tabZoom = 0;
let zoomDpr = 0;   // Maßstab des Rahmens, zu dem tabZoom abgefragt wurde
function refreshZoom() {
    const b = document.body ? document.body.getBoundingClientRect() : { width: 0, height: 0 };
    const dpr = window.devicePixelRatio;
    return send({ type: 'INPAGE_SIZE', keep: true, w: Math.ceil(b.width), h: Math.ceil(b.height) }).then(r => { tabZoom = (r && Number(r.zoom)) || 0; zoomDpr = dpr; });
}
let resizedAt = 0;
// Die Höhe, die der Rahmen selbst gemeldet hat, ist keine Veränderung von außen: Die Hülle
// folgt ihr nur. Breite und Maßstab ändert der Rahmen nie selbst.
let ownH = 0, lastW = window.innerWidth, lastDpr = window.devicePixelRatio;
window.addEventListener('resize', () => {
    const own = window.innerWidth === lastW && window.devicePixelRatio === lastDpr && Math.abs(window.innerHeight - ownH) <= 1;
    lastW = window.innerWidth; lastDpr = window.devicePixelRatio;
    if (!own) resizedAt = performance.now();
    refreshZoom();
});
const scaleOk = () => tabZoom > 0 && window.devicePixelRatio / tabZoom >= 0.9 && window.innerWidth >= 200 && window.innerHeight >= 40;

// Zeiger schon eine Weile im Rahmen? Schiebt die Seite die Liste erst kurz vor dem
// Klick unter den Zeiger, ist er das nicht.
let enteredAt = 0;
document.addEventListener('mouseover', ev => { if (ev.isTrusted && !enteredAt) enteredAt = performance.now(); }, true);
document.documentElement.addEventListener('mouseleave', ev => { if (ev.isTrusted) enteredAt = 0; });
const dwelled = () => !!enteredAt && performance.now() - enteredAt >= DWELL_MS;

const old = () => performance.now() - bornAt >= ARM_MS;
/**
 * Vollständig, unverdeckt und in normaler Größe lange genug sichtbar?
 *
 * 'wait' heißt: noch nicht bestätigt, aber auch nicht widerlegt. Die Prüfung des Browsers
 * braucht nach dem Erscheinen, nach einer Größenänderung und nach dem Blättern einen
 * Moment. Ein Klick in dieser Zeit ist kein Zeichen für eine verdeckte Liste.
 * @return {'yes'|'wait'|'no'}
 */
function seen(el) {
    const now = performance.now();
    if (!io) return 'no';
    if (!scaleOk()) {
        // Hat sich der Maßstab seit der letzten Abfrage geändert (Zoom des Browsers), gilt
        // der bekannte Wert nicht mehr: neu abfragen. Sonst ist der Rahmen wirklich verkleinert.
        if (zoomDpr !== window.devicePixelRatio) { refreshZoom(); return 'wait'; }
        return 'no';
    }
    const since = visibleSince.get(el);
    if (since === undefined) return now - Math.max(watchedAt.get(el) || 0, resizedAt, scrolledAt) < SETTLE_MS ? 'wait' : 'no';
    return now - since >= ARM_MS && now - resizedAt >= ARM_MS ? 'yes' : 'wait';
}

const HIDDEN_TEXT = () => t('Nicht sicher sichtbar – bitte das Symbol der Erweiterung nutzen');

/**
 * Führt `run` nach einem echten Klick oder Tastendruck auf `el` aus.
 *
 * Ohne bestätigte Sichtbarkeit geschieht nichts (`ask('hidden')` zeigt den Grund).
 * Steht die Bestätigung nur noch aus – der Klick kam sehr schnell –, bittet das Element
 * um einen zweiten Klick. Ein einzelner Klick genügt, wenn der Zeiger schon im Rahmen
 * war und das Element keine ausdrückliche Bestätigung verlangt; sonst zählt erst der zweite.
 * @param {HTMLElement} el  muss mit watch() angemeldet sein
 * @param {{needConfirm?: boolean, key?: boolean, ask: (why: 'hidden'|'again'|'confirm') => void, run: (confirmed: boolean) => void}} o
 *        key: per Tastatur ausgelöst (der Zeiger spielt dann keine Rolle)
 */
function guarded(el, o) {
    const state = old() ? seen(el) : 'wait';
    if (state === 'no') { delete el.dataset.askedAt; o.ask('hidden'); return; }
    const first = Number(el.dataset.askedAt || 0);
    const now = performance.now();
    if (state === 'wait') { el.dataset.askedAt = String(now); o.ask(o.needConfirm ? 'confirm' : 'again'); return; }
    if (first && now - first >= CONFIRM_MIN && now - first <= CONFIRM_MAX) {
        delete el.dataset.askedAt;
        o.run(true);
        return;
    }
    if (first && now - first < CONFIRM_MIN) return;
    if (!o.needConfirm && (o.key || dwelled())) { o.run(false); return; }
    el.dataset.askedAt = String(now);
    o.ask(o.needConfirm ? 'confirm' : 'again');
}

function reportSize(el) {
    const tell = () => {
        const r = el.getBoundingClientRect();
        ownH = Math.ceil(r.height);
        const dpr = window.devicePixelRatio;
        send({ type: 'INPAGE_SIZE', w: Math.ceil(r.width), h: Math.ceil(r.height) }).then(a => { if (a && Number(a.zoom)) { tabZoom = Number(a.zoom); zoomDpr = dpr; } });
    };
    tell();
    try { new ResizeObserver(tell).observe(el); } catch { /* ignore */ }
}

const ICON_KEY = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
const ICON_PASSKEY = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.85 12.15 19 4"/><path d="M18 5l2 2"/><path d="M15 8l2 2"/></svg>';
const ICON_LOCK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const WORDMARK = '<span class="logo"><img src="logo.png" alt="OpenNIT"></span><span class="vault">Vault</span>';

// ── Vorschlagsliste ─────────────────────────────────────────────────────────
function renderList(v, label) {
    const box = document.createElement('div');
    box.className = 'box';
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', v.mode === 'otp' ? t('2FA-Codes aus dem Tresor') : t('Vorschläge aus dem Tresor'));
    const hd = document.createElement('div');
    hd.className = 'hd';
    hd.innerHTML = WORDMARK + '<span class="hd-app">' + esc(v.mode === 'otp' ? t('2FA-Code') : label) + '</span>';
    box.appendChild(hd);

    /** @type {{el: HTMLElement, fire: (key?: boolean) => void, text: string}[]} */
    const rows = [];
    const select = (row, announce) => {
        rows.forEach(r => { r.el.classList.toggle('selected', r === row); r.el.setAttribute('aria-selected', r === row ? 'true' : 'false'); });
        if (!row) return;
        box.setAttribute('aria-activedescendant', row.el.id);
        row.el.scrollIntoView({ block: 'nearest' });
        if (announce) say(row.text);
    };
    /**
     * @param {string} html
     * @param {string} text  Ansage für Bildschirmleser
     * @param {{needConfirm?: boolean, confirmText?: string, confirmKeyText?: string, run: (confirmed: boolean) => void}} o
     */
    const addRow = (html, text, o) => {
        const el = document.createElement('div');
        el.className = 'vi';
        el.id = 'row' + rows.length;
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', 'false');
        el.innerHTML = html;
        const fire = key => guarded(el, {
            needConfirm: o.needConfirm,
            key,
            ask(why) {
                const sub = el.querySelector('.s');
                // Wirklich verdeckt: Im Fenster der Erweiterung kann die Seite nichts überdecken.
                // Es öffnet sich von selbst, statt den Nutzer dorthin zu schicken.
                if (why === 'hidden') act('vault');
                const msg = why === 'hidden' ? t('Nicht sicher sichtbar – das Fenster der Erweiterung öffnet sich')
                    : why === 'confirm' && o.confirmText ? (key ? o.confirmKeyText : o.confirmText)
                    : key ? t('Erneut Enter drücken zum Bestätigen') : t('Erneut klicken zum Bestätigen');
                if (sub) { sub.textContent = msg; sub.className = 's warn'; sub.setAttribute('title', msg); }
                say(msg);
            },
            run: o.run,
        });
        const row = { el, fire, text };
        el.addEventListener('mouseenter', () => select(row, false));
        // mousedown statt click: Der Fokus bleibt im Feld der Seite.
        el.addEventListener('mousedown', ev => {
            ev.preventDefault();
            if (!ev.isTrusted || ev.button !== 0) return;
            if (/** @type {HTMLElement} */ (ev.target).closest('.chip')) return;
            fire(false);
        });
        rows.push(row);
        box.appendChild(el);
        watch(el);
        return el;
    };

    // Neues Passwort: Generator als ersten Vorschlag anbieten.
    if (v.offerGen) {
        addRow('<span class="tile gen">' + ICON_KEY + '</span><div class="info"><div class="t">' + esc(t('Starkes Passwort erzeugen')) + '</div>'
            + '<div class="s">' + esc(t('20 Zeichen, Buchstaben, Ziffern und Sonderzeichen')) + '</div></div>',
            t('Starkes Passwort erzeugen'), { run: () => act('generate') });
    }
    // Wartet die Seite auf einen Passkey, stehen die Passkeys des Tresors oben in der Liste.
    (v.passkeys || []).forEach(k => {
        addRow('<span class="tile pk">' + ICON_PASSKEY + '</span><div class="info"><div class="t">' + esc(k.title) + '</div>'
            + '<div class="s act">' + esc(t('Mit Passkey anmelden')) + (k.who ? ' · ' + esc(k.who) : '') + '</div></div>'
            + (k.team_name ? '<span class="team">' + esc(k.team_name) + '</span>' : ''),
            t('Mit Passkey anmelden') + ': ' + k.title + (k.who ? ', ' + k.who : ''), { run: () => act('passkey', { id: k.id }) });
    });
    // Tresor gesperrt: statt der Einträge eine Zeile, die das Entsperren öffnet.
    if (v.locked) {
        addRow('<span class="tile">' + ICON_LOCK + '</span><div class="info"><div class="t">' + esc(t('Tresor gesperrt')) + '</div><div class="s act">' + esc(t('Hier entsperren')) + '</div></div>',
            t('Tresor gesperrt') + '. ' + t('Hier entsperren'), { run: () => act('unlock') });
    }
    (v.entries || []).forEach(entry => {
        const otp = v.mode === 'otp';
        const sub = otp ? '<div class="s act">' + esc(t('2FA-Code einfügen')) + '</div>'
            : entry.insecure ? '<div class="s warn">' + esc(t('Seite ist nicht verschlüsselt')) + '</div>'
            : '<div class="s">' + (esc(entry.username) || '<em>' + esc(t('Kein Benutzername')) + '</em>') + '</div>';
        const el = addRow('<span class="tile">' + esc((entry.title || '?').charAt(0).toUpperCase()) + '</span>'
            + '<div class="info"><div class="t">' + esc(entry.title) + '</div>' + sub + '</div>'
            + (entry.team_name ? '<span class="team">' + esc(entry.team_name) + '</span>' : ''),
            entry.title + (otp ? ', ' + t('2FA-Code einfügen') : entry.username ? ', ' + entry.username : '')
                + (entry.insecure && !otp ? '. ' + t('Seite ist nicht verschlüsselt') : ''),
            {
                // Ein https-Eintrag auf einer unverschlüsselten Seite: nie mit einem Klick.
                needConfirm: !otp && entry.insecure,
                confirmText: t('Unverschlüsselt – erneut klicken zum Ausfüllen'),
                confirmKeyText: t('Unverschlüsselt – erneut Enter drücken zum Ausfüllen'),
                run: confirmed => act(otp ? 'otp' : 'fill', { id: entry.id, confirm: confirmed }),
            });
        // Symbol der Seite aus dem Zwischenspeicher des Servers (kein Abruf bei Dritten)
        if (entry.has_favicon) {
            send({ type: 'GET_FAVICON', id: entry.id }).then(r => {
                if (!r || !r.dataUrl) return;
                const tile = el.querySelector('.tile');
                if (!tile) return;
                tile.textContent = '';
                const img = document.createElement('img');
                img.src = r.dataUrl; img.alt = '';
                tile.appendChild(img);
            });
        }
        // 2FA-Code nur kopieren, ohne auszufüllen
        if (!otp && entry.has_totp) {
            const chip = document.createElement('button');
            chip.className = 'chip';
            chip.type = 'button';
            chip.textContent = '2FA';
            chip.title = t('2FA-Code kopieren');
            chip.setAttribute('aria-label', t('2FA-Code kopieren'));
            chip.addEventListener('mousedown', ev => {
                ev.preventDefault(); ev.stopPropagation();
                if (!ev.isTrusted || ev.button !== 0) return;
                guarded(chip, {
                    ask(why) { chip.title = why === 'hidden' ? HIDDEN_TEXT() : t('Erneut klicken zum Bestätigen'); say(chip.title); },
                    run: () => act('totp-copy', { id: entry.id }),
                });
            });
            el.appendChild(chip);
            watch(chip);
        }
    });

    const ft = document.createElement('div');
    ft.className = 'ft';
    ft.textContent = t('↑↓ Navigieren · Enter Auswählen · Esc Schließen');
    box.appendChild(ft);
    root.appendChild(box);
    reportSize(box);
    say(rows.length === 1 ? t('Ein Vorschlag aus dem Tresor. Mit Pfeil nach unten auswählen.')
        : t('{n} Vorschläge aus dem Tresor. Mit den Pfeiltasten auswählen.', { n: rows.length }));

    // Tastatur. Drückt der Nutzer im Feld der Seite eine Pfeiltaste, gibt das
    // Inhaltsskript dem Rahmen den Fokus. Gewählt wird ausschließlich mit echten
    // Tasten, die hier im Rahmen ankommen – die Seite kann sie weder nachmachen noch
    // weiterreichen. Enter zählt erst nach einer echten Pfeiltaste.
    let keyNav = false;
    const move = dir => {
        const idx = rows.findIndex(row => row.el.classList.contains('selected'));
        const next = idx < 0 ? (dir > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, idx + dir));
        select(rows[next], true);
    };
    let downInFrame = false;
    document.addEventListener('keydown', ev => {
        if (!ev.isTrusted || !rows.length) return;
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            downInFrame = true;
            keyNav = true;
            move(ev.key === 'ArrowDown' ? 1 : -1);
        } else if (ev.key === 'Enter') {
            ev.preventDefault();
            const idx = rows.findIndex(row => row.el.classList.contains('selected'));
            if (keyNav && idx >= 0) rows[idx].fire(true);
        } else if (ev.key === 'Escape') {
            ev.preventDefault();
            act('close');
        } else if (ev.key === 'Tab' || ev.key === 'Backspace' || ev.key.length === 1) {
            // Der Nutzer will weiter tippen: Fokus zurück ins Feld der Seite.
            act('blur');
        }
    });
    // Bekommt die Liste die Tastatur, ist der erste Vorschlag markiert. Das allein
    // erlaubt noch kein Enter: Den Fokus kann auch die Seite hierher setzen.
    window.addEventListener('focus', () => {
        if (rows.length && !rows.some(row => row.el.classList.contains('selected'))) select(rows[0], true);
    });
    // Die Pfeiltaste, die den Fokus hergebracht hat, wurde noch im Feld der Seite
    // gedrückt; losgelassen wird sie hier. Das ist ein echtes Ereignis im Rahmen und
    // zählt wie der erste Schritt in die Liste.
    document.addEventListener('keyup', ev => {
        if (!ev.isTrusted || !rows.length || (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp')) return;
        if (!downInFrame) keyNav = true;
        downInFrame = false;
    });
    window.addEventListener('blur', () => { keyNav = false; downInFrame = false; rows.forEach(row => delete row.el.dataset.askedAt); });
}

// ── Ziel im Tresor (Persönlich, Team, Ordner) ───────────────────────────────
function targetOptions(targets) {
    let html = '<option value="p:0">' + esc(t('Persönlich')) + '</option>';
    if (!targets) return html;
    ((targets.personal && targets.personal.folders) || []).forEach(f => { html += '<option value="p:' + esc(f.id) + '">' + esc(t('Persönlich')) + ' / ' + esc(f.name) + '</option>'; });
    (targets.teams || []).forEach(tm => {
        if (!tm.can_write) return;
        html += '<option value="t:' + esc(tm.id) + ':0">' + esc(t('Team {name}', { name: tm.name })) + '</option>';
        (tm.folders || []).forEach(f => { html += '<option value="t:' + esc(tm.id) + ':' + esc(f.id) + '">' + esc(t('Team {name}', { name: tm.name })) + ' / ' + esc(f.name) + '</option>'; });
    });
    return html;
}
function readTarget(sel) {
    const tv = String((sel && sel.value) || 'p:0').split(':');
    return tv[0] === 't' ? { teamId: tv[1], folderId: tv[2] === '0' ? '' : tv[2] } : { teamId: '', folderId: tv[1] === '0' ? '' : tv[1] };
}

// ── „Passwort speichern / aktualisieren?" ───────────────────────────────────
function renderSave(v) {
    const box = document.createElement('div');
    box.className = 'b';
    box.setAttribute('role', 'dialog');
    const isUpdate = v.kind === 'update';
    const title = isUpdate ? t('Passwort aktualisieren?') : t('Passwort speichern?');
    box.setAttribute('aria-label', 'OpenNIT Vault: ' + title);
    let html = '<div class="hd2"><img src="mark.png" alt=""><span class="bt">' + esc(title) + '</span></div>';
    if (isUpdate) {
        html += '<div class="bs">' + t('Für <b>{title}</b>{user} wurde ein anderes Passwort verwendet als gespeichert.', { title: esc(v.entryTitle), user: v.user ? ' (' + esc(v.user) + ')' : '' }) + '</div>';
    } else {
        html += '<div class="bs">' + t('Anmeldung bei <b>{host}</b> im Tresor ablegen.', { host: esc(v.host) }) + '</div>'
            + '<label for="sv-title">' + esc(t('Titel')) + '</label><input type="text" id="sv-title" spellcheck="false" maxlength="200" value="' + esc(v.host) + '">'
            + '<label for="sv-user">' + esc(t('Benutzername')) + '</label><input type="text" id="sv-user" spellcheck="false" autocomplete="off" maxlength="300" value="' + esc(v.user) + '">';
        if (v.targets) html += '<label for="sv-target">' + esc(t('Ablegen in')) + '</label><select id="sv-target">' + targetOptions(v.targets) + '</select>';
    }
    html += '<div class="row"><button type="button" class="link never">' + esc(t('Nie für diese Seite')) + '</button><button type="button" class="later">' + esc(t('Später')) + '</button>'
        + '<button type="button" class="p ok">' + esc(isUpdate ? t('Aktualisieren') : t('Speichern')) + '</button></div><div class="m" role="alert"></div>';
    box.innerHTML = html;
    root.appendChild(box);
    reportSize(box);

    const msg = /** @type {HTMLElement} */ (box.querySelector('.m'));
    const ok = /** @type {HTMLButtonElement} */ (box.querySelector('.ok'));
    const decide = decision => act('decide', { decision });
    const real = ev => ev.isTrusted && old();
    const never = /** @type {HTMLButtonElement} */ (box.querySelector('.never'));
    watch(ok); watch(never);
    // Speichern, Aktualisieren und „Nie" ändern den Tresor: nur, wenn der Knopf sicher zu sehen war.
    const checked = (btn, key, run) => guarded(btn, {
        key,
        ask(why) { msg.textContent = why === 'hidden' ? HIDDEN_TEXT() : t('Erneut klicken zum Bestätigen'); },
        run,
    });
    /** @type {HTMLElement} */ (box.querySelector('.later')).addEventListener('click', ev => { if (real(ev)) decide({ action: 'dismiss' }); });
    never.addEventListener('click', ev => { if (ev.isTrusted) checked(never, ev.detail === 0, () => decide({ action: 'never' })); });
    const submit = async () => {
        ok.disabled = true;
        /** @type {any} */
        let decision = { action: 'update' };
        if (!isUpdate) {
            const tg = readTarget(box.querySelector('#sv-target'));
            decision = {
                action: 'save', team_id: tg.teamId, folder_id: tg.folderId,
                title: /** @type {HTMLInputElement} */ (box.querySelector('#sv-title')).value,
                user: /** @type {HTMLInputElement} */ (box.querySelector('#sv-user')).value,
            };
        }
        const r = await decide(decision);
        if (r && r.ok) return;
        ok.disabled = false;
        msg.textContent = (r && r.error) || t('Speichern fehlgeschlagen.');
    };
    // detail === 0: per Tastatur ausgelöst (Enter oder Leertaste auf dem Knopf)
    ok.addEventListener('click', ev => { if (ev.isTrusted) checked(ok, ev.detail === 0, submit); });
    box.addEventListener('keydown', ev => {
        if (!ev.isTrusted) return;
        if (ev.key === 'Escape') decide({ action: 'dismiss' });
        if (ev.key === 'Enter' && /** @type {HTMLElement} */ (ev.target).tagName === 'INPUT') checked(ok, true, submit);
    });
    // Der Hinweis verschwindet von selbst, solange niemand darin arbeitet.
    let touched = false;
    box.addEventListener('focusin', () => { touched = true; });
    setTimeout(() => { if (!touched) decide({ action: 'dismiss' }); }, 60000);
}

// ── Passkey-Dialoge ─────────────────────────────────────────────────────────
function dialog(label, title, textHtml) {
    const ov = document.createElement('div');
    ov.className = 'ov';
    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'OpenNIT Vault: ' + title);
    card.innerHTML = '<div class="hd">' + WORDMARK + '<span class="k">' + esc(label) + '</span></div>'
        + '<div class="bd"><div class="dt">' + esc(title) + '</div><div class="ds">' + textHtml + '</div></div>';
    ov.appendChild(card);
    root.appendChild(ov);
    const body = /** @type {HTMLElement} */ (card.querySelector('.bd'));
    card.addEventListener('keydown', ev => { if (ev.isTrusted && ev.key === 'Escape') act('cancel'); });
    return { card, body };
}
/** @param {HTMLElement} body @param {{label: string, primary?: boolean, guard?: boolean, run: () => void}[]} defs */
function buttons(body, defs) {
    const row = document.createElement('div');
    row.className = 'row';
    defs.forEach(d => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = d.label;
        if (d.primary) b.className = 'p';
        b.addEventListener('click', ev => {
            if (!ev.isTrusted) return;
            if (!d.guard) { if (old()) d.run(); return; }
            const key = ev.detail === 0;
            if (key && performance.now() - bornAt < KEY_ARM_MS) return;
            guarded(b, { key, ask(why) { b.textContent = why === 'hidden' ? t('Nicht sicher sichtbar') : t('Erneut klicken zum Bestätigen'); b.title = why === 'hidden' ? HIDDEN_TEXT() : ''; }, run: d.run });
        });
        row.appendChild(b);
        if (d.guard) watch(b);
    });
    body.appendChild(row);
}
function focusFirst(body) {
    const first = /** @type {HTMLElement|null} */ (body.querySelector('.it, select, input, button'));
    if (first) setTimeout(() => { try { window.focus(); first.focus(); } catch { /* ignore */ } }, 80);
}

function renderPasskeyLocked(v, label) {
    const app = label || 'OpenNIT Vault';
    const d = dialog(label, t('Tresor gesperrt'), esc(v.what === 'create'
        ? t('{app} ist gesperrt. Entsperre den Tresor über das Symbol der Erweiterung und starte die Registrierung danach erneut – oder nutze den Passkey des Browsers.', { app })
        : t('{app} ist gesperrt. Entsperre den Tresor über das Symbol der Erweiterung und melde dich danach erneut – oder nutze den Passkey des Browsers.', { app })));
    buttons(d.body, [
        { label: t('Abbrechen'), run: () => act('cancel') },
        { label: t('Entsperren'), run: () => act('unlock') },
        { label: t('Browser verwenden'), primary: true, run: () => act('fallback') },
    ]);
    focusFirst(d.body);
}

function renderPasskeyGet(v, label) {
    const d = dialog(label, t('Mit Passkey anmelden'), esc(t('{host} fragt nach einem Passkey. Aus dem Tresor:', { host: v.host })));
    const listEl = document.createElement('div');
    listEl.className = 'list';
    listEl.setAttribute('role', 'list');
    d.body.appendChild(listEl);
    (v.passkeys || []).forEach(k => {
        const it = document.createElement('div');
        it.className = 'it';
        it.tabIndex = 0;
        it.setAttribute('role', 'button');
        it.innerHTML = '<span class="mono">' + esc(String(k.title || '?').charAt(0).toUpperCase()) + '</span>'
            + '<span class="ti"><b>' + esc(k.title) + '</b><span>' + esc(k.who) + '</span></span>'
            + (k.team_name ? '<span class="team">' + esc(k.team_name) + '</span>' : '');
        const pick = key => guarded(it, {
            key,
            ask(why) { const s = it.querySelector('.ti span'); if (s) s.textContent = why === 'hidden' ? HIDDEN_TEXT() : key ? t('Erneut Enter drücken zum Bestätigen') : t('Erneut klicken zum Bestätigen'); },
            run: () => act('pick', { id: k.id }),
        });
        // Nur echte Klicks und Tastendrücke wählen einen Passkey. Eine Taste zählt erst,
        // wenn der Dialog eine Weile steht: Wer gerade tippt, soll nichts auslösen.
        it.addEventListener('click', e => { if (e.isTrusted) pick(false); });
        it.addEventListener('keydown', e => {
            if (!e.isTrusted || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            if (!e.repeat && performance.now() - bornAt >= KEY_ARM_MS) pick(true);
        });
        listEl.appendChild(it);
        watch(it);
    });
    buttons(d.body, [
        { label: t('Abbrechen'), run: () => act('cancel') },
        { label: t('Browser verwenden'), run: () => act('fallback') },
    ]);
    focusFirst(d.body);
}

function renderPasskeyCreate(v, label) {
    if (v.exists) {
        const d0 = dialog(label, t('Passkey schon vorhanden'), t('Für <b>{host}</b> liegt bereits ein Passkey im Tresor.', { host: esc(v.host) }));
        buttons(d0.body, [
            { label: t('Abbrechen'), run: () => act('cancel') },
            { label: t('Im Browser'), run: () => act('fallback') },
            { label: t('Verstanden'), primary: true, guard: true, run: () => act('exists') },
        ]);
        focusFirst(d0.body);
        return;
    }
    const d = dialog(label, t('Passkey im Tresor speichern?'),
        // Den Namen nennt die Seite selbst; die Adresse meldet der Browser.
        v.suggested ? t('<b>{host}</b> ({rp}) möchte einen Passkey für <b>{user}</b> anlegen.', { host: esc(v.host), rp: esc(v.rpName), user: esc(v.suggested) })
                    : t('<b>{host}</b> ({rp}) möchte einen Passkey anlegen.', { host: esc(v.host), rp: esc(v.rpName) }));
    let html = '<label for="pk-entry">' + esc(t('Ablegen bei')) + '</label><select id="pk-entry">';
    (v.entries || []).forEach(e => {
        html += '<option value="' + esc(e.id) + '">' + esc(e.title) + (e.username ? ' (' + esc(e.username) + ')' : '') + (e.team_name ? ' – ' + esc(e.team_name) : '') + '</option>';
    });
    html += '<option value="">' + esc(t('Neuer Eintrag')) + '</option></select>'
        + '<div class="new"' + ((v.entries || []).length ? ' hidden' : '') + '>'
        + '<label for="pk-title">' + esc(t('Titel')) + '</label><input type="text" id="pk-title" spellcheck="false" maxlength="200" value="' + esc(v.rpName) + '">'
        + '<label for="pk-target">' + esc(t('Ziel')) + '</label><select id="pk-target">' + targetOptions(v.targets) + '</select></div>';
    const form = document.createElement('div');
    form.innerHTML = html;
    d.body.appendChild(form);
    const sel = /** @type {HTMLSelectElement} */ (form.querySelector('#pk-entry'));
    const nw = /** @type {HTMLElement} */ (form.querySelector('.new'));
    sel.addEventListener('change', () => { nw.hidden = !!sel.value; });
    buttons(d.body, [
        { label: t('Abbrechen'), run: () => act('cancel') },
        { label: t('Im Browser'), run: () => act('fallback') },
        { label: t('Speichern'), primary: true, guard: true, run: () => {
            if (sel.value) { act('create', { entryId: sel.value }); return; }
            const tg = readTarget(form.querySelector('#pk-target'));
            act('create', { title: /** @type {HTMLInputElement} */ (form.querySelector('#pk-title')).value, teamId: tg.teamId, folderId: tg.folderId });
        } },
    ]);
    focusFirst(d.body);
}

// ── Kurze Meldung ───────────────────────────────────────────────────────────
const TOTP_PERIOD = 30; // Sekunden pro Code (RFC 6238, der Server nutzt denselben Wert)
function renderToast(v, label) {
    const n = document.createElement('div');
    n.setAttribute('role', 'status');
    const close = () => act('close');
    n.addEventListener('click', close);
    if (v.totp) {
        const code = String(v.totp.code || '');
        const remaining = Number(v.totp.remaining) > 0 ? Number(v.totp.remaining) : TOTP_PERIOD;
        n.className = 'n code';
        // Nur „kopiert" sagen, wenn der Code wirklich in der Zwischenablage liegt.
        const title = v.totp.copied === false ? t('2FA-Code') : t('2FA-Code kopiert');
        n.innerHTML = '<div class="l">' + esc(title) + '</div><div class="c"></div>'
            + '<div class="r"><div class="w"><div class="bar"></div></div><span class="secs"></span></div>';
        /** @type {HTMLElement} */ (n.querySelector('.c')).textContent = code.length === 6 ? code.slice(0, 3) + ' ' + code.slice(3) : code;
        const bar = /** @type {HTMLElement} */ (n.querySelector('.bar'));
        const secsEl = /** @type {HTMLElement} */ (n.querySelector('.secs'));
        // Gegen einen festen Ablaufzeitpunkt rechnen, damit die Anzeige auch nach
        // gedrosselten oder ausgefallenen Timer-Ticks stimmt.
        const deadline = Date.now() + remaining * 1000;
        const tick = () => {
            const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            secsEl.textContent = secs + 's';
            bar.style.width = Math.min(100, secs / TOTP_PERIOD * 100) + '%';
            bar.classList.toggle('low', secs <= 10);
            if (secs === 0) close();
        };
        tick();
        setInterval(tick, 1000);
        say(title);
    } else {
        const texts = {
            user_copied: t('Benutzername kopiert'),
            clip_copied: t('In die Zwischenablage kopiert'),
            clip_failed: t('Kopieren nicht möglich'),
            saved: t('Eintrag gespeichert'),
            updated: t('Passwort aktualisiert'),
            gen_filled: t('Starkes Passwort eingesetzt – nach dem Absenden bietet {app} das Speichern an', { app: label || 'OpenNIT Vault' }),
        };
        n.className = 'n';
        n.textContent = texts[v.text] || '';
        setTimeout(close, v.text === 'gen_filled' ? 4500 : 2200);
    }
    root.appendChild(n);
    reportSize(n);
}

async function start() {
    const r = token ? await send({ type: 'INPAGE_HELLO', token }) : null;
    if (!r || !r.ok) return;
    setLang(r.lang);
    document.documentElement.lang = r.lang;
    const label = typeof r.label === 'string' ? r.label : '';
    const v = r.view || {};
    document.body.dataset.kind = r.kind;
    tabZoom = Number(r.zoom) || 0;
    if (r.kind === 'list') renderList(v, label);
    else if (r.kind === 'save') renderSave(v);
    else if (r.kind === 'passkey-get') renderPasskeyGet(v, label);
    else if (r.kind === 'passkey-create') renderPasskeyCreate(v, label);
    else if (r.kind === 'passkey-locked') renderPasskeyLocked(v, label);
    else if (r.kind === 'toast') renderToast(v, label);
}
start();
