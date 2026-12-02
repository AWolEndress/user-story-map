import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAuth } from './jira-auth.mjs';
import { createBridge, Jira } from './jira-bridge.mjs';

test('OAuth state, user isolation, cookies, refresh and logout', async () => {
  const calls = [];
  const transport = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith('/oauth/token')) {
      const body = JSON.parse(options.body);
      return { ok: true, json: async () => ({ access_token: 'access-' + (body.code || body.refresh_token), refresh_token: 'refresh-' + (body.code || body.refresh_token), expires_in: body.grant_type === 'refresh_token' ? 3600 : 1, token_type: 'Bearer' }) };
    }
    return { ok: true, json: async () => [{ id: 'cloud-123', url: 'https://example.atlassian.net' }] };
  };
  const auth = await createAuth({ STORY_MAP_PUBLIC_URL: 'https://map.example.test', JIRA_URL: 'https://example.atlassian.net', ATLASSIAN_CLIENT_ID: 'test-id', ATLASSIAN_CLIENT_SECRET: 'fake-secret' }, transport);
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, auth.origin);
    if (await auth.handle(request, response, url)) return;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(await auth.credentials(request)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const request = (route, cookie, method = 'GET', headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) } }, response => {
      let body = ''; response.on('data', chunk => { body += chunk; }); response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }); req.on('error', reject); req.end();
  });
  const start = async () => { const result = await request('/auth/login'); return { cookie: result.headers['set-cookie'][0].split(';')[0], state: new URL(result.headers.location).searchParams.get('state'), result }; };
  try {
    assert.equal(JSON.parse((await request('/auth/session')).body).authenticated, false);
    const first = await start(), second = await start();
    assert.match(first.result.headers['set-cookie'][0], /HttpOnly; SameSite=Lax.*Secure/);
    assert.equal((await request('/auth/callback?code=one&state=' + first.state, second.cookie)).status, 400);
    assert.equal(calls.length, 0);
    const loginOne = await request('/auth/callback?code=one&state=' + first.state, first.cookie);
    const loginTwo = await request('/auth/callback?code=two&state=' + second.state, second.cookie);
    const cookieOne = loginOne.headers['set-cookie'][0].split(';')[0], cookieTwo = loginTwo.headers['set-cookie'][0].split(';')[0];
    assert.notEqual(cookieOne, first.cookie);
    assert.equal((await request('/auth/callback?code=one&state=' + first.state, first.cookie)).status, 400);
    const [one, duplicate, two] = await Promise.all([request('/credentials', cookieOne), request('/credentials', cookieOne), request('/credentials', cookieTwo)]);
    assert.equal(JSON.parse(one.body).JIRA_TOKEN, JSON.parse(duplicate.body).JIRA_TOKEN);
    assert.notEqual(JSON.parse(one.body).JIRA_TOKEN, JSON.parse(two.body).JIRA_TOKEN);
    assert.equal(calls.filter(call => call.options.body && JSON.parse(call.options.body).grant_type === 'refresh_token').length, 2);
    const status = await request('/auth/session', cookieOne); assert.ok(!status.body.includes('access-')); assert.ok(!status.body.includes('refresh-'));
    assert.equal((await request('/auth/logout', cookieOne, 'POST', { Origin: 'https://evil.test', 'X-Netilion-Request': 'logout' })).status, 403);
    assert.equal((await request('/auth/logout', cookieOne, 'POST', { Origin: 'https://map.example.test', 'X-Netilion-Request': 'logout' })).status, 200);
    assert.equal(JSON.parse((await request('/auth/session', cookieOne)).body).authenticated, false);
    assert.equal(JSON.parse((await request('/auth/session', cookieTwo)).body).authenticated, true);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('Production never falls back to shared credentials and Jira uses user OAuth tokens', async () => {
  await assert.rejects(createBridge({ NODE_ENV: 'production', STORY_MAP_AUTH_MODE: 'local' }), /OAuth/);
  const env = { NODE_ENV: 'production', STORY_MAP_PUBLIC_URL: 'https://map.example.test', JIRA_URL: 'https://example.atlassian.net', ATLASSIAN_CLIENT_ID: 'test-id', ATLASSIAN_CLIENT_SECRET: 'fake-secret', JIRA_TOKEN: 'shared-must-not-be-used' };
  let outbound = 0;
  const server = await createBridge(env, async () => { outbound++; throw new Error('Unexpected external call'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await new Promise(resolve => http.get({ hostname: '127.0.0.1', port: server.address().port, path: '/api/map', headers: { Host: 'map.example.test' } }, result => { result.resume(); result.on('end', () => resolve(result.statusCode)); }));
    assert.equal(response, 401); assert.equal(outbound, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
  const requests = [];
  const jira = new Jira({ JIRA_URL: env.JIRA_URL, JIRA_TOKEN: 'personal-user-token', JIRA_OAUTH_CLOUD_ID: 'cloud-123', JIRA_API_VERSION: '3' }, async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => [] }; });
  await jira.request('/rest/api/3/field');
  assert.equal(requests[0].url, 'https://api.atlassian.com/ex/jira/cloud-123/rest/api/3/field');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer personal-user-token');
  assert.equal(requests[0].options.method, 'GET');
  await assert.rejects(jira.request('/rest/api/3/issue/N2-689'), /not allowed/);
});

test('Authenticated map responses remain isolated and respect partial epic visibility', async () => {
  const transport = async (url, options = {}) => {
    if (url.endsWith('/oauth/token')) { const code = JSON.parse(options.body).code; return { ok: true, json: async () => ({ access_token: 'user-token-' + code, refresh_token: 'refresh-' + code, expires_in: 3600, token_type: 'Bearer' }) }; }
    if (url.endsWith('/accessible-resources')) return { ok: true, json: async () => [{ id: 'cloud-123', url: 'https://example.atlassian.net' }] };
    const user = options.headers.Authorization.replace('Bearer user-token-', '');
    assert.equal(options.method, 'GET');
    if (url.endsWith('/field')) return { ok: true, json: async () => [] };
    if (url.includes('/board/')) return { ok: true, json: async () => ({ values: [], isLast: true }) };
    const key = user === 'one' ? 'N2-689' : 'N2-1408';
    const jql = new URL(url).searchParams.get('jql');
    const issues = jql.startsWith('key in') ? [{ key, fields: { summary: 'Epic visible to ' + user } }] : [{ key: 'N2-' + (user === 'one' ? '101' : '102'), fields: { summary: 'Task visible to ' + user, parent: { key }, issuetype: { name: 'Task' }, status: { name: 'To Do', statusCategory: { key: 'new' } } } }];
    return { ok: true, json: async () => ({ issues, isLast: true }) };
  };
  const env = { NODE_ENV: 'production', STORY_MAP_PUBLIC_URL: 'https://map.example.test', JIRA_URL: 'https://example.atlassian.net', ATLASSIAN_CLIENT_ID: 'test-id', ATLASSIAN_CLIENT_SECRET: 'fake-secret' };
  const server = await createBridge(env, transport);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const request = (route, cookie, method = 'GET', headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers: { Host: 'map.example.test', ...headers, ...(cookie ? { Cookie: cookie } : {}) } }, response => {
      let body = ''; response.on('data', chunk => { body += chunk; }); response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }); req.on('error', reject); req.end();
  });
  async function login(code) { const start = await request('/auth/login'); const cookie = start.headers['set-cookie'][0].split(';')[0]; const state = new URL(start.headers.location).searchParams.get('state'); const result = await request('/auth/callback?code=' + code + '&state=' + state, cookie); return result.headers['set-cookie'][0].split(';')[0]; }
  try {
    const first = await login('one'), second = await login('two');
    const [one, two] = await Promise.all([request('/api/map', first), request('/api/map', second)]);
    assert.equal(one.status, 200); assert.equal(two.status, 200);
    const dataOne = JSON.parse(one.body), dataTwo = JSON.parse(two.body);
    assert.equal(dataOne.issues[0].key, 'N2-101'); assert.equal(dataTwo.issues[0].key, 'N2-102');
    assert.notEqual(dataOne.authUserKey, dataTwo.authUserKey);
    assert.equal(dataOne.epics.length, 1); assert.ok(dataOne.warning.includes('unavailable'));
    assert.ok(!one.body.includes('user-token')); assert.ok(!one.body.includes('refresh-')); assert.ok(!one.body.includes('fake-secret'));
    assert.equal((await request('/api/map')).status, 401);
    await request('/auth/logout', first, 'POST', { Origin: 'https://map.example.test', 'X-Netilion-Request': 'logout' });
    assert.equal((await request('/api/map', first)).status, 401);
    assert.equal((await request('/api/map', second)).status, 200);
    assert.equal((await request('/api/map', second, 'POST')).status, 405);
  } finally { await new Promise(resolve => server.close(resolve)); }
});