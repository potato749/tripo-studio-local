// Session handling: a captured browser session (JWT + ory_kratos_session cookie) is kept on disk.
// The JWT is refreshed from the cookie whenever possible; if both fail the user must log in again.
import fs from 'node:fs';
import path from 'node:path';
import { AUTH_BASE, APP_VERSION, DATA_DIR, SESSION_FILE, STUDIO_ORIGIN } from './config.mjs';

export class SessionExpiredError extends Error {
  constructor(msg) {
    super(msg || 'Tripo session expired. Open the debug Edge window, log in to studio.tripo3d.com, then run: node scripts/capture-session.mjs');
    this.name = 'SessionExpiredError';
  }
}

export function loadSession() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  } catch {
    throw new SessionExpiredError('No session file at ' + SESSION_FILE + '. Log in via the debug Edge window and run scripts/capture-session.mjs first.');
  }
}

export function saveSession(s) {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(s, null, 2));
  try { fs.chmodSync(SESSION_FILE, 0o600); } catch {}
}

export function buildCookieHeader(session) {
  if (session.cookie) return session.cookie;
  if (session.ory_kratos_session) return 'ory_kratos_session=' + session.ory_kratos_session;
  return '';
}

// POST /identity/session/refresh on auth-cn.tripo3d.com (what the Studio identity SDK does).
export async function refreshJwt(session) {
  const cookie = buildCookieHeader(session);
  if (!cookie) throw new SessionExpiredError('Session has no ory_kratos_session cookie.');
  const headers = {
    'Content-Type': 'application/json',
    'X-Client-ID': 'studio-web',
    'X-Platform': 'web',
    'X-App-Version': APP_VERSION,
    'X-Business': 'tripo',
    'X-Tripo-Device-Id': session.deviceId || '',
    'Origin': STUDIO_ORIGIN,
    'Referer': STUDIO_ORIGIN + '/',
    'Cookie': cookie,
  };
  const res = await fetch(AUTH_BASE + '/identity/session/refresh', { method: 'POST', headers, body: '{}' });
  const text = await res.text();

  // If the server rotates the session cookie on refresh, keep the newest one.
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const sc of setCookies) {
    const m = /^ory_kratos_session=([^;]*)/.exec(sc);
    if (m) {
      if (m[1]) { session.ory_kratos_session = m[1]; session.cookie = 'ory_kratos_session=' + m[1]; }
      else { session.ory_kratos_session = ''; session.cookie = ''; } // server explicitly ended the session
      session.cookieRotatedAt = new Date().toISOString();
    }
  }

  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || !json || json.ok === false) {
    const code = json?.error?.code || '';
    throw new SessionExpiredError('Refresh failed (' + res.status + ' ' + code + '): ' + text.slice(0, 200));
  }
  const jwt = json?.data?.jwt || json?.data?.token || json?.data?.access_token || (typeof json?.data === 'string' ? json.data : '');
  if (!jwt) throw new SessionExpiredError('Refresh returned no jwt: ' + text.slice(0, 200));
  session.jwt = jwt;
  session.refreshedAt = new Date().toISOString();
  saveSession(session);
  return jwt;
}

export async function getJwt({ force = false } = {}) {
  const session = loadSession();
  if (force || !session.jwt) {
    try { return await refreshJwt(session); }
    catch (e) {
      if (session.jwt) return session.jwt; // fall back to the stored JWT, caller will get 401 if it is stale
      throw e;
    }
  }
  return session.jwt;
}
