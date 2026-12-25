/*
 * Merker, die die Skripte am Fenster ablegen. Nur für die Typprüfung;
 * die Datei liegt außerhalb von extension/ und wird nicht ausgeliefert.
 */
interface Window {
    __vaultInjected?: boolean;
    __onvPasskeyBridge?: boolean;
    __onvPasskeyPatched?: boolean;
    __onvConditionalPasskey?: { rpId: string, challenge: string, allow: string[], resolve: (r: any) => void } | null;
}
