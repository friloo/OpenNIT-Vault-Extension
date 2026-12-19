'use strict';

/*
 * OpenNIT Vault – Farben für die Elemente auf der Webseite
 *
 * Dieselben Werte wie theme.css, das nur die Erweiterungsseiten laden können.
 * Vorschlagsliste, Speichern-Hinweis und Passkey-Dialoge beziehen sie von hier:
 * als Objekt für Inline-Stile (current) oder als CSS-Variablen für ein
 * Shadow-DOM-Stylesheet (cssVars), das dem Farbschema des Systems folgt.
 */
var VaultTheme = (function () {
    const light = {
        bg: '#ffffff', surface: '#f3f4f6', hover: '#f9fafb', line: '#e5e7eb', lineStrong: '#d1d5db',
        ink: '#111827', muted: '#4b5563', faint: '#6b7280',
        brand: '#1f5f86', brandStrong: '#1a3a5c', brandBtn: '#1f5f86', brandBtnHover: '#1a4d6e',
        brandPale: '#e8f4fd', brandLine: '#afd6ef',
        ok: '#15803d', okBg: '#dcfce7', okInk: '#166534', warnBg: '#fdf1d6', warnInk: '#7b4f0c', danger: '#b91c1c',
        tagBg: '#f3f4f6', tagInk: '#374151', logoBg: 'transparent', logoPad: '0',
        shadow: '0 1px 2px rgba(17,24,39,.10), 0 8px 24px rgba(17,24,39,.14)', veil: 'rgba(17,24,39,.45)',
    };
    const dark = {
        bg: '#17191e', surface: '#23262d', hover: '#1e2127', line: '#30343c', lineStrong: '#434852',
        ink: '#e8eaed', muted: '#aab0ba', faint: '#8b929d',
        brand: '#8cc4e6', brandStrong: '#b5dbf2', brandBtn: '#2a78a8', brandBtnHover: '#3187bb',
        brandPale: '#17303f', brandLine: '#2c5873',
        ok: '#4ade80', okBg: '#143422', okInk: '#86efac', warnBg: '#3a2c0e', warnInk: '#fcd34d', danger: '#f87171',
        tagBg: '#2b2f37', tagInk: '#d1d5db', logoBg: '#ffffff', logoPad: '2px 5px',
        shadow: '0 1px 2px rgba(0,0,0,.5), 0 10px 28px rgba(0,0,0,.55)', veil: 'rgba(0,0,0,.6)',
    };
    const FONT = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,"Helvetica Neue",Arial,sans-serif';

    function isDark() {
        return !!(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
    }
    function current() { return isDark() ? dark : light; }

    // brandPale → --brand-pale
    const cssName = k => '--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    const block = t => Object.keys(t).map(k => cssName(k) + ':' + t[k]).join(';');
    /** CSS, das die Farben als Variablen auf `selector` setzt und dem Farbschema folgt. */
    function cssVars(selector) {
        return selector + '{' + block(light) + '}@media (prefers-color-scheme: dark){' + selector + '{' + block(dark) + '}}';
    }

    /** OpenNIT-Schriftzug (auf weißer Kachel im dunklen Modus) mit „Vault" dahinter. */
    function wordmarkHtml(t, height) {
        const b = typeof VaultBrand !== 'undefined' ? VaultBrand : null;
        const logo = b
            ? '<span style="display:inline-flex;background:' + t.logoBg + ';padding:' + t.logoPad + ';border-radius:4px;">'
              + '<img src="' + b.wordmark + '" alt="OpenNIT" style="display:block;height:' + height + 'px;width:' + Math.round(height * b.wordW / b.wordH) + 'px;"></span>'
            : '<span style="font-weight:600;color:' + t.ink + ';">OpenNIT</span>';
        return logo + '<span style="font-size:12px;font-weight:600;color:' + t.brand + ';">Vault</span>';
    }

    return { light, dark, FONT, isDark, current, cssVars, wordmarkHtml };
})();
if (typeof self !== 'undefined') self.VaultTheme = VaultTheme;
