'use strict';

/*
 * OpenNIT Vault – Passkey-Brücke (isolierte Welt, ab document_start)
 *
 * Nimmt die WebAuthn-Anfragen des Seitenskripts entgegen, prüft die Relying
 * Party gegen die tatsächliche Adresse der Seite, holt sich vom Hintergrund-
 * Worker die Passkeys des Tresors und zeigt die Auswahl bzw. den Speichern-
 * Dialog an. Der Server signiert; hier fließen nur Kennungen und Signaturen.
 */
(function () {
    if (window.__onvPasskeyBridge || window.top !== window) return;
    window.__onvPasskeyBridge = true;

    const REQ = '__onv_passkey_req__';
    const RES = '__onv_passkey_res__';
    const HOST_ID = '__onv_passkey_ui__';
    let appLabel = '';   // Name der Instanz, rechts im Kopf der Dialoge
    let apiVersion = null;
    const active = new Map(); // id -> { close() }

    function send(msg) {
        return new Promise(resolve => {
            try { chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError ? null : r)); }
            catch { resolve(null); }
        });
    }
    function reply(id, result) { window.postMessage({ [RES]: true, id, result }, '*'); }
    function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

    function rpIdAllowed(rpId) {
        const host = location.hostname.toLowerCase();
        rpId = String(rpId || '').toLowerCase();
        return !!rpId && /^[a-z0-9.-]+$/.test(rpId) && (host === rpId || (rpId.includes('.') && host.endsWith('.' + rpId)));
    }

    async function serverReady() {
        if (apiVersion === null) {
            // Aus dem Zwischenspeicher des Workers – ohne Statusabfrage je Seite.
            const [v, l] = await Promise.all([send({ type: 'GET_API_VERSION' }), send({ type: 'GET_LABEL' })]);
            apiVersion = Number(v && v.apiVersion || 0);
            if (l && l.app_name) appLabel = l.app_name;
        }
        return apiVersion >= 2;
    }
    async function lockState() {
        const l = await send({ type: 'GET_LOCK' });
        return { required: !!(l && l.required), unlocked: !!(l && l.unlocked) };
    }

    // ── Oberfläche (Shadow DOM, seitenneutral) ─────────────────────────────
    // Farben aus theme.js als CSS-Variablen; sie folgen dem Farbschema des Systems.
    const CSS = ':host { all: initial; }' + VaultTheme.cssVars('.ov') + `
        .ov { position: fixed; inset: 0; background: var(--veil); z-index: 2147483647; display: flex; align-items: center; justify-content: center;
              font-family: ` + VaultTheme.FONT + `; font-size: 13px; line-height: 1.35; color: var(--ink); }
        .card { width: 360px; max-width: calc(100vw - 32px); background: var(--bg); border-radius: 10px; box-shadow: var(--shadow); overflow: hidden; }
        .hd { padding: 10px 14px; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
        .hd .logo { display: inline-flex; background: var(--logo-bg); padding: var(--logo-pad); border-radius: 4px; }
        .hd .logo img { display: block; }
        .hd .v { font-size: 12.5px; font-weight: 600; color: var(--brand); }
        .hd .k { margin-left: auto; font-size: 12px; color: var(--muted); }
        .bd { padding: 14px; }
        .t { font-weight: 600; font-size: 15px; margin-bottom: 4px; }
        .s { color: var(--muted); font-size: 12.5px; margin-bottom: 12px; }
        .list { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
        .it { display: flex; align-items: center; gap: 11px; padding: 10px 12px; cursor: pointer; }
        .it + .it { border-top: 1px solid var(--line); }
        .it:hover { background: var(--hover); }
        .it:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--brand); }
        .mono { width: 32px; height: 32px; border-radius: 8px; background: var(--surface); color: var(--tag-ink); display: inline-flex; align-items: center; justify-content: center; font-weight: 600; flex-shrink: 0; }
        .ti { flex: 1; min-width: 0; } .ti b { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ti span { display: block; color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .team { font-size: 11px; font-weight: 500; background: var(--tag-bg); color: var(--tag-ink); border-radius: 10px; padding: 2px 8px; flex-shrink: 0; }
        select, input { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--line-strong); border-radius: 8px; font: inherit; background: var(--bg); color: var(--ink); margin-bottom: 8px; }
        label { display: block; font-size: 12px; color: var(--muted); margin: 4px 0 3px; }
        .row { display: flex; gap: 8px; margin-top: 12px; justify-content: flex-end; }
        button { padding: 8px 12px; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--bg); font: inherit; font-size: 12.5px; color: var(--tag-ink); cursor: pointer; white-space: nowrap; }
        button:hover { background: var(--hover); }
        button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
        button.p { background: var(--brand-btn); border-color: var(--brand-btn); color: #fff; font-weight: 600; } button.p:hover { background: var(--brand-btn-hover); }
    `;

    function openDialog(build) {
        closeAll();
        const host = document.createElement('div');
        host.id = HOST_ID;
        const root = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = CSS;
        root.appendChild(style);
        const ov = document.createElement('div');
        ov.className = 'ov';
        const card = document.createElement('div');
        card.className = 'card';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-label', 'OpenNIT Vault: Passkey');
        card.innerHTML = '<div class="hd"><span class="logo"><img src="' + VaultBrand.wordmark + '" alt="OpenNIT" width="' + VaultBrand.wordW + '" height="' + VaultBrand.wordH + '"></span>'
            + '<span class="v">Vault</span><span class="k">' + esc(appLabel) + '</span></div><div class="bd"></div>';
        ov.appendChild(card);
        root.appendChild(ov);
        (document.body || document.documentElement).appendChild(host);
        const body = card.querySelector('.bd');
        const dlg = { host, body, close() { host.remove(); } };
        build(dlg);
        const first = body.querySelector('.it, select, button');
        if (first) setTimeout(() => first.focus(), 30);
        return dlg;
    }
    function closeAll() {
        const old = document.getElementById(HOST_ID);
        if (old) old.remove();
    }
    function monogram(title) {
        return '<span class="mono">' + esc(String(title || '?').charAt(0).toUpperCase()) + '</span>';
    }
    function buttons(dlg, defs) {
        const row = document.createElement('div');
        row.className = 'row';
        defs.forEach(d => {
            const b = document.createElement('button');
            b.textContent = d.label;
            if (d.primary) b.className = 'p';
            b.addEventListener('click', ev => { if (ev.isTrusted) d.onClick(ev); });
            row.appendChild(b);
        });
        dlg.body.appendChild(row);
    }

    // ── Sperre ─────────────────────────────────────────────────────────────
    function lockedDialog(id, what) {
        return new Promise(resolve => {
            const dlg = openDialog(d => {
                d.body.innerHTML = '<div class="t">Tresor gesperrt</div>'
                    + '<div class="s">' + esc(appLabel) + ' ist gesperrt. Entsperre den Tresor über das Symbol der Erweiterung und ' + what + ' danach erneut – oder nutze den Passkey des Browsers.</div>';
                buttons(d, [
                    { label: 'Abbrechen', onClick: () => { d.close(); resolve({ ok: false, name: 'NotAllowedError', error: 'Abgebrochen' }); } },
                    { label: 'Browser verwenden', primary: true, onClick: () => { d.close(); resolve({ fallback: true }); } },
                ]);
            });
            active.set(id, dlg);
        });
    }

    // ── Anmeldung (get) ────────────────────────────────────────────────────
    async function handleGet(id, p) {
        if (!rpIdAllowed(p.rpId) || !(await serverReady())) return { fallback: true };
        const lock = await lockState();
        const conditional = p.mediation === 'conditional';
        if (lock.required && !lock.unlocked) {
            return conditional ? { fallback: true } : lockedDialog(id, 'melde dich');
        }
        const r = await send({ type: 'PASSKEYS_FOR_RP', rpId: p.rpId });
        if (!r || !r.ok) return { fallback: true };
        let list = r.passkeys || [];
        if (p.allowCredentials && p.allowCredentials.length) {
            list = list.filter(k => p.allowCredentials.includes(k.credential_id));
        }
        if (!list.length) return { fallback: true };

        // Die Client-Daten (mit der Herkunft der Seite) baut der Worker, nicht die Seite.
        const choose = k => send({ type: 'PASSKEY_ASSERT', id: k.id, rpId: p.rpId, challenge: p.challenge })
            .then(a => (a && a.ok && a.client_data_json)
                ? { ok: true, credentialId: a.credential_id, authenticatorData: a.auth_data, signature: a.signature, userHandle: a.user_handle, clientDataJSON: a.client_data_json }
                : { ok: false, name: 'NotAllowedError', error: (a && a.error) || 'Signatur fehlgeschlagen' });

        if (conditional) {
            // Autofill-Variante: die Vorschläge erscheinen in der Vault-Liste am
            // Benutzerfeld (content.js); hier nur den Auftrag bereithalten.
            return new Promise(resolve => {
                const state = { rpId: p.rpId, passkeys: list, choose: k => { window.__onvConditionalPasskey = null; choose(k).then(resolve); } };
                window.__onvConditionalPasskey = state;
                active.set(id, { close() { if (window.__onvConditionalPasskey === state) window.__onvConditionalPasskey = null; } });
            });
        }

        return new Promise(resolve => {
            const dlg = openDialog(d => {
                d.body.innerHTML = '<div class="t">Mit Passkey anmelden</div><div class="s">' + esc(location.hostname) + ' fragt nach einem Passkey. Aus dem Tresor:</div>';
                const listEl = document.createElement('div');
                listEl.className = 'list';
                d.body.appendChild(listEl);
                list.forEach(k => {
                    const it = document.createElement('div');
                    it.className = 'it';
                    it.tabIndex = 0;
                    it.innerHTML = monogram(k.title) + '<span class="ti"><b>' + esc(k.title) + '</b><span>' + esc(k.user_display || k.user_name || '') + '</span></span>'
                        + (k.team_name ? '<span class="team">' + esc(k.team_name) + '</span>' : '');
                    const pick = () => { d.close(); choose(k).then(resolve); };
                    // Nur echte Klicks und Tastendrücke wählen einen Passkey.
                    it.addEventListener('click', e => { if (e.isTrusted) pick(); });
                    it.addEventListener('keydown', e => { if (e.isTrusted && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); } });
                    listEl.appendChild(it);
                });
                buttons(d, [
                    { label: 'Abbrechen', onClick: () => { d.close(); resolve({ ok: false, name: 'NotAllowedError', error: 'Abgebrochen' }); } },
                    { label: 'Browser verwenden', onClick: () => { d.close(); resolve({ fallback: true }); } },
                ]);
            });
            active.set(id, dlg);
        });
    }

    // ── Registrierung (create) ─────────────────────────────────────────────
    async function handleCreate(id, p) {
        if (!rpIdAllowed(p.rpId) || !(await serverReady())) return { fallback: true };
        const lock = await lockState();
        if (lock.required && !lock.unlocked) return lockedDialog(id, 'starte die Registrierung');

        const [own, matching, targets] = await Promise.all([
            send({ type: 'PASSKEYS_FOR_RP', rpId: p.rpId }),
            send({ type: 'GET_MATCHING_ENTRIES', url: 'https://' + p.rpId + '/' }),
            send({ type: 'GET_TARGETS' }),
        ]);
        if (own && own.ok && (p.excludeCredentials || []).some(c => (own.passkeys || []).some(k => k.credential_id === c))) {
            return { ok: false, name: 'InvalidStateError', error: 'Für diese Seite ist bereits ein Passkey aus dem Tresor registriert.' };
        }
        const entries = ((matching && matching.entries) || []).filter(e => e.can_write !== false);
        const suggested = p.userDisplay || p.userName || '';

        return new Promise(resolve => {
            const dlg = openDialog(d => {
                let html = '<div class="t">Passkey im Tresor speichern?</div>'
                    + '<div class="s">' + esc(p.rpName || p.rpId) + ' möchte einen Passkey' + (suggested ? ' für <b>' + esc(suggested) + '</b>' : '') + ' anlegen.</div>'
                    + '<label>Ablegen bei</label><select class="entry">';
                entries.forEach(e => {
                    html += '<option value="' + esc(e.id) + '">' + esc(e.title) + (e.username ? ' (' + esc(e.username) + ')' : '') + (e.team_name ? ' – ' + esc(e.team_name) : '') + '</option>';
                });
                html += '<option value="">Neuer Eintrag</option></select>';
                html += '<div class="new" style="display:' + (entries.length ? 'none' : 'block') + ';">'
                    + '<label>Titel</label><input class="title" value="' + esc(p.rpName || p.rpId) + '">'
                    + '<label>Ziel</label><select class="target"><option value="p:0">Persönlich</option>';
                if (targets && targets.ok) {
                    (targets.personal && targets.personal.folders || []).forEach(f => { html += '<option value="p:' + esc(f.id) + '">Persönlich / ' + esc(f.name) + '</option>'; });
                    (targets.teams || []).forEach(t => {
                        if (!t.can_write) return;
                        html += '<option value="t:' + esc(t.id) + ':0">Team ' + esc(t.name) + '</option>';
                        (t.folders || []).forEach(f => { html += '<option value="t:' + esc(t.id) + ':' + esc(f.id) + '">Team ' + esc(t.name) + ' / ' + esc(f.name) + '</option>'; });
                    });
                }
                html += '</select></div>';
                d.body.innerHTML = html;
                const sel = d.body.querySelector('.entry');
                const nw  = d.body.querySelector('.new');
                sel.addEventListener('change', () => { nw.style.display = sel.value ? 'none' : 'block'; });

                buttons(d, [
                    { label: 'Abbrechen', onClick: () => { d.close(); resolve({ ok: false, name: 'NotAllowedError', error: 'Abgebrochen' }); } },
                    { label: 'Im Browser', onClick: () => { d.close(); resolve({ fallback: true }); } },
                    { label: 'Speichern', primary: true, onClick: async () => {
                        const msg = {
                            type: 'PASSKEY_CREATE', rpId: p.rpId, rpName: p.rpName || '', challenge: p.challenge,
                            userHandle: p.userHandle, userName: p.userName || '', userDisplay: p.userDisplay || '',
                        };
                        if (sel.value) {
                            msg.entryId = sel.value;
                        } else {
                            msg.title = d.body.querySelector('.title').value.trim() || p.rpId;
                            const tv = String(d.body.querySelector('.target').value || 'p:0').split(':');
                            if (tv[0] === 't') { msg.teamId = tv[1]; msg.folderId = tv[2]; } else { msg.folderId = tv[1]; }
                        }
                        d.close();
                        const r = await send(msg);
                        resolve((r && r.ok && r.client_data_json)
                            ? { ok: true, credentialId: r.credential_id, attestationObject: r.attestation_object, authData: r.auth_data, clientDataJSON: r.client_data_json }
                            : { ok: false, name: 'NotAllowedError', error: (r && r.error) || 'Passkey konnte nicht angelegt werden' });
                    } },
                ]);
            });
            active.set(id, dlg);
        });
    }

    // ── Nachrichten des Seitenskripts ──────────────────────────────────────
    window.addEventListener('message', async e => {
        if (e.source !== window || !e.data || !e.data[REQ]) return;
        const { id, kind, payload } = e.data;
        if (kind === 'cancel') {
            const a = active.get(id);
            if (a) { a.close(); active.delete(id); }
            return;
        }
        let result;
        try {
            result = kind === 'get' ? await handleGet(id, payload || {})
                   : kind === 'create' ? await handleCreate(id, payload || {})
                   : kind === 'available' ? { available: await serverReady() }
                   : { fallback: true };
        } catch {
            result = { fallback: true };
        }
        active.delete(id);
        reply(id, result);
    });
})();
