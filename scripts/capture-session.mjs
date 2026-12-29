// Capture the Tripo Studio session from the debug Edge window (remote debugging port 9333).
// Prerequisite: the debug window is open on https://studio.tripo3d.com and logged in.
// Usage: node scripts/capture-session.mjs [port]
//
// What it does:
//  1. reads the browser cookies (ory_kratos_session, device id) through CDP;
//  2. reloads the Studio tab and watches its network traffic for the Bearer JWT the
//     web app itself obtains (the app's refresh call carries SDK headers we do not mimic);
//  3. saves { jwt, cookie, deviceId } to ~/.tripo-workflow/session.json.
import { saveSession, loadSession } from '../src/session.mjs';

const port = process.argv[2] || process.env.TRIPO_CDP_PORT || '9333';

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const listeners = [];
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method) for (const fn of listeners) fn(m);
  });
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', () => j(new Error('CDP websocket error'))); });
  return { send, on: fn => listeners.push(fn), close: () => ws.close() };
}

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(t => t.type === 'page' && t.url.includes('studio.tripo3d.com'));
if (!page) throw new Error('No studio.tripo3d.com page on debug port ' + port);
const c = await connect(page);

// 1) cookies
const { cookies } = await c.send('Storage.getCookies');
const kratos = cookies.find(x => x.name === 'ory_kratos_session' && /tripo3d\.com$/.test(x.domain.replace(/^\./, '')));
const devCookie = cookies.find(x => x.name === 'tripo_device_id');

if (!kratos) {
  console.error('No ory_kratos_session cookie found. Log in at studio.tripo3d.com in the debug Edge window first.');
  c.close(); process.exit(2);
}

// 2) watch the app's own network traffic for a Bearer JWT, then reload the tab.
let jwt = '';
c.on(m => {
  if (m.method !== 'Network.requestWillBeSent') return;
  const h = m.params.request.headers || {};
  const auth = h.Authorization || h.authorization || '';
  if (/^Bearer\s+eyJ/.test(auth)) jwt = auth.replace(/^Bearer\s+/, '');
});
await c.send('Network.enable');
await c.send('Page.enable');
await c.send('Page.reload', { ignoreCache: false });
for (let i = 0; i < 30 && !jwt; i++) await new Promise(r => setTimeout(r, 500));

// 3) fallback: some builds embed the token in the SSR HTML payload.
if (!jwt) {
  try {
    const r = await c.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `fetch(location.href,{credentials:'include'}).then(r=>r.text())` });
    const m = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.exec(r.result.value || '');
    if (m) jwt = m[0];
  } catch {}
}
c.close();

const session = {
  jwt,
  cookie: `ory_kratos_session=${kratos.value}`,
  ory_kratos_session: kratos.value,
  deviceId: devCookie?.value || '',
  capturedAt: new Date().toISOString(),
};
saveSession(session);
console.log('Saved session to disk. jwt length =', jwt.length, '| cookie present = true');

if (!jwt) {
  console.error('Could not observe a Bearer token from the page network. Is the page actually logged in?');
  process.exit(3);
}

// 4) verify the captured JWT against the API.
try {
  const res = await fetch('https://api-cn.tripo3d.com/v2/studio/user/profile/detail', {
    headers: { Authorization: 'Bearer ' + jwt, 'Origin': 'https://studio.tripo3d.com', 'Referer': 'https://studio.tripo3d.com/', 'x-tripo-device-id': session.deviceId },
  });
  const text = await res.text();
  console.log('Verify profile:', res.status, text.slice(0, 200));
  if (!res.ok) process.exit(4);
} catch (e) {
  console.error('Verify failed:', e.message);
}
