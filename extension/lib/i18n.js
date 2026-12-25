/*
 * Sprache der Oberfläche.
 *
 * Die Texte stehen auf Deutsch im Code; `t(text)` liefert sie in der gewählten
 * Sprache. Für Englisch gibt es ein Wörterbuch (lang/en.js), dessen Schlüssel der
 * deutsche Text ist. Fehlt ein Eintrag, bleibt der deutsche Text stehen.
 *
 * Einstellung `lang`: 'auto' (Sprache des Browsers), 'de' oder 'en'.
 */
import EN from '../lang/en.js';

const DICTS = { en: EN };
let lang = 'de';
/** Texte, zu denen in der gewählten Sprache nichts hinterlegt ist (für die Tests). */
export const missing = new Set();

function resolve(setting) {
    if (setting === 'de' || setting === 'en') return setting;
    let ui = '';
    try { ui = chrome.i18n.getUILanguage(); } catch { ui = (typeof navigator !== 'undefined' && navigator.language) || ''; }
    return /^de\b/i.test(ui) ? 'de' : 'en';
}

/**
 * Liest die Einstellung. Vor dem ersten `t()` einmal abwarten.
 * @return {Promise<string>} gewählte Sprache
 */
export async function initI18n() {
    let cfg = {};
    try { cfg = await chrome.storage.local.get(['lang']); } catch { /* ohne Speicher: Vorgabe */ }
    lang = resolve(cfg.lang);
    return lang;
}
export function setLang(setting) { lang = resolve(setting); return lang; }
export function currentLang() { return lang; }
/** Gebietsschema für Datumsangaben. */
export function locale() { return lang === 'en' ? 'en-GB' : 'de-DE'; }

/**
 * @param {string} s  deutscher Text, Platzhalter als {name}
 * @param {Object<string, string|number>} [vars]
 * @return {string}
 */
export function t(s, vars) {
    let out = s;
    const dict = DICTS[lang];
    if (dict) {
        if (Object.prototype.hasOwnProperty.call(dict, s)) out = dict[s];
        else missing.add(s);
    }
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return out;
}

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const norm = s => String(s).replace(/\s+/g, ' ').trim();

/**
 * Übersetzt das feste Gerüst einer Seite.
 *
 * `data-i18n="deutscher Text"` ersetzt den Inhalt des Elements; der Text darf
 * einfache Auszeichnung enthalten (<b>, <code>, <kbd>, <a>). Ohne Wert gilt der
 * Inhalt des Elements als Schlüssel. `data-i18n-placeholder`, `data-i18n-title`,
 * `data-i18n-aria-label` und `data-i18n-alt` setzen das jeweilige Attribut. Andere
 * Elemente bleiben unberührt. Der deutsche Text bleibt als Schlüssel am Element,
 * damit ein Sprachwechsel erneut übersetzen kann.
 * @param {ParentNode} [root]
 */
export function translateDom(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach(el => {
        const node = /** @type {HTMLElement} */ (el);
        if (!node.dataset.i18n) node.dataset.i18n = norm(node.innerHTML);
        // Die Texte kommen aus dem eigenen Wörterbuch, nie von außen.
        const html = t(node.dataset.i18n);
        if (node.innerHTML !== html) node.innerHTML = html;
    });
    scope.querySelectorAll(ATTRS.map(a => '[data-i18n-' + a + ']').join(',')).forEach(el => {
        const node = /** @type {HTMLElement} */ (el);
        ATTRS.forEach(a => {
            const key = node.getAttribute('data-i18n-' + a);
            if (key) node.setAttribute(a, t(key));
        });
    });
    if (document.documentElement) document.documentElement.lang = lang;
}

/** Ruft `fn` auf, wenn die Einstellung geändert wurde. */
export function onLangChange(fn) {
    try {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes.lang) { setLang(changes.lang.newValue); fn(lang); }
        });
    } catch { /* ohne Speicher: kein Wechsel */ }
}
