import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {
  ACCESS_COOKIE,
  OPEN_COOKIE,
  accessToken,
  isLocked,
  loginResponse,
  normalizeSecret,
  safeNext,
  sessionResponse,
  sitePassword,
  withDenied
} from '../lib/studio-auth.mjs';

test('trims a leading BOM and surrounding whitespace from the site password', () => {
  assert.equal(normalizeSecret('\uFEFF  secret-value  '), 'secret-value');
  assert.equal(sitePassword({SITE_PASSWORD: '\uFEFF studio-pass \n'}), 'studio-pass');
  assert.equal(sitePassword({}), '');
});

test('studio_access is the hex HMAC of the unlock string keyed by the password', () => {
  const password = 'correct horse';
  const expected = createHmac('sha256', password).update('ai-masterclass-studio unlock').digest('hex');
  assert.equal(accessToken(password), expected);
});

test('locked is true only when a password is set and studio_access does not match', () => {
  const password = 'studio-pass';
  assert.equal(isLocked('', ''), false);
  assert.equal(isLocked(password, ''), true);
  assert.equal(isLocked(password, 'studio_open'), true);
  assert.equal(isLocked(password, accessToken(password)), false);
});

test('rejects off-site next values and keeps same-origin path, query, and hash', () => {
  const base = 'https://civic-atlas-eta.vercel.app/play';
  assert.equal(safeNext('/#/agent', base), '/#/agent');
  assert.equal(safeNext('/library?tab=all#/playbooks', base), '/library?tab=all#/playbooks');
  assert.equal(safeNext('https://evil.example/phish', base), '/');
  assert.equal(safeNext('//evil.example/phish', base), '/');
  assert.equal(safeNext('/\\evil.example', base), '/');
});

test('wrong password redirects with denied=1 and sets no cookie', async () => {
  const request = new Request('https://civic-atlas-eta.vercel.app/__studio-login', {
    method: 'POST',
    headers: {'content-type': 'application/x-www-form-urlencoded'},
    body: 'password=nope&next=' + encodeURIComponent('/#/agent')
  });
  const response = loginResponse(request, {
    password: 'nope',
    next: '/#/agent',
    env: {SITE_PASSWORD: 'studio-pass'}
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), '/?denied=1#/agent');
  assert.equal(response.headers.getSetCookie().length, 0);
});

test('correct password sets both cookies with Headers.append and returns 303', () => {
  const request = new Request('https://civic-atlas-eta.vercel.app/__studio-login', {method: 'POST'});
  const response = loginResponse(request, {
    password: '\uFEFF studio-pass ',
    next: '/?view=full#/media',
    env: {SITE_PASSWORD: 'studio-pass'}
  });
  const cookies = response.headers.getSetCookie();
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), '/?view=full#/media');
  assert.equal(cookies.length, 2);
  assert.match(cookies[0], new RegExp('^' + ACCESS_COOKIE + '=' + accessToken('studio-pass')));
  assert.match(cookies[0], /HttpOnly/);
  assert.match(cookies[0], /Secure/);
  assert.match(cookies[0], /SameSite=Lax/);
  assert.match(cookies[0], /Path=\//);
  assert.match(cookies[0], /Max-Age=2592000/);
  assert.match(cookies[1], new RegExp('^' + OPEN_COOKIE + '=1'));
  assert.doesNotMatch(cookies[1], /HttpOnly/);
});

test('session endpoint reports lock state and disables caching', async () => {
  const unlocked = sessionResponse(
    new Request('https://civic-atlas-eta.vercel.app/__studio-session'),
    {}
  );
  assert.equal(unlocked.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await unlocked.json(), {locked: false});

  const locked = sessionResponse(
    new Request('https://civic-atlas-eta.vercel.app/__studio-session', {
      headers: {cookie: 'studio_open=1'}
    }),
    {SITE_PASSWORD: 'studio-pass'}
  );
  assert.deepEqual(await locked.json(), {locked: true});

  const open = sessionResponse(
    new Request('https://civic-atlas-eta.vercel.app/__studio-session', {
      headers: {cookie: ACCESS_COOKIE + '=' + accessToken('studio-pass') + '; studio_open=1'}
    }),
    {SITE_PASSWORD: 'studio-pass'}
  );
  assert.deepEqual(await open.json(), {locked: false});
});

test('denied=1 is added without dropping the original query or hash', () => {
  assert.equal(withDenied('/#/agent'), '/?denied=1#/agent');
  assert.equal(withDenied('/?view=full#/media'), '/?view=full&denied=1#/media');
});
