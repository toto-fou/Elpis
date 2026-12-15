// SPDX-License-Identifier: MIT
// tests/frontend/lib/client-http.js — HttpClient sur un faux fetch, pour les tests JS unitaires (miroir de clientSurFetch, apps/frontend/test/aides.ts).
'use strict';

require('./i18n-stub.js');
const { HttpClient } = require('../../../apps/frontend/src/platform/http/client.ts');
const { SessionManager } = require('../../../apps/frontend/src/features/auth/session.ts');

/** Réponse JSON de statut donné. */
function json(corps, statut) {
    return new Response(JSON.stringify(corps), { status: statut || 200, headers: { 'content-type': 'application/json' } });
}

/** HttpClient (session ouverte) sur ``f(url, init)`` qui rend une Response, ou ``null`` pour une coupure réseau. */
function clientSurFetch(f) {
    const session = new SessionManager();
    session.open({ id: 1, username: 'alice', is_admin: false, role: 'user', avatar: null });
    return new HttpClient(session, async (url, init) => {
        const r = await f(url, init);
        if (r === null) throw new TypeError('Failed to fetch');
        return r;
    });
}

module.exports = { clientSurFetch, json };
