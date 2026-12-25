/*
 * Speicher der Erweiterung.
 *
 * `local` liegt auf der Platte und übersteht den Neustart des Browsers. `session`
 * liegt nur im Arbeitsspeicher, ist für Webseiten nicht lesbar und endet mit dem
 * Browser – dort stehen Zugangstoken, Entsperrung und alles Kurzlebige.
 */
/** @param {'local'|'session'} area */
function area(area) {
    return {
        /** @param {string|string[]} keys @return {Promise<Object<string, any>>} */
        get: keys => chrome.storage[area].get(keys),
        /** @param {Object<string, any>} obj */
        set: obj => chrome.storage[area].set(obj),
        /** @param {string|string[]} keys */
        remove: keys => chrome.storage[area].remove(keys),
    };
}
export const local = area('local');
export const session = area('session');

/* Kleine Verteilerliste, damit die Module einander nicht kennen müssen. */
/** @type {Object<string, Function[]>} */
const subs = {};
/** @param {string} ev @param {Function} fn */
export function on(ev, fn) { (subs[ev] = subs[ev] || []).push(fn); }
/** @param {string} ev @param {...any} args */
export function emit(ev, ...args) {
    (subs[ev] || []).forEach(fn => { try { fn(...args); } catch (e) { /* ein Abnehmer darf die anderen nicht stören */ } });
}
