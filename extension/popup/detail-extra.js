/*
 * OpenNIT Vault – Popup: Teile des geöffneten Eintrags, die erst auf Abruf oder
 * mit eigener Uhr erscheinen – 2FA-Code, Ablaufdatum, Zusatzfelder, Passkeys.
 */
import { locale, t } from '../lib/i18n.js';
import { S, TOTP_PERIOD, closeDetailTimers } from './state.js';
import { $, q, confirmStep, copySecret, esc, escAttr, showToast } from './ui.js';
import { showLockScreen } from './lock.js';

export function renderExpires(raw) {
    const box = $('fieldExpires');
    const el  = $('detailExpires');
    if (!raw) { box.style.display = 'none'; return; }
    const d = new Date(String(raw).replace(' ', 'T'));
    if (isNaN(d.getTime())) { box.style.display = 'none'; return; }
    const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
    const date = d.toLocaleDateString(locale());
    el.className = 'detail-expires' + (days < 0 ? ' over' : days <= 14 ? ' soon' : '');
    el.textContent = days < 0 ? t('{date} – abgelaufen', { date })
        : days === 0 ? t('{date} – heute', { date })
        : days === 1 ? t('{date} – in 1 Tag', { date })
        : days <= 14 ? t('{date} – in {n} Tagen', { date, n: days })
        : date;
    box.style.display = '';
}

export function loadDetailFields(id) {
    const host = $('detailFields');
    host.innerHTML = '<span class="pk-meta">…</span>';
    chrome.runtime.sendMessage({ type: 'GET_FIELDS', id }, r => {
        if (!S.detail || S.detail.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { host.innerHTML = '<span class="pk-meta">' + esc(r?.error || t('Nicht verfügbar')) + '</span>'; return; }
        host.innerHTML = '';
        (r.fields || []).forEach((f, i) => {
            const row = document.createElement('div');
            row.className = 'fl-row';
            const shown = f.is_secret ? '•'.repeat(Math.min(String(f.value).length || 6, 12)) : f.value;
            row.innerHTML = '<span class="fl-name" title="' + escAttr(f.name) + '">' + esc(f.name) + '</span>'
                + '<span class="fl-val' + (f.is_secret ? ' mono' : '') + '" id="flv' + i + '">' + esc(shown) + '</span>'
                + (f.is_secret ? '<button class="field-btn plain" data-act="reveal">' + esc(t('Zeigen')) + '</button>' : '')
                + '<button class="field-btn" data-act="copy">' + esc(t('Kopieren')) + '</button>';
            let revealed = false;
            q('[data-act="reveal"]', row)?.addEventListener('click', () => {
                revealed = !revealed;
                q('#flv' + i, row).textContent = revealed ? f.value : shown;
                q('[data-act="reveal"]', row).textContent = revealed ? t('Verbergen') : t('Zeigen');
            });
            q('[data-act="copy"]', row).addEventListener('click', () => {
                copySecret(f.value, t('Kopiert'));
            });
            host.appendChild(row);
        });
        if (!host.children.length) host.innerHTML = '<span class="pk-meta">' + esc(t('Keine Zusatzfelder.')) + '</span>';
    });
}

export function loadDetailPasskeys(id, writable) {
    const host = $('detailPasskeys');
    const none = () => { host.innerHTML = '<span class="pk-meta">' + esc(t('Keine Passkeys.')) + '</span>'; };
    chrome.runtime.sendMessage({ type: 'GET_ENTRY_PASSKEYS', id }, r => {
        if (!S.detail || S.detail.id !== id) return;
        if (r?.locked) { showLockScreen(); return; }
        if (!r?.ok) { host.innerHTML = '<span class="pk-meta">' + esc(r?.error || t('Nicht verfügbar')) + '</span>'; return; }
        host.innerHTML = '';
        (r.passkeys || []).forEach(k => {
            const row = document.createElement('div');
            row.className = 'pk-row';
            const who = k.user_display || k.user_name || '';
            const usedAt = k.last_used_at ? new Date(String(k.last_used_at).replace(' ', 'T')) : null;
            const used = usedAt && !isNaN(usedAt.getTime()) ? t('zuletzt {date}', { date: usedAt.toLocaleDateString(locale()) }) : t('noch nicht verwendet');
            row.innerHTML = '<span class="pk-info" title="' + escAttr(k.rp_id + (who ? ' · ' + who : '')) + '">' + esc(k.rp_id) + (who ? ' <span class="pk-meta">' + esc(who) + '</span>' : '') + '</span>'
                + '<span class="pk-meta">' + esc(used) + '</span>'
                + (writable ? '<button class="field-btn danger" data-act="del">' + esc(t('Entfernen')) + '</button>' : '');
            q('[data-act="del"]', row)?.addEventListener('click', ev => {
                // Ohne Passkey ist die Anmeldung damit nicht mehr möglich – deshalb zweistufig.
                if (!confirmStep(ev.currentTarget, t('Wirklich?'))) return;
                chrome.runtime.sendMessage({ type: 'PASSKEY_DELETE', id: k.id }, d => {
                    if (!d?.ok) { showToast(d?.error || t('Löschen fehlgeschlagen')); return; }
                    row.remove();
                    showToast(t('Passkey gelöscht'));
                    const pe = S.entryIndex[String(id)];
                    if (pe && pe.passkey_count > 0) pe.passkey_count--;
                    if (!host.children.length) none();
                });
            });
            host.appendChild(row);
        });
        if (!host.children.length) none();
    });
}

// Restlaufzeit des 2FA-Codes. Die Anzeige rechnet gegen einen festen Ablaufzeitpunkt
// statt blind herunterzuzählen – so bleibt sie korrekt, wenn der Timer gedrosselt wird
// oder ein Tick ausfällt. Nachgeladen wird erst, wenn der Code abgelaufen ist, und pro
// Ablauf nur einmal.
export function loadDetailTotp(id) {
    const codeEl = $('detailTotp');
    const secsEl = $('detailTotpSecs');
    const barEl  = $('detailTotpBar');
    codeEl.textContent = '…';
    codeEl.dataset.code = '';
    secsEl.textContent = '';

    let deadline  = 0;
    let refetching = false;

    const stillOpen = () => S.detail && S.detail.id === String(id);

    const render = () => {
        const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        secsEl.textContent = secs + 's';
        if (barEl) {
            barEl.style.width = Math.min(100, Math.round(secs / TOTP_PERIOD * 100)) + '%';
            barEl.classList.toggle('low', secs <= 10);
        }
        return secs;
    };

    const apply = (code, remaining) => {
        codeEl.textContent = code.slice(0, 3) + ' ' + code.slice(3);
        codeEl.dataset.code = code;
        // Der Server liefert die Restsekunden des laufenden Zeitfensters; daraus wird
        // ein Ablaufzeitpunkt, gegen den die Anzeige lokal rechnet.
        deadline = Date.now() + (Number(remaining) > 0 ? Number(remaining) : TOTP_PERIOD) * 1000;
        render();
    };

    const refetch = () => {
        if (refetching) return;
        refetching = true;
        chrome.runtime.sendMessage({ type: 'GET_TOTP', id }, r => {
            refetching = false;
            if (!stillOpen()) return;
            if (r?.code) { apply(r.code, r.remaining); return; }
            // Kein Code mehr (gesperrt oder Verbindung weg) – Anzeige zurücksetzen
            // statt weiter auf einem abgelaufenen Wert stehen zu bleiben.
            closeDetailTimers();
            codeEl.textContent = '—';
            codeEl.dataset.code = '';
            secsEl.textContent = '';
            if (barEl) barEl.style.width = '0%';
        });
    };

    chrome.runtime.sendMessage({ type: 'GET_TOTP', id }, resp => {
        if (!stillOpen()) return;
        if (!resp?.code) { codeEl.textContent = '—'; return; }
        apply(resp.code, resp.remaining);

        if (S.detail.totpInterval) clearInterval(S.detail.totpInterval);
        S.detail.totpInterval = setInterval(() => {
            if (!stillOpen()) return;
            if (render() === 0) refetch();
        }, 1000);
    });
}
