/*
 * OpenNIT Vault – Popup: gemeinsamer Zustand.
 *
 * Alles, was mehrere Teile des Popups lesen und ändern, steht in `S`. Die Module
 * unter popup/ halten darüber hinaus nur, was ihnen allein gehört.
 */
export const S = {
    /** dieses Popup wechselt gerade selbst die Instanz */
    switching: false,
    /** dieses Popup sperrt gerade selbst */
    locking: false,
    /** @type {any[]|null} alle Einträge; null, solange nichts geladen ist */
    allEntries: null,
    /** @type {any[]} Einträge, die zur geöffneten Seite passen */
    pageMatches: [],
    /** @type {Object<string, any>} id -> Eintrag */
    entryIndex: {},
    /** @type {{id: string, password: string|null, revealPass: boolean, totpInterval: any}|null} geöffneter Eintrag */
    detail: null,
    selIndex: -1,          // Tastatur-Auswahl in der Liste
    /** @type {string|null} gesetzt, solange das Formular einen bestehenden Eintrag bearbeitet */
    editingId: null,
    serverApi: 0,          // Stand der Server-Schnittstelle (aus /status); neue Funktionen ab 2
    /** @type {Object<string, {weak: boolean, reused: number}>|null} id -> Passwort-Gesundheit */
    healthMap: null,
    /** @type {any} Ziele (Ordner/Teams) für das Anlegen */
    targets: null,
    /** @type {string|null} Ordner des bearbeiteten Eintrags beim Öffnen (Änderung erkennen) */
    editFolder: null,
    deviceKeys: 0,         // registrierte Geräteschlüssel (Entsperren ohne PIN)
    view: 'list',          // sichtbare Ansicht, siehe showView
    formDirty: false,      // im Formular wurde etwas eingegeben (Esc verwirft dann nicht)
    editExpires: '',       // Ablaufdatum beim Öffnen des Formulars (Änderung erkennen)
    fieldsTouched: false,  // Zusatzfelder wurden geladen oder bearbeitet
    fieldsBase: '[]',      // Zusatzfelder beim Laden – gesendet wird nur eine Änderung
    resumeForm: false,     // nach dem Entsperren zurück ins Formular statt in die Liste
    matchStale: false,     // der Abgleich eines Eintrags wurde geändert
    listStale: false,      // im Eintrag hat sich etwas geändert, das die Liste zeigt
    pinActive: false,      // im Tresor ist ein PIN aktiv
    fillForce: false,      // „Ausfüllen" im Eintrag hat gewarnt; der nächste Klick gilt
};

export const API_FEATURES = 2;
export const API_EXTRAS   = 4;    // Löschen rückgängig, Ablaufdatum und Zusatzfelder bearbeiten
export const TOTP_PERIOD  = 30;   // Sekunden pro Code (RFC 6238, Serverseite nutzt denselben Wert)
// Als eigenes Fenster geöffnet (Rückfall, wenn der Browser das Popup nicht öffnen lässt).
export const standalone = new URLSearchParams(location.search).get('window') === '1';

/** Hält die Uhr des 2FA-Codes im geöffneten Eintrag an. */
export function closeDetailTimers() {
    if (S.detail && S.detail.totpInterval) {
        clearInterval(S.detail.totpInterval);
        S.detail.totpInterval = null;
    }
}

/** @param {any[]} list */
export function indexEntries(list) {
    (list || []).forEach(e => { S.entryIndex[String(e.id)] = e; });
}
