/*
 * OpenNIT Vault – Popup: geöffneter Eintrag.
 *
 * Kopf, Benutzername, Passwort, Abgleich, Favorit, Ausfüllen und Löschen. Was erst
 * auf Abruf oder mit eigener Uhr erscheint (2FA-Code, Ablaufdatum, Zusatzfelder,
 * Passkeys), steht in detail-extra.js.
 */
import { t } from '../lib/i18n.js';
import { S, API_FEATURES, API_EXTRAS, closeDetailTimers } from './state.js';
import { $, activeTab, confirmStep, copySecret, hostOf, monogram, resetConfirm, showToast, showView } from './ui.js';
import { showLockScreen } from './lock.js';
import { onSearch, reload } from './list.js';
import { fillErrorText, fillOnTab, passwordUnavailable } from './fill.js';
import { loadDetailFields, loadDetailPasskeys, loadDetailTotp, renderExpires } from './detail-extra.js';

const MASK = '••••••••••';

export function openDetail(id) {
    const e = S.entryIndex[String(id)];
    if (!e) return;
    closeDetailTimers();
    S.detail = { id: String(id), password: null, revealPass: false, totpInterval: null };

    showView('detail');
    resetFillWarning();
    resetConfirm($('btnDetailDelete'));
    $('detailKeysTotp').style.display = e.has_totp ? '' : 'none';

    $('detailHdTitle').textContent = e.title || t('Eintrag');
    $('detailName').textContent    = e.title || '';

    // Icon: Favicon (gecacht) oder Monogramm
    const icon = $('detailIcon');
    icon.textContent = monogram(e.title);
    if (e.favicon_domain) {
        chrome.runtime.sendMessage({ type: 'GET_FAVICON', id }, resp => {
            if (resp?.dataUrl && S.detail && S.detail.id === String(id)) {
                icon.innerHTML = '<img src="' + resp.dataUrl + '" alt="">';
            }
        });
    }

    // URL
    const urlLink = $('detailUrlLink');
    const firstUrl = String(e.url || '').split('\n')[0].trim();
    if (firstUrl) {
        urlLink.textContent = firstUrl;
        urlLink.href = /^https?:\/\//i.test(firstUrl) ? firstUrl : 'https://' + firstUrl;
        urlLink.style.display = '';
    } else {
        urlLink.style.display = 'none';
    }

    loadMatchMode(e);

    // Benutzername – kein Geheimnis, daher immer im Klartext.
    const uval = e.username || '';
    const uEl  = $('detailUser');
    uEl.dataset.value = uval;
    if (uval) {
        uEl.classList.remove('empty');
        uEl.textContent = uval;
        $('btnCopyUser').style.display = '';
    } else {
        uEl.classList.add('empty');
        uEl.textContent = t('Kein Benutzername');
        $('btnCopyUser').style.display = 'none';
    }

    // Passwort (standardmäßig maskiert)
    S.detail.revealPass = false;
    $('detailPass').textContent = MASK;
    $('btnRevealPass').textContent = t('Zeigen');

    // Notizen
    const notes = (e.notes || '').trim();
    if (notes) {
        $('detailNotes').textContent = notes;
        $('detailNotes').dataset.value = notes;
        $('fieldNotes').style.display = '';
    } else {
        $('fieldNotes').style.display = 'none';
    }

    // TOTP
    if (e.has_totp) {
        $('fieldTotp').style.display = '';
        loadDetailTotp(String(id));
    } else {
        $('fieldTotp').style.display = 'none';
    }

    // Favorit (Server ≥ 3)
    const favBtn = $('btnDetailFav');
    favBtn.style.display = S.serverApi >= 3 ? '' : 'none';
    $('detailFavLbl').style.display = S.serverApi >= 3 ? '' : 'none';
    setFavButton(!!e.favorite);

    // Gesundheit
    const h = S.healthMap && S.healthMap[String(id)];
    const hParts = [];
    if (h?.weak) hParts.push(t('Schwaches Passwort'));
    if (h?.reused > 1) hParts.push(t('Passwort wird {n}-mal verwendet', { n: h.reused }));
    $('detailHealth').textContent = hParts.join(' · ');
    $('detailHealth').style.display = hParts.length ? '' : 'none';

    // Ablaufdatum
    renderExpires(e.expires_at);

    // Zusatzfelder (Inhalte erst auf Abruf – geheime Felder werden protokolliert)
    const ff = $('fieldFields');
    if (S.serverApi >= API_FEATURES && e.field_count > 0) {
        ff.style.display = '';
        const btn = document.createElement('button');
        btn.className = 'link-btn';
        btn.id = 'btnLoadFields';
        btn.textContent = e.field_count > 1 ? t('{n} Zusatzfelder anzeigen', { n: e.field_count }) : t('1 Zusatzfeld anzeigen');
        btn.addEventListener('click', () => loadDetailFields(String(id)));
        $('detailFields').replaceChildren(btn);
    } else {
        ff.style.display = 'none';
    }

    // Passkeys
    const fp = $('fieldPasskeys');
    if (S.serverApi >= API_FEATURES && e.passkey_count > 0) {
        fp.style.display = '';
        $('detailPasskeys').innerHTML = '<span class="pk-meta">…</span>';
        loadDetailPasskeys(String(id), e.can_write !== false);
    } else {
        fp.style.display = 'none';
    }

    // Bearbeiten/Löschen nur mit Schreibrecht (Team-Rolle „Betrachter" liest nur).
    // Ältere Server liefern kein can_write – dann bleiben die Aktionen sichtbar.
    const writable = e.can_write !== false;
    $('detailActions').style.display  = writable ? '' : 'none';
    $('detailReadonly').style.display = writable ? 'none' : 'block';
}

// Auf welchen Seiten der Eintrag vorgeschlagen wird. Die Einstellung liegt nur in
// diesem Browser; der Server kennt sie nicht.
function loadMatchMode(e) {
    const id = String(e.id);
    $('fieldMatch').style.display = String(e.url || '').trim() ? '' : 'none';
    $('detailMatch').value = 'sub';
    chrome.runtime.sendMessage({ type: 'GET_MATCH_MODE', id }, r => {
        void chrome.runtime.lastError;
        if (r && r.ok && S.detail && S.detail.id === id) $('detailMatch').value = r.mode;
    });
}
export function saveMatchMode() {
    if (!S.detail) return;
    chrome.runtime.sendMessage({ type: 'SET_MATCH_MODE', id: S.detail.id, mode: $('detailMatch').value }, r => {
        void chrome.runtime.lastError;
        if (r && r.ok) { S.matchStale = true; showToast(t('Gespeichert')); }
        else showToast((r && r.error) || t('Fehler'), 3000);
    });
}

export function closeDetail() {
    closeDetailTimers();
    S.detail = null;
    // Der Abgleich hat sich geändert: Was zur Seite passt, weiß der Hintergrunddienst.
    if (S.matchStale) { S.matchStale = false; S.listStale = false; reload(false); return; }
    showView('list');
    if (S.listStale) { S.listStale = false; onSearch(); }
    $('search').focus();   // Pfeiltasten und Suche gehen von hier aus weiter
}

function setFavButton(on) {
    const b = $('btnDetailFav');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? t('Favorit entfernen') : t('Als Favorit markieren');
}
export function toggleDetailFavorite() {
    if (!S.detail) return;
    const id = S.detail.id;
    chrome.runtime.sendMessage({ type: 'TOGGLE_FAVORITE', id }, r => {
        if (!S.detail || S.detail.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { showToast(r?.error || t('Nicht möglich')); return; }
        const e = S.entryIndex[id];
        if (e) e.favorite = !!r.favorite;
        (S.allEntries || []).forEach(x => { if (String(x.id) === id) x.favorite = !!r.favorite; });
        (S.pageMatches || []).forEach(x => { if (String(x.id) === id) x.favorite = !!r.favorite; });
        S.listStale = true;
        setFavButton(!!r.favorite);
        showToast(r.favorite ? t('Als Favorit markiert') : t('Favorit entfernt'));
    });
}

// ── Passwort ───────────────────────────────────────────────────────────────
// Liefert das Passwort des geöffneten Eintrags, oder null, wenn es sich nicht abrufen
// ließ (Tresor inzwischen gesperrt, Verbindung weg). Ein Fehlschlag wird nicht gemerkt:
// Sonst gälte der Eintrag danach als „ohne Passwort" und würde leer ausgefüllt.
/** @return {Promise<string|null>} */
async function ensurePassword(id) {
    id = String(id);
    if (S.detail && S.detail.id === id && S.detail.password !== null) return S.detail.password;
    const pw = await new Promise(resolve => {
        chrome.runtime.sendMessage({ type: 'GET_PASSWORD', id }, resp => resolve(resp?.password ?? null));
    });
    if (pw !== null && S.detail && S.detail.id === id) S.detail.password = pw;
    return pw;
}

export async function toggleRevealPass() {
    if (!S.detail) return;
    const pEl = $('detailPass');
    if (S.detail.revealPass) {
        S.detail.revealPass = false;
        pEl.textContent = MASK;
        $('btnRevealPass').textContent = t('Zeigen');
        return;
    }
    const id = S.detail.id;
    pEl.textContent = '…';
    const pw = await ensurePassword(id);
    // Inzwischen ein anderer Eintrag offen: dessen Feld bleibt unberührt.
    if (!S.detail || S.detail.id !== id) return;
    if (pw === null) { pEl.textContent = MASK; passwordUnavailable(); return; }
    S.detail.revealPass = true;
    pEl.textContent = pw || t('(leer)');
    $('btnRevealPass').textContent = t('Verbergen');
}

export async function copyDetailPassword() {
    if (!S.detail) return;
    const id = S.detail.id;
    const pw = await ensurePassword(id);
    if (!S.detail || S.detail.id !== id) return;
    if (pw === null) passwordUnavailable();
    else if (pw) copySecret(pw, t('Passwort kopiert'));
    else showToast(t('Kein Passwort'));
}

// ── Ausfüllen ──────────────────────────────────────────────────────────────
// Knopf im Eintrag. Bei fremder Domain oder unverschlüsselter Seite erscheint eine
// Warnung, und der Knopf verlangt einen zweiten, ausdrücklichen Klick.
function resetFillWarning() {
    S.fillForce = false;
    $('detailFillWarn').style.display = 'none';
    $('btnDetailFill').classList.remove('warn');
    $('btnDetailFill').textContent = t('Auf dieser Seite ausfüllen');
    $('btnDetailFill').disabled = false;
}
export async function fillFromDetail() {
    if (!S.detail) return;
    const id = S.detail.id;
    const btn = $('btnDetailFill');
    btn.disabled = true;
    const res = await fillOnTab(id, S.fillForce);
    if (!S.detail || S.detail.id !== id) return;
    btn.disabled = false;
    if (res === 'ok') { showToast(t('Ausgefüllt')); setTimeout(() => window.close(), 350); return; }
    if (res === 'mismatch' || res === 'insecure') {
        const tab = await activeTab();
        $('detailFillWarn').textContent = res === 'insecure'
            ? t('Diese Seite ({host}) ist nicht verschlüsselt. Der Eintrag ist für eine https-Adresse hinterlegt; das Passwort ginge im Klartext über die Leitung.', { host: hostOf(tab?.url || '') })
            : t('Diese Seite ({host}) passt nicht zur hinterlegten Adresse des Eintrags.', { host: hostOf(tab?.url || '') });
        $('detailFillWarn').style.display = 'block';
        btn.classList.add('warn');
        btn.textContent = t('Trotzdem hier ausfüllen');
        S.fillForce = true;
        return;
    }
    if (res === 'nopass') { passwordUnavailable(); return; }
    showToast(fillErrorText(res), 3000);
}

// ── Löschen ────────────────────────────────────────────────────────────────
// Löschen legt den Eintrag in den Papierkorb. Mit Server ≥ 4 geschieht das sofort
// und lässt sich in der Meldung rückgängig machen; ältere Server können das nicht,
// dort fragt der Knopf vorher nach (zweiter Klick bestätigt).
export function deleteCurrentEntry() {
    if (!S.detail) return;
    const e = S.entryIndex[S.detail.id];
    if (!e) return;
    const btn = $('btnDetailDelete');
    if (S.serverApi < API_EXTRAS && !confirmStep(btn, t('Wirklich löschen?'))) return;

    const id = S.detail.id;
    const title = e.title || t('Eintrag');
    btn.disabled = true;
    chrome.runtime.sendMessage({ type: 'DELETE_ENTRY', id }, resp => {
        btn.disabled = false;
        if (resp?.locked) { showLockScreen(); return; }
        if (!resp?.ok) { showToast(resp?.error || t('Löschen fehlgeschlagen')); return; }
        reload(true);
        if (S.serverApi >= API_EXTRAS) {
            showToast(t('„{title}" gelöscht', { title }), 8000, { label: t('Rückgängig'), fn: () => restoreEntry(id, title) });
        } else {
            showToast(t('Eintrag gelöscht'));
        }
    });
}
function restoreEntry(id, title) {
    chrome.runtime.sendMessage({ type: 'RESTORE_ENTRY', id }, resp => {
        if (resp?.locked) { showLockScreen(); return; }
        if (!resp?.ok) { showToast(resp?.error || t('Wiederherstellen fehlgeschlagen'), 4000); return; }
        reload(true);
        showToast(t('„{title}" wiederhergestellt', { title }));
    });
}
