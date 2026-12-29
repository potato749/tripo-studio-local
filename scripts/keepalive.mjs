// Keeps the captured Tripo session alive by refreshing the JWT on a schedule.
// Usage:
//   node scripts/keepalive.mjs                 one refresh now, print status
//   node scripts/keepalive.mjs --loop --interval 1800   refresh every 30 minutes forever
// Refresh also persists any rotated ory_kratos_session cookie back to session.json.
import { loadSession, refreshJwt, SessionExpiredError } from '../src/session.mjs';

const args = process.argv.slice(2);
const loop = args.includes('--loop');
const idx = args.indexOf('--interval');
const intervalSec = idx >= 0 ? Number(args[idx + 1]) || 1800 : 1800;

function stamp() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }

async function tick() {
  try {
    const session = loadSession();
    const jwt = await refreshJwt(session);
    console.log(`[${stamp()}] OK  jwt=${jwt.length} chars  cookie=${session.ory_kratos_session ? 'present' : 'MISSING'}  rotated=${session.cookieRotatedAt || '-'}`);
    return true;
  } catch (e) {
    const msg = e instanceof SessionExpiredError ? e.message : String(e?.message || e);
    console.error(`[${stamp()}] FAIL ${msg}`);
    return false;
  }
}

if (!loop) {
  process.exit((await tick()) ? 0 : 2);
} else {
  console.log(`[${stamp()}] keepalive started, interval ${intervalSec}s`);
  await tick();
  setInterval(tick, intervalSec * 1000);
}
