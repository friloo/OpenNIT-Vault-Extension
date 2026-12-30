/*
 * Was die Erweiterung im Browser selbst zeigt: Zähler am Symbol, Kontextmenü,
 * Popup öffnen.
 */
import { local, on } from './store.js';
import { isUnlocked } from './lock.js';
import { fetchEntries, fetchPassword, fetchTotp, matching, entryMatches, insecureFor } from './entries.js';
import { copySecret, writeClipboard } from './clipboard.js';
import { showToast } from './inpage.js';
import { t } from '../lib/i18n.js';

async function openPopupSafe() {
    try { await chrome.action.openPopup(); return true; } catch (e) { return false; }
}
// Öffnet das Popup; wo der Browser das nicht zulässt (ältere Versionen, Fenster
// ohne Symbolleiste), erscheint dieselbe Oberfläche als kleines Fenster.
export async function openVault() {
    if (await openPopupSafe()) return;
    try {
        await chrome.windows.create({ url: chrome.runtime.getURL('popup.html?window=1'), type: 'popup', width: 380, height: 600 });
    } catch (e) { /* ignore */ }
}
on('device-unlocked', () => { openPopupSafe(); });

// ── Kontextmenü: Benutzername / Passwort / 2FA-Code in das Feld einfügen ──────
// Die Untermenüs folgen dem aktiven Tab: je passendem Eintrag ein Zweig.
const MENU_ROOT = 'onv-root';
function menuRemoveAll() {
    return new Promise(r => { try { chrome.contextMenus.removeAll(() => { void chrome.runtime.lastError; r(undefined); }); } catch (e) { r(undefined); } });
}
function menuCreate(props) {
    try { chrome.contextMenus.create(props, () => { void chrome.runtime.lastError; }); } catch (e) { /* ignore */ }
}
let menuBuild = Promise.resolve();
function rebuildContextMenu(tabUrl) {
    // Nacheinander: Zwei Aufbauten zugleich legten Einträge doppelt an.
    menuBuild = menuBuild.then(() => buildContextMenu(tabUrl)).catch(() => {});
    return menuBuild;
}
async function buildContextMenu(tabUrl) {
    if (!chrome.contextMenus) return;
    await menuRemoveAll();
    menuCreate({ id: MENU_ROOT, title: 'OpenNIT Vault', contexts: ['editable'] });
    if (!tabUrl || !/^https?:/i.test(tabUrl)) {
        menuCreate({ id: 'onv-none', parentId: MENU_ROOT, title: t('Auf dieser Seite nicht verfügbar'), enabled: false, contexts: ['editable'] });
        return;
    }
    if (!(await isUnlocked())) {
        menuCreate({ id: 'onv-locked', parentId: MENU_ROOT, title: t('Tresor gesperrt – Popup öffnen'), contexts: ['editable'] });
        return;
    }
    const r = await fetchEntries();
    const found = (await matching(r.entries || [], tabUrl)).slice(0, 8);
    if (!found.length) {
        menuCreate({ id: 'onv-none', parentId: MENU_ROOT, title: t('Kein Eintrag für diese Seite'), enabled: false, contexts: ['editable'] });
        return;
    }
    found.forEach(e => {
        const pid = 'onv-e-' + e.id;
        const label = (e.title || t('Eintrag')) + (e.username ? ' (' + e.username + ')' : '');
        menuCreate({ id: pid, parentId: MENU_ROOT, title: label.slice(0, 60), contexts: ['editable'] });
        menuCreate({ id: pid + '-user', parentId: pid, title: t('Benutzername einfügen'), contexts: ['editable'], enabled: !!e.username });
        menuCreate({ id: pid + '-pass', parentId: pid, title: t('Passwort einfügen'), contexts: ['editable'] });
        if (e.has_totp) menuCreate({ id: pid + '-totp', parentId: pid, title: t('2FA-Code einfügen'), contexts: ['editable'] });
    });
}

// ── Zähler am Symbol: Anzahl der Einträge für die Seite des Tabs ─────────────
// Gesperrt oder ohne Treffer bleibt das Symbol leer. Abschaltbar in den Einstellungen.
async function badgeEntries() {
    const c = await local.get(['showBadge']);
    if (c.showBadge === false || !(await isUnlocked())) return null;
    return (await fetchEntries()).entries || null;
}
async function updateBadge(tab, entries) {
    if (!tab || !tab.id || !chrome.action || !chrome.action.setBadgeText) return;
    let text = '';
    try {
        if (entries === undefined) entries = await badgeEntries();
        if (entries && /^https?:/i.test(tab.url || '')) {
            const n = (await matching(entries, tab.url)).length;
            if (n > 0) text = n > 99 ? '99+' : String(n);
        }
        await chrome.action.setBadgeText({ tabId: tab.id, text });
    } catch (e) { /* Tab inzwischen geschlossen */ }
}
function initBadgeColors() {
    try {
        chrome.action.setBadgeBackgroundColor({ color: '#1f5f86' });
        if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#ffffff' });
    } catch (e) { /* ignore */ }
}

// Menü (für den Tab im Vordergrund) und Zähler nachziehen. Die Zähler gelten je Tab
// und werden für alle Tabs erneuert, damit beim Wechseln kein alter Stand aufblitzt.
export async function refreshTabUi() {
    try {
        const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
        await rebuildContextMenu(front && front.url);
        const entries = await badgeEntries();
        const tabs = await chrome.tabs.query({});
        await Promise.all(tabs.map(tab => updateBadge(tab, entries)));
    } catch (e) { /* ignore */ }
}
// Tab- oder Fensterwechsel betrifft nur den Tab im Vordergrund.
async function refreshFrontTab() {
    try {
        const [front] = await chrome.tabs.query({ active: true, currentWindow: true });
        await rebuildContextMenu(front && front.url);
        await updateBadge(front);
    } catch (e) { /* ignore */ }
}
const soon = () => setTimeout(refreshTabUi, 50);
on('entries-changed', soon);
on('locked', soon);
on('reset', soon);
on('unlocked', () => {
    soon();
    // Seiten, die gerade den Hinweis „Tresor gesperrt" zeigen, laden ihre Vorschläge neu.
    chrome.tabs.query({ active: true }).then(tabs => tabs.forEach(tab => {
        if (!tab.id || !/^https?:/i.test(tab.url || '')) return;
        chrome.tabs.sendMessage(tab.id, { type: 'VAULT_UNLOCKED' }).catch(() => {});
    })).catch(() => {});
});

async function onMenuClick(info, tab) {
    if (!tab || !tab.id) return;
    if (info.menuItemId === 'onv-locked') { await openVault(); return; }
    const m = /^onv-e-(\d+)-(user|pass|totp)$/.exec(String(info.menuItemId));
    if (!m) return;
    const r = await fetchEntries();
    const e = (r.entries || []).find(x => String(x.id) === m[1]);
    if (!e) return;
    // Das Menü wurde für die Seite gebaut, die beim Aufbau im Vordergrund war. Beim Klick
    // zählt, wohin eingefügt wird: die Adresse des Rahmens mit dem Feld, wie der Browser sie
    // meldet. Passt der Eintrag dort nicht oder ist die Seite unverschlüsselt, öffnet sich
    // das Popup – dort gibt es die Warnungen und die bewusste Entscheidung.
    const target = String((info.frameId ? info.frameUrl : tab.url) || '');
    if (!/^https?:/i.test(target) || !(await entryMatches(e, target, { ignoreNever: true })) || await insecureFor(e, target)) {
        await rebuildContextMenu(tab.url);
        await openVault();
        return;
    }
    let value = '';
    if (m[2] === 'user') value = e.username || '';
    else if (m[2] === 'pass') value = (await fetchPassword(e.id)) || '';
    else { const code = await fetchTotp(e.id); value = (code && code.code) || ''; }
    if (!value) return;
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'VAULT_INSERT', value }, { frameId: info.frameId || 0 }).catch(() => null);
    if (resp && resp.inserted) return;
    // Kein Feld im Fokus oder Seite ohne Inhaltsskript: in die Zwischenablage legen.
    const copied = m[2] === 'user' ? await writeClipboard(value) : await copySecret(value);
    if (resp) showToast(tab.id, { text: !copied ? 'clip_failed' : m[2] === 'user' ? 'user_copied' : 'clip_copied' });
}

/**
 * Die Ereignisse müssen sofort beim Start des Workers angemeldet sein; gearbeitet
 * wird erst, wenn die Sprache geladen ist.
 * @param {Promise<any>} ready
 */
export function initUi(ready) {
    chrome.tabs.onActivated.addListener(() => { ready.then(refreshFrontTab); });
    chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
        // Schon mit der neuen Adresse, nicht erst nach dem Laden: Eine Seite, die nie fertig
        // lädt, bekäme sonst das Menü der Seite davor.
        if (info.status !== 'complete' && !info.url) return;
        ready.then(() => {
            if (tab.active) refreshFrontTab();
            if (info.status === 'complete') updateBadge(tab);
        });
    });
    chrome.windows.onFocusChanged.addListener(() => { ready.then(refreshFrontTab); });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes.showBadge || changes.lang || changes.matchModes)) ready.then(refreshTabUi);
    });
    if (chrome.contextMenus) chrome.contextMenus.onClicked.addListener((info, tab) => { ready.then(() => onMenuClick(info, tab)); });
    initBadgeColors();
    ready.then(refreshTabUi);
}
