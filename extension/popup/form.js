/*
 * OpenNIT Vault – Popup: Eintrag anlegen und bearbeiten.
 */
import { t } from '../lib/i18n.js';
import { S, API_FEATURES, API_EXTRAS, closeDetailTimers } from './state.js';
import { $, q, qa, esc, escAttr, showToast, showView } from './ui.js';
import { showLockScreen } from './lock.js';
import { reload } from './list.js';

/** Im Formular wurde etwas geändert, das beim Schließen verloren ginge. */
function touch() { S.formDirty = true; }

export function openNewPanel() {
    S.editingId = null;
    $('panelTitle').textContent = t('Neuen Eintrag anlegen');
    $('nePasswordHint').style.display = 'none';
    showView('edit');
    $('neTitle').value = '';
    $('neUsername').value = '';
    $('nePassword').value = '';
    $('nePassword').type = 'password';
    $('btnRevealNewPw').textContent = t('Zeigen');
    $('neUrl').value = '';
    $('neNotes').value = '';
    $('newEntryMsg').textContent = '';
    resetTotpFields(false);
    resetExtras(null);
    S.editFolder = null;
    loadTargets(() => fillTargetSelect('new'));
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        const url = tabs[0]?.url;
        // Nur Adresse und Pfad: Was hinter ? und # steht, kann ein Sitzungs- oder Rücksetzschlüssel sein.
        try {
            const u = new URL(url || '');
            if (/^https?:$/.test(u.protocol)) $('neUrl').value = u.origin + u.pathname;
        } catch (e) { /* keine Webseite */ }
    });
    S.formDirty = false;
    $('neTitle').focus();
}

export function closeNewPanel() {
    S.editingId = null;
    S.formDirty = false;
    showView('list');
}

// Bestehenden Eintrag im selben Panel bearbeiten. Das Passwortfeld bleibt leer –
// leer bedeutet serverseitig „unverändert", sodass das Passwort das Popup nie verlässt.
export function openEditPanel() {
    if (!S.detail) return;
    const e = S.entryIndex[S.detail.id];
    if (!e) return;

    S.editingId = S.detail.id;
    closeDetailTimers();
    S.detail = null;

    $('panelTitle').textContent = t('Eintrag bearbeiten');
    $('neTitle').value    = e.title || '';
    $('neUsername').value = e.username || '';
    $('nePassword').value = '';
    $('nePassword').type  = 'password';
    $('btnRevealNewPw').textContent = t('Zeigen');
    $('nePasswordHint').style.display = '';
    $('neUrl').value      = e.url || '';
    $('neNotes').value    = e.notes || '';
    $('newEntryMsg').textContent = '';
    resetTotpFields(!!e.has_totp);
    resetExtras(e);
    S.editFolder = e.folder_id ? String(e.folder_id) : '0';
    loadTargets(() => fillTargetSelect('edit', e));

    showView('edit');
    S.formDirty = false;
    $('neTitle').focus();
}

export function toggleRevealNewPw() {
    const f = $('nePassword');
    f.type = f.type === 'password' ? 'text' : 'password';
    $('btnRevealNewPw').textContent = f.type === 'password' ? t('Zeigen') : t('Verbergen');
}

// Generator aus generator.js (gemeinsam mit der Vorschlagsliste auf der Seite).
export function generatePassword() {
    $('nePassword').value = VaultGen.generate(parseInt($('genLen').value, 10) || VaultGen.DEFAULT_LENGTH, $('genSymbols').checked);
    $('nePassword').type = 'text';
    touch();
}

// ── Ziel (persönlich/Ordner/Team) ──────────────────────────────────────────
// Wert der Auswahl: p:<folder> oder t:<team>:<folder>.
function loadTargets(cb) {
    if (S.serverApi < API_FEATURES) { S.targets = null; cb(); return; }
    if (S.targets) { cb(); return; }
    chrome.runtime.sendMessage({ type: 'GET_TARGETS' }, r => { S.targets = r?.ok ? r : null; cb(); });
}
/** @param {'new'|'edit'} mode @param {any} [entry] */
function fillTargetSelect(mode, entry) {
    const sel = $('neTarget');
    const box = $('neTargetBox');
    const targets = S.targets;
    sel.innerHTML = '';
    box.style.display = 'none';
    if (!targets) return;
    const opt = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); };
    const teamLabel = name => t('Team {name}', { name });
    if (mode === 'new') {
        $('neTargetLbl').textContent = t('Ablegen in');
        opt('p:0', t('Persönlich'));
        (targets.personal?.folders || []).forEach(f => opt('p:' + f.id, t('Persönlich') + ' / ' + f.name));
        (targets.teams || []).forEach(tm => {
            if (!tm.can_write) return;
            opt('t:' + tm.id + ':0', teamLabel(tm.name));
            (tm.folders || []).forEach(f => opt('t:' + tm.id + ':' + f.id, teamLabel(tm.name) + ' / ' + f.name));
        });
        sel.value = 'p:0';
        box.style.display = '';
        return;
    }
    // Bearbeiten: nur der Ordner innerhalb des bestehenden Kontexts ist wählbar.
    const team = entry.team_id ? (targets.teams || []).find(tm => String(tm.id) === String(entry.team_id)) : null;
    const folders = entry.team_id ? (team?.folders || []) : (targets.personal?.folders || []);
    if (!folders.length) return;
    const base = entry.team_id ? teamLabel(team?.name || entry.team_name || '') : t('Persönlich');
    $('neTargetLbl').textContent = t('Ordner');
    opt('0', t('Kein Ordner ({base})', { base }));
    folders.forEach(f => opt(String(f.id), base + ' / ' + f.name));
    sel.value = entry.folder_id ? String(entry.folder_id) : '0';
    if (sel.value !== (entry.folder_id ? String(entry.folder_id) : '0')) sel.value = '0';
    // Maßstab für „geändert" ist, was die Auswahl zeigt: Fehlt der Ordner des Eintrags
    // in der Liste, darf ein unberührtes Speichern ihn nicht entfernen.
    S.editFolder = sel.value;
    box.style.display = '';
}

// ── Ablaufdatum und Zusatzfelder ───────────────────────────────────────────
// Im Formular ab Server ≥ 4. Beim Bearbeiten bleiben vorhandene Zusatzfelder
// zunächst ungeladen: Ihr Abruf wird bei geheimen Feldern protokolliert und soll
// nur geschehen, wenn sie wirklich bearbeitet werden.
function resetExtras(entry) {
    const on = S.serverApi >= API_EXTRAS;
    $('neExpiresBox').style.display = on ? '' : 'none';
    $('neFieldsBox').style.display = on ? '' : 'none';
    S.editExpires = entry && entry.expires_at ? String(entry.expires_at).slice(0, 10) : '';
    $('neExpires').value = S.editExpires;
    S.editExpires = $('neExpires').value;   // ein Datum, das das Feld nicht annimmt, gilt nicht als Änderung
    $('neFieldsList').innerHTML = '';
    S.fieldsTouched = false;
    S.fieldsBase = '[]';
    const n = entry ? Number(entry.field_count || 0) : 0;
    const load = $('btnLoadEditFields');
    load.style.display = n > 0 ? '' : 'none';
    load.disabled = false;
    load.textContent = n === 1 ? t('1 Zusatzfeld bearbeiten') : t('{n} Zusatzfelder bearbeiten', { n });
    $('btnAddField').style.display = n > 0 ? 'none' : '';
}
/** @param {{name: string, value: string, is_secret: boolean}} [f] */
function addFieldRow(f) {
    const row = document.createElement('div');
    row.className = 'cf-row';
    const secret = !!(f && f.is_secret);
    row.innerHTML = '<div class="cf-inputs">'
        + '<input class="panel-input cf-name" type="text" placeholder="' + escAttr(t('Name')) + '" aria-label="' + escAttr(t('Name des Zusatzfelds')) + '" autocomplete="off" spellcheck="false" maxlength="100">'
        + '<input class="panel-input cf-val" type="' + (secret ? 'password' : 'text') + '" placeholder="' + escAttr(t('Wert')) + '" aria-label="' + escAttr(t('Wert des Zusatzfelds')) + '" autocomplete="off" spellcheck="false">'
        + '</div><div class="cf-opts"><label><input type="checkbox" class="cf-secret"' + (secret ? ' checked' : '') + '> ' + esc(t('Geheim')) + '</label>'
        + '<button class="link-btn danger cf-del" type="button">' + esc(t('Entfernen')) + '</button></div>';
    q('.cf-name', row).value = f ? f.name : '';
    q('.cf-val', row).value = f ? f.value : '';
    q('.cf-secret', row).addEventListener('change', ev => { q('.cf-val', row).type = ev.target.checked ? 'password' : 'text'; });
    q('.cf-del', row).addEventListener('click', () => { row.remove(); S.fieldsTouched = true; touch(); });
    $('neFieldsList').appendChild(row);
    return row;
}
export function addEmptyField() {
    q('.cf-name', addFieldRow()).focus();
    S.fieldsTouched = true;
    touch();
}
export function loadEditFields() {
    if (!S.editingId) return;
    const id = S.editingId;
    const btn = $('btnLoadEditFields');
    btn.disabled = true;
    chrome.runtime.sendMessage({ type: 'GET_FIELDS', id }, r => {
        if (S.editingId !== id) return;
        btn.disabled = false;
        if (r?.locked) { showLockScreen(true); return; }
        if (!r?.ok) { $('newEntryMsg').textContent = r?.error || t('Zusatzfelder nicht abrufbar.'); return; }
        (r.fields || []).forEach(f => addFieldRow(f));
        S.fieldsTouched = true;
        S.fieldsBase = JSON.stringify(collectFields());
        btn.style.display = 'none';
        $('btnAddField').style.display = '';
    });
}
function collectFields() {
    return qa('#neFieldsList .cf-row').map(row => ({
        name: q('.cf-name', row).value.trim(),
        value: q('.cf-val', row).value,
        is_secret: q('.cf-secret', row).checked,
    })).filter(f => f.name !== '' || f.value !== '');   // ganz leere Zeilen zählen nicht
}

// ── 2FA-Secret ─────────────────────────────────────────────────────────────
// Beim Bearbeiten eines Eintrags mit hinterlegtem Secret bleibt das Feld leer
// (leer = unverändert) und die Entfernen-Option erscheint.
function resetTotpFields(hasTotp) {
    const f = $('neTotp');
    f.value = '';
    f.placeholder = hasTotp ? t('2FA-Secret (leer = unverändert)') : t('2FA-Secret (Base32 oder otpauth://-Link)');
    $('neTotpClear').checked = false;
    $('neTotpClearRow').style.display = hasTotp ? 'flex' : 'none';
}

// Bringt die Eingabe in die Form, die der Server ablegt: Base32 in Großbuchstaben,
// ohne Leerzeichen/Bindestriche/Padding. Aus einem otpauth://totp/-Link zählt nur
// der Secret-Parameter; abweichende Parameter (Algorithmus, Stellen, Periode)
// werden abgewiesen, weil daraus nur falsche Codes entstünden.
// Rückgabe: '' bei leerer Eingabe, Secret bei gültiger, null bei unbrauchbarer.
function normalizeTotpSecret(input) {
    let s = String(input || '').trim();
    if (!s) return '';
    if (/^otpauth:\/\//i.test(s)) {
        let u;
        try { u = new URL(s); } catch { return null; }
        if (u.protocol.toLowerCase() !== 'otpauth:' || u.host.toLowerCase() !== 'totp') return null;
        const p = u.searchParams;
        if ((p.get('algorithm') || 'SHA1').toUpperCase() !== 'SHA1') return null;
        if ((p.get('digits') || '6') !== '6' || (p.get('period') || '30') !== '30') return null;
        s = p.get('secret') || '';
    }
    s = s.replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '');
    return /^[A-Z2-7]+$/.test(s) ? s : null;
}

// ── Speichern ──────────────────────────────────────────────────────────────
// Speichern läuft – wie alle anderen Aufrufe – über den Background-Service-Worker,
// der den gültigen Zugang beisteuert.
export function saveNewEntry() {
    const title = $('neTitle').value.trim();
    if (!title) { $('newEntryMsg').textContent = t('Titel ist erforderlich.'); return; }
    const totp = normalizeTotpSecret($('neTotp').value);
    if (totp === null) {
        $('newEntryMsg').textContent = t('Ungültiges 2FA-Secret: Base32 oder otpauth://-Link (Standard-TOTP) erwartet.');
        return;
    }

    const fields = S.serverApi >= API_EXTRAS && S.fieldsTouched ? collectFields() : null;
    if (fields && fields.some(f => f.name === '')) {
        $('newEntryMsg').textContent = t('Jedes Zusatzfeld braucht einen Namen.');
        return;
    }

    $('btnSaveNew').disabled = true;
    $('btnSaveNew').textContent = '...';
    $('newEntryMsg').textContent = '';

    /** @type {any} */
    const entry = {
        title:    title,
        username: $('neUsername').value.trim(),
        password: $('nePassword').value,
        url:      $('neUrl').value.trim(),
        notes:    $('neNotes').value.trim(),
        totp:     totp,
        totp_clear: !!(S.editingId && $('neTotpClear').checked),
    };
    if (S.serverApi >= API_EXTRAS) {
        // Ablaufdatum nur senden, wenn es sich geändert hat (leer entfernt es);
        // Zusatzfelder nur, wenn sie sich gegenüber dem geladenen Stand geändert haben.
        const exp = $('neExpires').value;
        if (exp !== S.editExpires) entry.expires_at = exp;
        if (fields && JSON.stringify(fields) !== S.fieldsBase) entry.fields = fields;
    }
    const sel = $('neTarget');
    if ($('neTargetBox').style.display !== 'none' && sel.value) {
        if (S.editingId) {
            if (sel.value !== S.editFolder) entry.folder_id = sel.value === '0' ? '' : sel.value;
        } else {
            const tv = sel.value.split(':');
            if (tv[0] === 't') { entry.team_id = tv[1]; entry.folder_id = tv[2] !== '0' ? tv[2] : ''; }
            else entry.folder_id = tv[1] !== '0' ? tv[1] : '';
        }
    }
    const msg = S.editingId
        ? { type: 'UPDATE_ENTRY', id: S.editingId, entry }
        : { type: 'CREATE_ENTRY', entry };
    const wasEditing = !!S.editingId;
    const sentTotp = !!totp;

    chrome.runtime.sendMessage(msg, resp => {
        $('btnSaveNew').disabled = false;
        $('btnSaveNew').textContent = t('Speichern');
        if (resp?.ok) {
            const savedId = String(wasEditing ? S.editingId : (resp.id ?? ''));
            closeNewPanel();
            reload(true, () => {
                // Ein älterer Server verwirft ein gesendetes 2FA-Secret stillschweigend –
                // das sieht man nur daran, dass der Eintrag danach kein 2FA trägt.
                const saved = S.entryIndex[savedId];
                if (sentTotp && saved && !saved.has_totp) {
                    showToast(t('Gespeichert – aber der Server hat das 2FA-Secret nicht übernommen (Server-Update nötig)'), 6000);
                }
            });
            showToast(wasEditing ? t('Eintrag aktualisiert') : t('Eintrag gespeichert'));
            return;
        }
        // Gesperrt: Das Formular bleibt erhalten und kommt nach der PIN zurück.
        if (resp?.locked) { showLockScreen(true); return; }
        $('newEntryMsg').textContent = resp?.error || t('Fehler beim Speichern.');
    });
}
