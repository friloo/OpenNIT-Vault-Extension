/*
 * OpenNIT Vault – Popup: Helfer für die Oberfläche.
 *
 * Zugriff auf Elemente, Ansichten, Status im Kopf, kurze Meldungen, Kopieren.
 */
import { t } from '../lib/i18n.js';
import { S } from './state.js';

/** @param {string} id @return {any} */
export function $(id) { return document.getElementById(id); }
/** Erstes passendes Element unter `root`. @param {string} sel @param {ParentNode} [root] @return {any} */
export function q(sel, root) { return (root || document).querySelector(sel); }
/** Alle passenden Elemente unter `root`. @param {string} sel @param {ParentNode} [root] @return {any[]} */
export function qa(sel, root) { return [...(root || document).querySelectorAll(sel)]; }

export function esc(s)     { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
export function escAttr(s) { return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
/**
 * Setzt ein Bild als Symbol – über das DOM, nicht über Markup, und nur ein eingebettetes
 * Bild. Was der Server liefert, kann so nie zu anderem Inhalt im Popup werden.
 * @param {Element} el @param {string} dataUrl
 */
export function setIcon(el, dataUrl) {
    if (!/^data:image\/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(dataUrl || ''))) return;
    const img = document.createElement('img');
    img.alt = '';
    img.src = dataUrl;
    el.replaceChildren(img);
}
export function hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}
// Anfangsbuchstabe für die Kachel eines Eintrags ohne Favicon.
export function monogram(title) {
    return String(title || '?').charAt(0).toUpperCase().replace(/[&<>]/g, '');
}
/** @return {Promise<chrome.tabs.Tab|null>} */
export function activeTab() {
    return new Promise(r => chrome.tabs.query({ active: true, currentWindow: true }, tabs => r((tabs && tabs[0]) || null)));
}
export function openOptions() { chrome.runtime.openOptionsPage(); }

// Zustand rechts im Kopf: verbunden/entsperrt (grün), gesperrt (grau), nicht verbunden (rot).
export function setStatus(kind, text) {
    $('hdStatus').className = 'hd-status' + (kind === 'ok' ? '' : ' ' + kind);
    $('hdStatusText').textContent = text;
}

// ── Ansichten ──────────────────────────────────────────────────────────────
// Genau eine Ansicht ist sichtbar. Suche und Fußzeile gehören nur zur Liste:
// auf dem Sperrschirm, im Formular und im Eintrag stünden sie nur im Weg.
const VIEWS = { list: 'listWrap', edit: 'newEntryPanel', detail: 'detailPanel', lock: 'lockScreen', setup: 'setupPanel' };
export function showView(name) {
    S.view = name;
    Object.entries(VIEWS).forEach(([k, id]) => { $(id).style.display = k === name ? 'block' : 'none'; });
    $('searchWrap').style.display = name === 'list' ? '' : 'none';
    $('footer').style.display = name === 'list' ? '' : 'none';
    hideToast();
}

// ── Meldung ────────────────────────────────────────────────────────────────
// Kurze Meldung am unteren Rand; action = { label, fn } ergänzt einen Knopf (z. B. „Rückgängig").
let toastTimer = null;
let toastActionFn = null;
/** @param {string} msg @param {number} [ms] @param {{label: string, fn: () => void}} [action] */
export function showToast(msg, ms, action) {
    const box = $('toast');
    $('toastText').textContent = msg;
    toastActionFn = action ? action.fn : null;
    $('toastAction').style.display = action ? '' : 'none';
    $('toastAction').textContent = action ? action.label : '';
    box.classList.toggle('has-action', !!action);
    box.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 1800);
}
export function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastActionFn = null;
    $('toast').classList.remove('show', 'has-action');
}
/** Klick auf den Knopf in der Meldung. */
export function runToastAction() {
    const fn = toastActionFn;
    hideToast();
    if (fn) fn();
}

// Alles, was aus einem Eintrag kommt, gilt als Geheimnis – Notizen enthalten in
// der Praxis ebenso oft Wiederherstellungscodes wie das Passwortfeld selbst.
export function copySecret(text, msg) {
    navigator.clipboard.writeText(text).then(() => {
        showToast(msg);
        chrome.runtime.sendMessage({ type: 'SCHEDULE_CLIP_CLEAR', text });
    }).catch(() => showToast(t('Fehler')));
}

// Zweistufige Bestätigung direkt am Knopf: Der erste Klick ändert die Beschriftung,
// erst ein zweiter innerhalb weniger Sekunden gilt als Ja. Liefert true beim Ja.
export function confirmStep(btn, question) {
    if (btn.dataset.confirm === '1') { resetConfirm(btn); return true; }
    btn.dataset.confirm = '1';
    btn.dataset.label = btn.textContent;
    btn.textContent = question;
    btn.classList.add('confirm');
    btn._confirmTimer = setTimeout(() => resetConfirm(btn), 4000);
    return false;
}
export function resetConfirm(btn) {
    if (btn.dataset.confirm !== '1') return;
    clearTimeout(btn._confirmTimer);
    btn.dataset.confirm = '';
    btn.classList.remove('confirm');
    btn.textContent = btn.dataset.label;
}
