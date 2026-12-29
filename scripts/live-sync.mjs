// Live-session helper: attach to the debug Edge (CDP 9333) and keep the local session file
// in sync with the JWT the Studio web app itself holds/refreshes.
//
// Usage:
//   node scripts/live-sync.mjs            # one-shot: adopt current JWT from page, else reload and sniff
//   node scripts/live-sync.mjs --watch    # stay attached; every refreshed JWT is written to session.json
//   node scripts/live-sync.mjs --reload   # force a page reload and sniff the fresh JWT
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SESSION_FILE } from '../src/config.mjs';

const args = process.argv.slice(2);
const watch = args.includes('--watch');
const forceReload = args.includes('--reload');
const PORT = Number(process.env.TRIPO_CDP_PORT || 9333);

function readSession() { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return {}; } }
function writeSession(s) { fs.mkdirSync(new URL('.', 'file://' + SESSION_FILE.replace(/\\/g, '/')).pathname.replace(/^\/([A-Za-z]:)/, '$1'), { recursive: true }); fs.writeFileSync(SESSION_FILE, JSON.stringify(s, null, 2)); }
function decodeJwt(t) { try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8')); } catch { return null; } }
function nowSec() { return Math.floor(Date.now() / 1000); }

async function cdpTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return r.json();
}

let page = null;
for (let attempt = 0; attempt < 30 && !page; attempt++) {
  try {
    const targets = await cdpTargets();
    page = targets.find(t => t.type === 'page' && t.url.includes('studio.tripo3d.com'));
  } catch { /* Edge still starting */ }
  if (!page) await new Promise(r => setTimeout(r, 2000));
}
if (!page) { console.error('No studio.tripo3d.com page on CDP port ' + PORT + '. Is the debug Edge window open and logged in?'); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
function send(method, params = {}) { return new Promise((res, rej) => { const i = ++seq; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }); }
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
});

function adopt(jwt, source) {
  const payload = decodeJwt(jwt);
  if (!payload || typeof payload.exp !== 'number') return false;
  if (payload.exp <= nowSec()) return false;
  const prev = readSession();
  if (prev.jwt === jwt) { if (source) console.log('JWT unchanged (exp in ' + Math.round(payload.exp - nowSec()) + 's)'); return true; }
  const next = { ...prev, jwt, capturedAt: new Date().toISOString(), source: source || 'cdp-live' };
  fs.writeFileSync(SESSION_FILE, JSON.stringify(next, null, 2));
  console.log('Adopted JWT from ' + (source || 'cdp-live') + ' (exp in ' + Math.round(payload.exp - nowSec()) + 's, sid ' + payload.sid + ')');
  return true;
}

// 1) Try to read the token the page already holds. The app stores it in module state; a
//    reliable way is to ask the page to issue a trivial authenticated request and sniff
//    the Authorization header it sends.
await send('Network.enable');
await send('Runtime.enable');

async function grabFromTraffic(trigger) {
  let found = null;
  const onMsg = ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Network.requestWillBeSent') {
      const h = m.params.request.headers;
      const auth = h.Authorization || h.authorization;
      if (auth && /^Bearer\s+/.test(auth)) { const t = auth.replace(/^Bearer\s+/i, ''); const p = decodeJwt(t); if (p && p.aud === 'tripo' && (!found || p.exp > found.exp)) found = { jwt: t, exp: p.exp }; }
    }
  };
  ws.addEventListener('message', onMsg);
  try { await trigger(); } finally { setTimeout(() => ws.removeEventListener('message', onMsg), 500); }
  return found;
}

// Trigger traffic: ask the page to fetch a lightweight authenticated endpoint. The app's
// fetch wrapper only attaches its token for its own API client, so reloading is the robust
// path; we also try evaluating a fetch in page context (works only if the token is in a
// global or the request is made through the app's own axios instance).
let got = null;
if (!watch) {
  try {
    got = await grabFromTraffic(async () => {
      await send('Page.enable');
      await send('Page.reload', { ignoreCache: false });
      await new Promise(r => setTimeout(r, 9000));
    });
  } catch (e) { console.error('reload sniff failed:', e.message); }
  if (got) { adopt(got.jwt, 'page-reload'); }
  if (!got && forceReload) { console.error('No JWT observed after reload.'); }
}

if (watch) {
  // Adopt the token the page is already using, if we see one right away (the app polls its
  // task API continuously, so its Authorization header shows up within seconds).
  const first = await grabFromTraffic(() => new Promise(r => setTimeout(r, 6000)));
  if (first) adopt(first.jwt, 'live-watch');
  console.log('Watching CDP traffic for refreshed JWTs… (Ctrl+C to stop)');
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method !== 'Network.requestWillBeSent') return;
    const h = m.params.request.headers;
    const auth = h.Authorization || h.authorization;
    if (!auth || !/^Bearer\s+/.test(auth)) return;
    const t = auth.replace(/^Bearer\s+/i, '');
    const p = decodeJwt(t);
    if (p && p.aud === 'tripo' && p.exp > nowSec()) {
      const cur = readSession();
      if (cur.jwt !== t) { adopt(t, 'live-watch'); }
    }
  });
  // Safety net: if the page went idle and stopped talking to the API before its token
  // expired, reload it so the web app refreshes the token from its cookie and we capture it.
  let reloading = false;
  setInterval(async () => {
    if (reloading) return;
    const cur = readSession();
    const p = cur.jwt && decodeJwt(cur.jwt);
    if (p && p.exp - nowSec() > 90) return;
    reloading = true;
    console.log('Stored JWT stale/expiring — reloading page to refresh…');
    try { await send('Page.reload', { ignoreCache: false }); } catch (e) { console.error('reload failed:', e.message); }
    setTimeout(() => { reloading = false; }, 15000);
  }, 15000);
  // keep alive; if the CDP socket drops (page closed / reloaded / Edge restarted), respawn a
  // fresh watcher instead of dying silently — otherwise the session file goes stale unnoticed.
  ws.addEventListener('close', () => {
    console.error('CDP connection closed (page/tab closed) — respawning watch in 2s…');
    setTimeout(() => {
      try {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--watch'], { detached: true, stdio: 'inherit' });
        child.unref();
      } catch (e) { console.error('respawn failed:', e.message); }
      process.exit(0);
    }, 2000);
  });
  await new Promise(() => {});
}

if (!got) {
  const cur = readSession();
  const p = cur.jwt && decodeJwt(cur.jwt);
  if (p) console.log('Session file has JWT exp in ' + Math.round(p.exp - nowSec()) + 's');
}
ws.close();
process.exit(0);
