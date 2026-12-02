import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createAuth } from './jira-auth.mjs';

export const EPICS = ['N2-1806', 'N2-1824', 'NMF-4252', 'NMF-4356', 'NMF-4357', 'NMF-4358', 'NMF-4359', 'NMF-4360', 'NMF-4361', 'N2-689', 'N2-1408', 'N2-1949'];
export const BOARDS = [{ id: 376, name: 'Poseidon - Netilion Process' }, { id: 2087, name: 'Kizuna - Netilion 2.v' }];
const root = path.dirname(fileURLToPath(import.meta.url));

export async function loadJiraEnvironment(env = process.env) {
  if (env.JIRA_TOKEN_FILE) {
    let token;
    try { token = (await readFile(env.JIRA_TOKEN_FILE, 'utf8')).trim(); }
    catch { throw new Error('Cannot read the configured Jira token secret file.'); }
    if (!token) throw new Error('The Jira token secret file is empty.');
    env = { ...env, JIRA_TOKEN: token };
  }
  if (env.JIRA_URL && env.JIRA_TOKEN) return env;
  if (env.NODE_ENV === 'production') throw new Error('Production requires JIRA_URL and a Jira token secret.');
  let config;
  try { config = JSON.parse(await readFile(path.join(root, '.mcp.json'), 'utf8')); }
  catch { throw new Error('Cannot read Jira settings from local .mcp.json. Check that the file contains valid JSON.'); }
  const settings = config.mcpServers?.jira?.env || {};
  const site = settings.ATLASSIAN_SITE_NAME || '';
  const jiraUrl = site.startsWith('https://') ? site : site ? 'https://' + site + (site.includes('.') ? '' : '.atlassian.net') : '';
  return { ...env, JIRA_URL: env.JIRA_URL || jiraUrl, JIRA_EMAIL: env.JIRA_EMAIL || settings.ATLASSIAN_USER_EMAIL,
    JIRA_TOKEN: env.JIRA_TOKEN || settings.ATLASSIAN_API_TOKEN };
}

export class Jira {
  constructor(env = process.env, transport = fetch) {
    this.url = (env.JIRA_URL || '').replace(/\/+$/, '');
    if (!this.url || !env.JIRA_TOKEN) throw new Error('Jira site or token is missing from .mcp.json or the bridge environment.');
    const url = new URL(this.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('JIRA_URL must be an HTTPS Jira site without embedded credentials, query or fragment.');
    this.cloud = (env.JIRA_API_VERSION || (env.JIRA_EMAIL ? '3' : '2')) === '3';
    this.api = this.cloud ? '/rest/api/3' : '/rest/api/2';
    if (env.JIRA_OAUTH_CLOUD_ID && !/^[a-zA-Z0-9-]+$/.test(env.JIRA_OAUTH_CLOUD_ID)) throw new Error('Invalid authorized Jira site ID.');
    this.endpointBase = env.JIRA_OAUTH_CLOUD_ID ? `https://api.atlassian.com/ex/jira/${env.JIRA_OAUTH_CLOUD_ID}` : this.url;
    this.authorization = !env.JIRA_OAUTH_CLOUD_ID && env.JIRA_EMAIL ? 'Basic ' + Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_TOKEN}`).toString('base64') : 'Bearer ' + env.JIRA_TOKEN;
    this.transport = transport;
  }

  async request(endpoint, payload) {
    const resource = endpoint.split('?')[0];
    const coreRead = /^\/rest\/api\/(2|3)\/(field|search(?:\/jql)?)$/.test(resource);
    const sprintRead = BOARDS.some(board => resource === `/rest/agile/1.0/board/${board.id}/sprint`);
    if (payload !== undefined || (!coreRead && !sprintRead)) throw new Error('Read-only Jira bridge: this request is not allowed.');
    let response;
    try {
      response = await this.transport(this.endpointBase + endpoint, {
        method: 'GET',
        headers: { Authorization: this.authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000), redirect: 'error'
      });
    } catch {
      throw new Error('Jira could not be reached. Check the URL, VPN, network, and HTTPS certificate.');
    }
    if (!response.ok) throw new Error(`Jira returned HTTP ${response.status} for ${endpoint.split('?')[0]}. Check credentials, project permissions and API version.`);
    try { return await response.json(); } catch { throw new Error('Jira returned invalid JSON. Import cancelled.'); }
  }

  async search(jql, fields) {
    const issues = [];
    let token;
    for (;;) {
      const payload = { jql, fields, maxResults: 100 };
      if (this.cloud) { if (token) payload.nextPageToken = token; }
      else payload.startAt = issues.length;
      const query = new URLSearchParams({ ...payload, fields: fields.join(',') });
      const page = await this.request(this.api + (this.cloud ? '/search/jql' : '/search') + '?' + query);
      if (!Array.isArray(page.issues)) throw new Error('Jira search response has no issues array.');
      issues.push(...page.issues);
      if (this.cloud) {
        if (page.isLast || !page.nextPageToken) return issues;
        if (!page.issues.length || token === page.nextPageToken) throw new Error('Jira search pagination stopped advancing.');
        token = page.nextPageToken;
      } else {
        if (issues.length >= (page.total ?? issues.length)) return issues;
        if (!page.issues.length) throw new Error('Jira returned an incomplete search page.');
      }
    }
  }

  async pages(endpoint) {
    const items = [];
    for (;;) {
      const page = await this.request(endpoint + (endpoint.includes('?') ? '&' : '?') + new URLSearchParams({ startAt: String(items.length), maxResults: '50' }));
      if (!Array.isArray(page.values)) throw new Error('Jira Agile response has no values array.');
      items.push(...page.values);
      if (page.isLast || (page.total !== undefined && items.length >= page.total) || !page.values.length) return items;
    }
  }

  async snapshot() {
    const fields = await this.request(this.api + '/field');
    const names = new Map(fields.map(field => [field.name.toLowerCase(), field.id]));
    const keys = EPICS.join(',');
    const epicField = names.get('epic link');
    const epicId = epicField?.match(/^customfield_(\d+)$/)?.[1];
    const parentQuery = `parent in (${keys})` + (epicId ? ` OR cf[${epicId}] in (${keys})` : '');
    const selected = ['summary', 'issuetype', 'parent', 'assignee', 'status', 'issuelinks', ...fields.filter(field => ['sprint', 'story points', 'story points estimate', 'flagged', 'epic link'].includes(field.name.toLowerCase())).map(field => field.id)];
    const epics = await this.search(`key in (${keys})`, ['summary', 'issuetype']);
    const children = await this.search(`(${parentQuery}) ORDER BY Rank ASC`, selected);
    const issues = children.filter(issue => ['story', 'user story', 'task'].includes(issue.fields?.issuetype?.name?.toLowerCase()));
    const warnings = [];
    const missing = EPICS.filter(key => !epics.some(epic => epic.key === key));
    if (missing.length) warnings.push('Epics unavailable or not permitted: ' + missing.join(', ') + '.');
    const sprints = new Map();
    for (const issue of issues) {
      if (!EPICS.includes(issue.fields.parent?.key)) issue.epicKey = issue.fields[epicField];
      const raw = issue.fields[names.get('sprint')];
      issue.sprints = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(parseSprint).filter(Boolean);
      for (const sprint of issue.sprints) sprints.set(String(sprint.id), sprint);
    }
    for (const board of BOARDS) {
      try {
        for (const sprint of await this.pages(`/rest/agile/1.0/board/${board.id}/sprint?state=active,future`)) {
          const previous = sprints.get(String(sprint.id));
          sprints.set(String(sprint.id), { ...sprint, boardIds: [...new Set([...(previous?.boardIds || []), board.id])] });
        }
      } catch (error) { warnings.push(`Sprint metadata unavailable for ${board.name} (${board.id}): ${error.message}`); }
    }
    return { jiraUrl: this.url, epics, issues, fields, sprints: [...sprints.values()], boards: BOARDS, warning: warnings.join(' ') };
  }
}

export function parseSprint(raw) {
  if (raw && typeof raw === 'object' && raw.id != null) return { ...raw, state: String(raw.state || '').toLowerCase() };
  if (typeof raw !== 'string' || !raw.includes('[')) return null;
  const attributes = raw.slice(raw.indexOf('[') + 1).replace(/\]$/, '');
  const sprint = Object.fromEntries([...attributes.matchAll(/(?:^|,)(id|rapidViewId|state|name|startDate|endDate|completeDate|activatedDate|sequence|goal|autoStartStop|synced)=(.*?)(?=,(?:id|rapidViewId|state|name|startDate|endDate|completeDate|activatedDate|sequence|goal|autoStartStop|synced)=|$)/g)].filter(match => match[2] !== '<null>').map(match => [match[1], match[2]]));
  return sprint.id ? { ...sprint, state: String(sprint.state || '').toLowerCase() } : null;
}

export async function createBridge(env = process.env, transport = fetch) {
  const mode = env.STORY_MAP_AUTH_MODE || (env.NODE_ENV === 'production' ? 'oauth' : 'local');
  if (!['oauth', 'local'].includes(mode)) throw new Error('STORY_MAP_AUTH_MODE must be oauth or local.');
  if (mode === 'local' && (env.NODE_ENV === 'production' || env.STORY_MAP_PUBLIC_URL)) throw new Error('Personal OAuth login is required for hosted or production access.');
  const auth = mode === 'oauth' ? await createAuth(env, transport) : null;
  let publicUrl;
  if (env.STORY_MAP_PUBLIC_URL) {
    publicUrl = new URL(env.STORY_MAP_PUBLIC_URL);
  }
  return http.createServer(async (request, response) => {
    const port = response.socket.localPort;
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, ...(publicUrl ? [publicUrl.host] : [])];
    const origin = request.headers.origin;
    const allowed = publicUrl
      ? request.headers.host === publicUrl.host && (!origin || origin === publicUrl.origin)
      : hosts.includes(request.headers.host) && (!origin || origin === 'null' || hosts.some(host => origin === 'http://' + host));
    const respond = (status, data, contentType = 'application/json') => {
      const body = contentType === 'application/json' ? JSON.stringify(data) : data;
      response.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "frame-ancestors 'self'", ...(allowed && origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
      response.end(body);
    };
    if (request.method === 'GET' && request.url === '/healthz' && [`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host) && !origin) return respond(200, { status: 'ok' });
    if (!allowed) return respond(403, { error: 'Only local story-map requests are allowed.' });
    try {
      const url = new URL(request.url, auth?.origin || `http://localhost:${port}`);
      if (auth && await auth.handle(request, response, url)) return;
      if (!auth && request.method === 'GET' && url.pathname === '/auth/session') return respond(200, { mode: 'local', authenticated: true, userKey: 'local' });
    } catch { return respond(502, { error: 'Authorization service unavailable. Please start login again.' }); }
    if (request.method !== 'GET') return respond(405, { error: 'Read-only bridge: only GET is supported.' });
    try {
      if (request.url === '/' || request.url === '/user-story-map.html') return respond(200, await readFile(path.join(root, 'user-story-map.html')), 'text/html; charset=utf-8');
      if (request.url === '/api/map') {
        const credentials = auth ? await auth.credentials(request) : await loadJiraEnvironment(env);
        if (!credentials) return respond(401, { error: 'Please sign in with Atlassian.' });
        const data = await new Jira(credentials, transport).snapshot();
        return respond(200, { ...data, authUserKey: credentials.userKey || 'local' });
      }
      return respond(404, { error: 'Not found' });
    } catch (error) {
      if (auth && /HTTP 401\b/.test(error.message)) { auth.invalidate(request); return respond(401, { error: 'Atlassian authorization expired. Please sign in again.' }); }
      return respond(502, { error: error.message });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.STORY_MAP_PORT || 8765);
  const host = process.env.STORY_MAP_HOST || '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !process.env.STORY_MAP_PUBLIC_URL) throw new Error('Non-local binding requires STORY_MAP_PUBLIC_URL and protected reverse-proxy access.');
  const server = await createBridge();
  server.on('error', error => { console.error(`Cannot start bridge: ${error.message}. Set STORY_MAP_PORT to a free port.`); process.exitCode = 1; });
  server.listen(port, host, () => console.log(`Story map: ${process.env.STORY_MAP_PUBLIC_URL || 'http://127.0.0.1:' + port}/user-story-map.html`));
  const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 10000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}