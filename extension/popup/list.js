/*
 * OpenNIT Vault – Popup: Liste der Einträge, Suche, Tastatur-Auswahl.
 */
import { t } from '../lib/i18n.js';
import { S, API_FEATURES, closeDetailTimers, indexEntries } from './state.js';
import { $, q, qa, esc, escAttr, monogram, openOptions, setIcon, setStatus, showToast, showView } from './ui.js';
import { boot } from './boot.js';
import { showLockScreen } from './lock.js';
import { openDetail } from './detail.js';
import { fillErrorText, fillOnTab, passwordUnavailable } from './fill.js';

/** @param {boolean} [force] @param {() => void} [afterLoad] */
export function reload(force, afterLoad) {
    closeDetailTimers();
    S.detail = null;
    S.selIndex = -1;
    $('search').value = '';
    $('listWrap').innerHTML = '<div class="loading"><div class="spin"></div></div>';
    showView('list');

    chrome.runtime.sendMessage({ type: 'GET_ENTRIES', force }, resp => {
        // Serverseitig gesperrt (Token-Härtung) → PIN-Schirm zeigen.
        if (resp?.locked) { showLockScreen(); return; }
        S.allEntries = resp?.entries ?? null;
        S.entryIndex = {};
        if (S.allEntries === null) {
            setStatus('offline', t('Nicht verbunden'));
            $('listWrap').innerHTML = '<div class="error">' + esc(t('Keine Verbindung zum Server.'))
                + '<div class="error-actions"><button class="field-btn" id="btnRetry">' + esc(t('Erneut versuchen')) + '</button>'
                + '<button class="field-btn plain" id="btnErrOptions">' + esc(t('Einstellungen')) + '</button></div></div>';
            $('btnRetry').addEventListener('click', boot);
            $('btnErrOptions').addEventListener('click', openOptions);
            $('searchWrap').style.display = 'none';
            $('footer').style.display = 'none';
            return;
        }
        indexEntries(S.allEntries);
        loadHealth();
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const url = tabs[0]?.url;
            if (url && !url.startsWith('chrome://') && !url.startsWith('chrome-extension://')) {
                chrome.runtime.sendMessage({ type: 'GET_MATCHING_ENTRIES', url }, r2 => {
                    S.pageMatches = r2?.entries || [];
                    indexEntries(S.pageMatches);
                    onSearch();   // berücksichtigt, was während des Ladens getippt wurde
                    if (afterLoad) afterLoad();
                });
            } else {
                S.pageMatches = [];
                onSearch();
                if (afterLoad) afterLoad();
            }
        });
    });
}

// Passwort-Gesundheit (schwach / mehrfach) kommt vom Server ohne Passwörter;
// die Marker werden nachträglich in die bereits gezeichnete Liste gesetzt.
function loadHealth() {
    if (S.serverApi < API_FEATURES) return;
    chrome.runtime.sendMessage({ type: 'GET_HEALTH' }, r => {
        if (!r?.ok) return;
        S.healthMap = r.entries || {};
        qa('#eList .entry').forEach(row => {
            const tags = q('.entry-tags', row);
            if (tags && !q('.entry-warn', tags)) tags.insertAdjacentHTML('beforeend', healthBadges(row.dataset.id));
        });
    });
}
function healthBadges(id) {
    const h = S.healthMap && S.healthMap[String(id)];
    if (!h) return '';
    return (h.weak ? '<span class="entry-warn" title="' + escAttr(t('Schwaches Passwort')) + '">' + esc(t('schwach')) + '</span>' : '')
         + (h.reused > 1 ? '<span class="entry-warn reused" title="' + escAttr(t('Passwort wird {n}-mal verwendet', { n: h.reused })) + '">' + esc(t('mehrfach')) + '</span>' : '');
}

function renderDefault() {
    S.selIndex = -1;
    const group = (label, list, cls) => '<div class="section-lbl">' + label + '</div>' +
        '<div class="group' + (cls ? ' ' + cls : '') + '">' + list.map(e => entryHtml(e, cls === 'match')).join('') + '</div>';
    // Favoriten und zuletzt verwendete Einträge vor der Gesamtliste (eine Liste für
    // die Tastaturnavigation). Gibt es Treffer für die Seite, stehen sie ganz oben:
    // Ein Klick füllt direkt aus, die Einzelheiten öffnet der Pfeil. Der übrige
    // Tresor folgt darunter, damit ein anderer Eintrag ohne Suche erreichbar bleibt.
    const matchIds = new Set(S.pageMatches.map(e => String(e.id)));
    const all    = S.allEntries || [];
    const rest   = all.filter(e => !matchIds.has(String(e.id)));
    const favs   = rest.filter(e => e.favorite);
    const recent = rest.filter(e => e.last_used_at && !e.favorite)
        .sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at))).slice(0, 5);
    let html = '';
    if (S.pageMatches.length) html += group('<span>' + esc(t('Für diese Seite')) + '</span><span class="section-hint">' + esc(t('Klick füllt aus')) + '</span>', S.pageMatches, 'match');
    if (favs.length)   html += group(esc(t('Favoriten')), favs);
    if (recent.length) html += group(esc(t('Zuletzt verwendet')), recent);
    if (S.pageMatches.length) {
        if (rest.length) html += group(esc(t('Weitere Einträge ({n})', { n: rest.length })), rest);
    } else {
        html += all.length ? group(esc(t('Alle Einträge ({n})', { n: all.length })), all)
                           : '<div class="empty">' + esc(t('Noch keine Einträge vorhanden.')) + '</div>';
    }
    $('listWrap').innerHTML = '<div class="entries scrollable" id="eList">' + html + '</div>';
    const el = $('eList');
    if (el) attachHandlers(el);
}

export function onSearch() {
    S.selIndex = -1;
    const term = ($('search').value || '').trim().toLowerCase();
    if (!term) { renderDefault(); return; }
    if (!S.allEntries) return;

    const filtered = S.allEntries.filter(e =>
        (e.title    ||'').toLowerCase().includes(term) ||
        (e.username ||'').toLowerCase().includes(term) ||
        (e.url      ||'').toLowerCase().includes(term) ||
        (e.notes    ||'').toLowerCase().includes(term) ||
        (e.team_name||'').toLowerCase().includes(term)
    );

    $('listWrap').innerHTML = '<div class="entries scrollable" id="eList">' +
        (filtered.length
            ? '<div class="section-lbl">' + esc(t('Suche ({n})', { n: filtered.length })) + '</div><div class="group">' + filtered.map(e => entryHtml(e)).join('') + '</div>'
            : '<div class="empty">' + esc(t('Keine Einträge gefunden.')) + '</div>') +
        '</div>';

    const el = $('eList');
    if (el) attachHandlers(el);
}

// Tastatur-Navigation aus dem Suchfeld heraus: ↑↓ wählt, Enter führt die Hauptaktion
// der Zeile aus (ausfüllen oder öffnen), Umschalt+Enter öffnet immer die Einzelheiten.
export function onListKeydown(e) {
    if (S.view !== 'list') return;
    const items = qa('#eList .entry');
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(items, S.selIndex + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(items, S.selIndex - 1); }
    else if (e.key === 'Enter') {
        e.preventDefault();
        const target = S.selIndex >= 0 ? items[S.selIndex] : items[0];
        if (!target) return;
        if (e.shiftKey) openDetail(target.dataset.id); else activateRow(target);
    }
}
function setSel(items, idx) {
    items.forEach(i => i.classList.remove('kbd-sel'));
    S.selIndex = Math.max(0, Math.min(idx, items.length - 1));
    const el = items[S.selIndex];
    if (el) { el.classList.add('kbd-sel'); el.scrollIntoView({ block: 'nearest' }); }
}

// ── Zeilen (Klick öffnet den Eintrag) ──────────────────────────────────────
// fill: Zeile eines Treffers für die Seite – ein Klick füllt aus, der Pfeil öffnet den Eintrag.
/** @param {any} e @param {boolean} [fill] */
function entryHtml(e, fill) {
    const user = e.username
        ? '<div class="entry-user">' + esc(e.username) + '</div>'
        : '<div class="entry-user none">' + esc(t('Kein Benutzername')) + '</div>';
    const tags = (e.has_totp ? '<span class="entry-2fa">2FA</span>' : '')
        + (e.team_name ? '<span class="team-badge" title="' + escAttr(e.team_name) + '">' + esc(e.team_name) + '</span>' : '')
        + healthBadges(e.id);
    const firstUrl = String(e.url || '').split('\n')[0];
    const name = (e.title || t('Eintrag')) + (e.username ? ', ' + e.username : '');
    const label = fill ? t('Ausfüllen: {name}', { name }) : t('Öffnen: {name}', { name });
    const more = fill
        ? '<button class="entry-more" type="button" title="' + escAttr(t('Eintrag ansehen')) + '" aria-label="' + escAttr(t('Eintrag {title} ansehen', { title: e.title || '' })) + '">'
          + '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg></button>'
        : '';
    return `
        <div class="entry" role="button" tabindex="0" data-id="${escAttr(e.id)}" data-act="${fill ? 'fill' : 'open'}" data-domain="${escAttr(e.favicon_domain)}" title="${escAttr(fill ? t('Auf dieser Seite ausfüllen') : firstUrl)}" aria-label="${escAttr(label)}">
            <div class="entry-icon">${monogram(e.title)}</div>
            <div class="entry-info">
                <div class="entry-title">${e.favorite ? '<span class="entry-fav" title="' + escAttr(t('Favorit')) + '">&#9733;</span>' : ''}${esc(e.title)}</div>
                ${user}
            </div>
            <div class="entry-tags">${tags}</div>
            ${more}
        </div>
    `;
}

// Das Fenster kann sich auch durch einen Klick auf der Webseite öffnen (verdeckte Vorschlagsliste).
// Der zweite Klick eines Doppelklicks dort darf hier nichts auslösen: In den ersten Augenblicken
// nach dem Öffnen zählt kein Mausklick auf einen Eintrag. Die Tastatur ist nicht betroffen.
const ARM_MS = 600;
function attachHandlers(container) {
    qa('.entry', container).forEach(row => {
        row.addEventListener('click', ev => {
            if (performance.now() < ARM_MS) return;
            if (ev.target.closest('.entry-more')) { openDetail(row.dataset.id); return; }
            activateRow(row);
        });
        row.addEventListener('keydown', ev => {
            if (ev.target !== row) return;   // der Pfeil-Knopf behält sein eigenes Verhalten
            if (ev.key !== 'Enter' && ev.key !== ' ') return;
            ev.preventDefault();
            if (ev.shiftKey) openDetail(row.dataset.id); else activateRow(row);
        });
    });
    loadFavicons(container);
}
function activateRow(row) {
    if (row.dataset.act === 'fill') quickFill(row); else openDetail(row.dataset.id);
}
async function quickFill(row) {
    if (row.classList.contains('busy')) return;
    row.classList.add('busy');
    const res = await fillOnTab(row.dataset.id, false);
    row.classList.remove('busy');
    if (res === 'ok') { showToast(t('Ausgefüllt')); setTimeout(() => window.close(), 350); return; }
    // Die Seite hat inzwischen gewechselt: im Eintrag entscheidet der Nutzer selbst.
    if (res === 'mismatch' || res === 'insecure') { openDetail(row.dataset.id); return; }
    if (res === 'nopass') { passwordUnavailable(); return; }
    showToast(fillErrorText(res), 3000);
}

function loadFavicons(container) {
    qa('.entry[data-domain]', container).forEach(row => {
        if (!row.dataset.domain) return;
        const id = row.dataset.id;
        chrome.runtime.sendMessage({ type: 'GET_FAVICON', id }, resp => {
            if (resp?.dataUrl) {
                const ic = q('.entry-icon', row);
                if (ic) setIcon(ic, resp.dataUrl);
            }
        });
    });
}
