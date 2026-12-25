/*
 * Zuordnung Eintrag ↔ Seite.
 *
 * Geladen im Hintergrunddienst; Popup und die Elemente auf der Webseite fragen
 * dort nach, damit überall dieselbe Regel gilt.
 *
 * Grundregel ('sub'): Ein Eintrag passt zu einer Seite, wenn deren Host dem
 * hinterlegten Host entspricht oder eine Unterdomain davon ist. Die Gegenrichtung
 * gilt bewusst nicht – ein Eintrag für `vpn.firma.de` passt nicht zu `firma.de`.
 * Eine öffentliche Endung (`co.uk`, `github.io`) ist nie ein passender Host für
 * ihre Unterdomains: Darunter liegen fremde Betreiber. Was eine öffentliche
 * Endung ist, sagt die Public Suffix List.
 *
 * Je Eintrag lässt sich die Regel enger oder weiter stellen:
 *   'host'    nur genau der hinterlegte Host
 *   'domain'  alles unter derselben registrierbaren Domain (auch Geschwister)
 *   'never'   nie von selbst vorschlagen
 */
import PSL from './psl-data.js';

let rules = null;
function load() {
    if (rules) return rules;
    const exact = new Set(), wild = new Set(), exc = new Set();
    PSL.split('|').forEach(r => {
        if (r.startsWith('!')) exc.add(r.slice(1));
        else if (r.startsWith('*.')) wild.add(r.slice(2));
        else exact.add(r);
    });
    rules = { exact, wild, exc };
    return rules;
}

/**
 * Host einer Adresse in vergleichbarer Form (klein, ohne `www.`).
 * @param {string} raw  Adresse mit oder ohne Schema
 * @return {string} Host oder '' wenn nicht bestimmbar
 */
export function host(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    // Ein Punkt am Ende („example.com.") meint denselben Host.
    try {
        return new URL(s.includes('://') ? s : 'https://' + s).hostname.replace(/\.$/, '').replace(/^www\./, '').toLowerCase();
    } catch {
        return s.replace(/\.$/, '').replace(/^www\./, '').toLowerCase();
    }
}

/**
 * Hinterlegte Adressen eines Eintrags (mehrzeilig) als Liste.
 * @param {string|string[]} entryUrls
 * @return {string[]}
 */
export function list(entryUrls) {
    if (Array.isArray(entryUrls)) return entryUrls.map(u => String(u || '').trim()).filter(Boolean);
    return String(entryUrls || '').split('\n').map(u => u.trim()).filter(Boolean);
}

/** IP-Adresse (v4 oder v6 in eckigen Klammern)? Dafür gibt es keine Unterdomains. */
export function isIp(h) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[');
}

/**
 * Öffentliche Endung eines Hosts nach der Public Suffix List.
 * @param {string} h  Host in Kleinbuchstaben
 * @return {string}
 */
export function publicSuffix(h) {
    const { exact, wild, exc } = load();
    const labels = String(h || '').split('.').filter(Boolean);
    for (let i = 0; i < labels.length; i++) {
        const cand = labels.slice(i).join('.');
        const parent = labels.slice(i + 1).join('.');
        if (exc.has(cand)) return parent;
        if (exact.has(cand)) return cand;
        if (parent && wild.has(parent)) return cand;
    }
    // Keine Regel: die letzte Stelle gilt als Endung (z. B. interne Namen).
    return labels.length ? labels[labels.length - 1] : '';
}

/**
 * Registrierbare Domain eines Hosts (Endung plus eine Stelle davor), oder '' wenn
 * der Host selbst eine öffentliche Endung ist. Eine IP-Adresse steht für sich.
 * @param {string} h
 * @return {string}
 */
export function registrable(h) {
    h = String(h || '').toLowerCase();
    if (!h) return '';
    if (isIp(h)) return h;
    const suffix = publicSuffix(h);
    if (!suffix || h === suffix) return '';
    const rest = h.slice(0, h.length - suffix.length - 1).split('.');
    return rest[rest.length - 1] + '.' + suffix;
}

/** Darf `eh` für seine Unterdomains stehen? Nein bei IP-Adressen und öffentlichen Endungen. */
function coversSubdomains(eh) {
    return !isIp(eh) && registrable(eh) !== '';
}

function hostMatches(eh, pageHost, mode) {
    if (!eh) return false;
    if (pageHost === eh) return true;
    if (mode === 'host') return false;
    if (mode === 'domain') {
        const a = registrable(pageHost);
        return !!a && !isIp(a) && a === registrable(eh);
    }
    // Unterdomain des Eintrags – aber nur innerhalb derselben registrierbaren Domain.
    // Manche Anbieter vergeben unter ihrer eigenen Domain Adressen an Kunden
    // (kunde.members.anbieter.com); die gehören nicht zum Eintrag „anbieter.com".
    return pageHost.endsWith('.' + eh) && coversSubdomains(eh) && registrable(pageHost) === registrable(eh);
}

/**
 * Passt einer der hinterlegten Hosts zur Seite?
 * @param {string|string[]} entryUrls  Adressen des Eintrags
 * @param {string} pageUrl  Adresse der Seite
 * @param {string} [mode]  'sub' (Vorgabe) | 'host' | 'domain' | 'never'
 * @return {boolean}
 */
export function matches(entryUrls, pageUrl, mode) {
    if (mode === 'never') return false;
    const pageHost = host(pageUrl);
    if (!pageHost) return false;
    return list(entryUrls).some(raw => hostMatches(host(raw).replace(/^\*\./, ''), pageHost, mode || 'sub'));
}

/** Wie `matches`, wertet einen Eintrag ohne hinterlegte Adresse aber als passend. */
export function matchesOrUnset(entryUrls, pageUrl, mode) {
    if (!list(entryUrls).length) return true;
    return matches(entryUrls, pageUrl, mode);
}

function isLocalHost(h) {
    return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]';
}
/**
 * Host im eigenen Netz: private Adresse, Name ohne Punkt oder eine Endung, die es im
 * Internet nicht gibt. Dort ist http üblich (Router, Drucker, NAS).
 */
export function isPrivateHost(h) {
    h = String(h || '').toLowerCase();
    if (!h || isLocalHost(h)) return true;
    if (isIp(h)) return /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || /^\[(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(h);
    if (!h.includes('.')) return true;
    return /(^|\.)(local|lan|internal|intranet|home|corp|localdomain|home\.arpa|fritz\.box|test|example|invalid)$/.test(h);
}

/**
 * Soll ein Eintrag auf einer unverschlüsselten Seite ausgefüllt werden, obwohl er
 * nicht ausdrücklich mit `http://` hinterlegt ist? Dann könnte jemand in der Leitung
 * mitlesen. Keine Warnung gibt es für den eigenen Rechner, für Einträge mit `http://`
 * und – bei Einträgen ohne Schema – für Hosts im eigenen Netz.
 * @param {string|string[]} entryUrls
 * @param {string} pageUrl
 * @param {string} [mode]
 * @return {boolean}
 */
export function schemeDowngrade(entryUrls, pageUrl, mode) {
    let page;
    try { page = new URL(pageUrl); } catch { return false; }
    if (page.protocol !== 'http:' || isLocalHost(page.hostname.toLowerCase())) return false;
    const pageHost = host(pageUrl);
    const m = mode === 'never' ? 'sub' : (mode || 'sub');
    const hit = list(entryUrls).filter(raw => hostMatches(host(raw).replace(/^\*\./, ''), pageHost, m));
    if (!hit.length || hit.some(u => /^http:\/\//i.test(u))) return false;
    if (hit.some(u => /^https:\/\//i.test(u))) return true;
    // Ohne Schema hinterlegt: im Internet gilt https als gemeint.
    return !isPrivateHost(pageHost);
}

/**
 * Darf eine Seite Passkeys der Relying Party `rpId` verwenden? Wie in WebAuthn: der
 * eigene Host oder eine übergeordnete Domain davon, die keine öffentliche Endung ist.
 * @param {string} rpId
 * @param {string} pageHostname  Host der Seite, wie ihn der Browser meldet
 * @return {boolean}
 */
export function rpAllowed(rpId, pageHostname) {
    rpId = String(rpId || '').toLowerCase().replace(/\.$/, '');
    const h = String(pageHostname || '').toLowerCase().replace(/\.$/, '');
    if (!rpId || !h || !/^[a-z0-9.-]+$/.test(rpId)) return false;
    if (h === rpId) return true;
    // Eine IP-Adresse steht nur für sich; sonst muss die Seite in derselben
    // registrierbaren Domain liegen wie die Relying Party.
    if (isIp(h)) return false;
    return h.endsWith('.' + rpId) && coversSubdomains(rpId) && registrable(h) === registrable(rpId);
}

export const MATCH_MODES = ['sub', 'host', 'domain', 'never'];
