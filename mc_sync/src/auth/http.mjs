import { AuthError } from './service.mjs';
import { isIP } from 'node:net';
function reply(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body));
}
async function body(request, limit = 4096) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw Object.assign(new Error(), { status: 415 });
  if (Number(request.headers['content-length']) > limit) { request.resume(); throw Object.assign(new Error(), { status: 413 }); }
  const chunks = []; let size = 0;
  request.setTimeout(5000, () => request.destroy());
  try {
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error(), { status: 413 });
      chunks.push(chunk);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch (error) { throw Object.assign(new Error(), { status: error.status || 400 }); }
  finally { request.setTimeout(0); }
}
function bearer(request) {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !/^Bearer [^ ]+$/.test(header)) throw new AuthError();
  return header.slice(7);
}
function rateLimitAddress(request, proxyHops) {
  const peer = request.socket.remoteAddress;
  const chain = request.headers['x-forwarded-for'];
  if (!proxyHops || typeof chain !== 'string') return peer;
  const addresses = chain.split(',');
  const client = addresses.at(-proxyHops)?.trim();
  return client && isIP(client) ? client : peer;
}
export function authHttp(auth, origins, attachments, readState, proxyHops = 0) {
  let activeUploads = 0;
  const attempts = new Map(); let active = 0;
  return async (request, response) => {
    if (!request.url?.startsWith('/api/')) return false;
    const origin = request.headers.origin;
    if (origin && !origins.includes(origin)) { reply(response, 403, { error: 'Forbidden' }); return true; }
    if (origin) { response.setHeader('Access-Control-Allow-Origin', origin); response.setHeader('Vary', 'Origin'); }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Cache-Control': 'no-store' }); response.end(); return true;
    }
    const route = `${request.method} ${request.url}`;
    const url = new URL(request.url, 'http://localhost');
    const workspaceRoute = /^\/api\/workspaces\/([^/]+)\/(documents|attachments)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/(state))?$/.exec(url.pathname);
    if (!workspaceRoute && !['POST /api/auth/login','POST /api/auth/refresh','POST /api/auth/logout','GET /api/me','GET /api/setup','POST /api/setup','POST /api/invites','POST /api/invites/list','POST /api/invites/revoke','POST /api/invites/preview','POST /api/invites/register','POST /api/invites/join'].includes(route)) { reply(response,404,{ error:'Not found' }); return true; }
    try {
      if (workspaceRoute) {
        const identity = await auth.authenticate(bearer(request));
        let workspace, id;
        const [, encodedWorkspace, collection, kind, encodedId, state] = workspaceRoute;
        try { workspace = decodeURIComponent(encodedWorkspace); id = encodedId && decodeURIComponent(encodedId); }
        catch { throw new AuthError(400); }
        if (collection === 'documents') {
          if (!kind && request.method === 'GET') reply(response, 200, await auth.documents(identity, workspace));
          else if (!kind && request.method === 'POST') reply(response, 200, await auth.putDocument(identity, workspace, await body(request, 65536)));
          else if (['page','database'].includes(kind) && id && state && request.method === 'GET') {
            const room = (kind === 'database' ? 'mc/db/v1/' : 'mc/v1/') + encodeURIComponent(workspace) + '/' + encodeURIComponent(id);
            await auth.authorize(identity, room);
            const update = await readState(room, kind);
            response.writeHead(update ? 200 : 204, {'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
            response.end(update);
          } else if (['page','database'].includes(kind) && id && !state && request.method === 'DELETE') reply(response, 200, await auth.deleteDocument(identity, workspace, kind, id));
          else throw new AuthError(404);
        } else if (!attachments) { await auth.member(identity, workspace); throw new AuthError(503); }
        else if (request.method === 'POST' && !kind) {
          if (activeUploads >= 4) throw new AuthError(429);
          activeUploads++;
          try { reply(response, 200, await attachments.upload(auth, identity, workspace, request, url.searchParams.get('name'))); }
          finally { activeUploads--; }
        } else if (request.method === 'GET' && kind && !id) await attachments.download(auth, identity, workspace, kind, response);
        else throw new AuthError(404);
        return true;
      }
      if (active >= 4) throw new AuthError(429);
      const now = Date.now(), ip = rateLimitAddress(request, proxyHops);
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      const entry = attempts.get(ip) || { count: 0, until: now + 60000 };
      if ((!attempts.has(ip) && attempts.size >= 1000) || ++entry.count > 30) throw new AuthError(429);
      attempts.set(ip, entry); active++;
      try {
        let result;
        if (route === 'GET /api/setup') result = await auth.setupStatus();
        else if (route === 'POST /api/setup') result = await auth.setup(await body(request));
        else if (route === 'POST /api/auth/login') { const data = await body(request); result = await auth.login(data.email, data.password); }
        else if (route === 'POST /api/auth/refresh') { const data = await body(request); result = await auth.refresh(data.refreshToken); }
        else if (route === 'POST /api/invites/preview') result = await auth.previewInvite(await body(request));
        else if (route === 'POST /api/invites/register') result = await auth.registerInvite(await body(request));
        else {
          const identity = await auth.authenticate(bearer(request));
          const inviteActions = { 'POST /api/invites': auth.createInvite, 'POST /api/invites/list': auth.listInvites, 'POST /api/invites/revoke': auth.revokeInvite, 'POST /api/invites/join': auth.joinInvite };
          result = inviteActions[route] ? await inviteActions[route](identity, await body(request)) : route === 'GET /api/me' ? await auth.me(identity) : (await auth.logout(identity), { ok: true });
        }
        reply(response, 200, result);
      } finally { active--; }
    } catch (error) {
      if (response.headersSent) { response.destroy(); return true; }
      const status = [400,401,403,404,409,410,413,415,429].includes(error.status) ? error.status : 503;
      reply(response, status, { error: status === 503 ? 'Service unavailable' : status === 401 ? 'Unauthorized' : status === 410 ? 'Resource unavailable' : status === 409 ? 'Setup already completed or account conflicts' : status === 404 ? 'Not found' : status === 403 ? 'Forbidden' : status === 429 ? 'Too many requests' : 'Invalid request' });
    }
    return true;
  };
}
