import {createHash, createHmac, timingSafeEqual} from 'node:crypto';

export const STUDIO_UNLOCK_MESSAGE = 'ai-masterclass-studio unlock';
export const ACCESS_COOKIE = 'studio_access';
export const OPEN_COOKIE = 'studio_open';
export const ACCESS_MAX_AGE = 60 * 60 * 24 * 30;

export function normalizeSecret(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/^\uFEFF/, '').trim();
}

export function sitePassword(env = process.env) {
  return normalizeSecret(env.SITE_PASSWORD || '');
}

export function accessToken(password) {
  return createHmac('sha256', password).update(STUDIO_UNLOCK_MESSAGE).digest('hex');
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function passwordsMatch(submitted, expected) {
  const a = createHash('sha256').update(normalizeSecret(submitted)).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function accessMatches(cookieValue, password) {
  if (!password) return false;
  const expected = accessToken(password);
  if (typeof cookieValue !== 'string') {
    safeEqual(expected, expected);
    return false;
  }
  return safeEqual(cookieValue, expected);
}

export function readCookie(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return '';
}

export function requestIsHttps(request) {
  const url = new URL(request.url);
  if (url.protocol === 'https:') return true;
  const forwarded = request.headers.get('x-forwarded-proto');
  return forwarded ? forwarded.split(',')[0].trim() === 'https' : false;
}

export function cookieHeader(name, value, {https, httpOnly = false, maxAge = ACCESS_MAX_AGE} = {}) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'SameSite=Lax'
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (https) parts.push('Secure');
  return parts.join('; ');
}

export function safeNext(raw, requestUrl) {
  const base = new URL(requestUrl);
  const fallback = '/';
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const value = raw.trim();
  if (value.startsWith('//') || value.includes('\\')) return fallback;
  try {
    const target = new URL(value, base);
    if (target.origin !== base.origin) return fallback;
    if (target.username || target.password) return fallback;
    return target.pathname + target.search + target.hash;
  } catch {
    return fallback;
  }
}

export function withDenied(path) {
  const hashIndex = path.indexOf('#');
  const hash = hashIndex === -1 ? '' : path.slice(hashIndex);
  const withoutHash = hashIndex === -1 ? path : path.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const pathname = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const search = queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1);
  const params = new URLSearchParams(search);
  params.set('denied', '1');
  const query = params.toString();
  return pathname + (query ? '?' + query : '') + hash;
}

export function isLocked(password, accessCookie) {
  return Boolean(password) && !accessMatches(accessCookie, password);
}

export function sessionPayload(password, cookieHeaderValue) {
  return {locked: isLocked(password, readCookie(cookieHeaderValue, ACCESS_COOKIE))};
}

export async function readLoginFields(request) {
  const contentType = request.headers.get('content-type') || '';
  const text = await request.text();
  if (contentType.includes('application/json')) {
    try {
      const body = JSON.parse(text);
      return {
        password: typeof body.password === 'string' ? body.password : '',
        next: typeof body.next === 'string' ? body.next : ''
      };
    } catch {
      return {password: '', next: ''};
    }
  }
  const params = new URLSearchParams(text);
  return {
    password: params.get('password') || '',
    next: params.get('next') || ''
  };
}

export function loginResponse(request, {password, next, env = process.env} = {}) {
  const secret = sitePassword(env);
  const destination = safeNext(next, request.url);
  const headers = new Headers({
    Location: destination,
    'Cache-Control': 'no-store'
  });
  if (!secret) {
    return new Response(null, {status: 303, headers});
  }
  if (!passwordsMatch(password, secret)) {
    headers.set('Location', withDenied(destination));
    return new Response(null, {status: 303, headers});
  }
  const https = requestIsHttps(request);
  headers.append('Set-Cookie', cookieHeader(ACCESS_COOKIE, accessToken(secret), {https, httpOnly: true}));
  headers.append('Set-Cookie', cookieHeader(OPEN_COOKIE, '1', {https, httpOnly: false}));
  return new Response(null, {status: 303, headers});
}

export function sessionResponse(request, env = process.env) {
  const payload = sessionPayload(sitePassword(env), request.headers.get('cookie'));
  return Response.json(payload, {
    headers: {'Cache-Control': 'no-store'}
  });
}
