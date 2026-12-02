import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const AUTH_URL = 'https://auth.atlassian.com/authorize';
const TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
const RESOURCES_URL = 'https://api.atlassian.com/oauth/token/accessible-resources';
const random = () => randomBytes(32).toString('base64url');

export async function createAuth(env, transport = fetch) {
  const origin = new URL(env.STORY_MAP_PUBLIC_URL);
  const site = new URL(env.JIRA_URL).origin;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password || (origin.protocol !== 'https:' && !(env.NODE_ENV !== 'production' && loopback && origin.protocol === 'http:'))) throw new Error('OAuth requires an HTTPS origin, or HTTP localhost for development.');
  if (!site.startsWith('https://')) throw new Error('JIRA_URL must be an HTTPS Jira site.');
  const clientId = env.ATLASSIAN_CLIENT_ID || '';
  let clientSecret = env.ATLASSIAN_CLIENT_SECRET || '';
  if (env.ATLASSIAN_CLIENT_SECRET_FILE) {
    try { clientSecret = (await readFile(env.ATLASSIAN_CLIENT_SECRET_FILE, 'utf8')).trim(); }
    catch { throw new Error('Cannot read the OAuth client secret file.'); }
  }
  if (!clientId || !clientSecret || clientId.startsWith('REPLACE_')) throw new Error('Configure the Atlassian OAuth client ID and secret before starting.');
  const callback = origin.origin + '/auth/callback';
  const scopes = env.ATLASSIAN_SCOPES || 'read:jira-work read:sprint:jira-software offline_access';
  if (scopes.split(/\s+/).some(scope => scope !== 'offline_access' && !scope.startsWith('read:'))) throw new Error('Only read scopes and offline_access are permitted.');
  const secure = origin.protocol === 'https:';
  const cookieName = secure ? '__Host-netilion-session' : 'netilion-session';
  const sessions = new Map();
  const cookie = (id, seconds) => `${cookieName}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  function sessionFor(request) {
    const value = (request.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const session = value ? sessions.get(value) : null;
    if (!session || session.expires <= Date.now()) { if (value) sessions.delete(value); return null; }
    return { id: value, session };
  }
  function allocate(data, ttl) {
    for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id);
    if (sessions.size >= 1000) throw new Error('Too many active sessions. Please try again later.');
    const id = random();
    sessions.set(id, { ...data, expires: Date.now() + ttl * 1000 });
    return id;
  }
  async function tokenRequest(payload) {
    let response;
    try {
      response = await transport(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ ...payload, client_id: clientId, client_secret: clientSecret }), signal: AbortSignal.timeout(25000), redirect: 'error' });
    } catch { throw new Error('Atlassian login could not be reached.'); }
    if (!response.ok) throw new Error('Atlassian authorization expired or was denied. Please sign in again.');
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(Number(data.expires_in)) || Number(data.expires_in) <= 0 || (data.token_type && data.token_type.toLowerCase() !== 'bearer')) throw new Error('Invalid Atlassian token response.');
    return data;
  }
  async function refresh(session) {
    if (session.accessExpires > Date.now()) return;
    if (!session.refreshToken) throw new Error('Your authorization expired. Please sign in again.');
    if (!session.refreshing) session.refreshing = (async () => {
      const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: session.refreshToken });
      session.accessToken = data.access_token;
      session.refreshToken = data.refresh_token || session.refreshToken;
      session.accessExpires = Date.now() + Math.max(0, Number(data.expires_in) - 60) * 1000;
    })().finally(() => { session.refreshing = null; });
    await session.refreshing;
  }
  function redirect(response, location) { response.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); response.end(); }
  function json(response, status, data) { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(data)); }
  async function handle(request, response, url) {
    const found = sessionFor(request);
    if (url.pathname === '/auth/session' && request.method === 'GET') {
      json(response, 200, { mode: 'oauth', authenticated: Boolean(found?.session.accessToken), userKey: found?.session.accessToken ? found.session.userKey : null });
      return true;
    }
    if (url.pathname === '/auth/login' && request.method === 'GET') {
      if (found) sessions.delete(found.id);
      const state = random();
      const id = allocate({ state }, 600);
      response.setHeader('Set-Cookie', cookie(id, 600));
      const destination = new URL(AUTH_URL);
      destination.search = new URLSearchParams({ audience: 'api.atlassian.com', client_id: clientId, scope: scopes, redirect_uri: callback, state, response_type: 'code', prompt: 'consent' }).toString();
      redirect(response, destination.href);
      return true;
    }
    if (url.pathname === '/auth/callback' && request.method === 'GET') {
      const returned = url.searchParams.get('state') || '';
      const expected = found?.session.state || '';
      const returnedBytes = Buffer.from(returned), expectedBytes = Buffer.from(expected);
      const valid = returnedBytes.length === expectedBytes.length && returnedBytes.length > 0 && timingSafeEqual(returnedBytes, expectedBytes);
      if (!valid || found.session.accessToken) { json(response, 400, { error: 'Invalid or expired login state. Start login again.' }); return true; }
      sessions.delete(found.id);
      response.setHeader('Set-Cookie', cookie('', 0));
      if (url.searchParams.has('error') || !url.searchParams.get('code')) { redirect(response, origin.origin + '/user-story-map.html?login=denied'); return true; }
      try {
        const data = await tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: callback });
        const resourceResponse = await transport(RESOURCES_URL, { headers: { Authorization: 'Bearer ' + data.access_token, Accept: 'application/json' }, signal: AbortSignal.timeout(25000), redirect: 'error' });
        if (!resourceResponse.ok) throw new Error('Cannot verify authorized Jira site.');
        const resources = await resourceResponse.json();
        const resource = Array.isArray(resources) ? resources.find(item => item.url?.replace(/\/$/, '') === site) : null;
        if (!resource || !/^[a-zA-Z0-9-]+$/.test(resource.id)) throw new Error('The required Jira site was not authorized.');
        const id = allocate({ accessToken: data.access_token, refreshToken: data.refresh_token, accessExpires: Date.now() + Math.max(0, Number(data.expires_in) - 60) * 1000, cloudId: resource.id, userKey: random() }, 8 * 3600);
        response.setHeader('Set-Cookie', cookie(id, 8 * 3600));
        redirect(response, origin.origin + '/user-story-map.html');
      } catch { redirect(response, origin.origin + '/user-story-map.html?login=failed'); }
      return true;
    }
    if (url.pathname === '/auth/logout' && request.method === 'POST') {
      if (request.headers.origin !== origin.origin || request.headers['x-netilion-request'] !== 'logout') { json(response, 403, { error: 'Invalid logout request.' }); return true; }
      if (found) sessions.delete(found.id);
      response.setHeader('Set-Cookie', cookie('', 0));
      json(response, 200, { authenticated: false });
      return true;
    }
    return false;
  }
  async function credentials(request) {
    const found = sessionFor(request);
    if (!found?.session.accessToken) return null;
    try {
      await refresh(found.session);
      return { JIRA_URL: site, JIRA_API_VERSION: '3', JIRA_TOKEN: found.session.accessToken, JIRA_OAUTH_CLOUD_ID: found.session.cloudId, userKey: found.session.userKey };
    } catch { sessions.delete(found.id); return null; }
  }
  function invalidate(request) { const found = sessionFor(request); if (found) sessions.delete(found.id); }
  return { handle, credentials, invalidate, origin: origin.origin };
}