import { app } from '@azure/functions';
import { getRewind } from '../handlers/rewind.js';
import { authLogin, authCallback } from '../handlers/auth.js';
import { getClientConfig } from '../handlers/config.js';

app.http('rewind', { methods: ['GET'], authLevel: 'anonymous', route: 'rewind/{login}/{year}', handler: (req, ctx) => getRewind(req, ctx) });
app.http('authLogin', { methods: ['GET'], authLevel: 'anonymous', route: 'auth/login', handler: (req, ctx) => authLogin(req, ctx) });
app.http('authCallback', { methods: ['GET'], authLevel: 'anonymous', route: 'auth/callback', handler: (req, ctx) => authCallback(req, ctx) });
app.http('config', { methods: ['GET'], authLevel: 'anonymous', route: 'config', handler: (req, ctx) => getClientConfig(req, ctx) });
