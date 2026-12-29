#!/usr/bin/env node
// Local CLI for the Tripo Studio workflow. Run `node src/cli.mjs help` for usage.
import fs from 'node:fs';
import path from 'node:path';
import { TripoClient, SessionExpiredError } from './tripo.mjs';
import { WORK_DIR, MODEL_VERSIONS, DEFAULT_SETTINGS } from './config.mjs';

const client = new TripoClient({ debug: process.argv.includes('--debug') });

// ---------- arg parsing ----------
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

// ---------- helpers ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STATUS_DONE = new Set(['success', 'succeed', 'succeeded', 'completed', 'complete']);
const STATUS_FAIL = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'banned', 'expired', 'timeout', 'rejected']);

function pick(obj, ...keys) {
  for (const k of keys) {
    const v = k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), obj);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function taskInfoFromProgress(data, id) {
  let t = data?.[id] ?? data?.tasks?.[id] ?? data?.result?.[id] ?? data;
  if (Array.isArray(t)) t = t.find(x => (x.id || x.task_id) === id) || t[0];
  if (t && typeof t === 'object' && t.data && !t.status && !t.task_status) t = t.data;
  const status = String(pick(t, 'status', 'task_status', 'state') ?? '').toLowerCase();
  const progress = Number(pick(t, 'progress', 'percent', 'percentage') ?? 0);
  return { status, progress: Number.isFinite(progress) ? progress : 0, raw: t };
}

function deepFindUrls(obj, exts) {
  const urls = new Set();
  const walk = v => {
    if (typeof v === 'string') { if (/^https?:\/\//.test(v)) urls.add(v); return; }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k]);
  };
  walk(obj);
  return [...urls].filter(u => exts.some(e => u.toLowerCase().split('?')[0].endsWith(e)));
}

function settingsFromFlags(flags) {
  const s = {};
  if (flags.model) s.model_version = flags.model;
  if (flags['face-limit']) s.face_limit = Number(flags['face-limit']);
  if (flags['no-pbr']) s.pbr = false;
  if (flags['no-texture']) s.texture = false;
  if (flags.quad) s.quad = true;
  if (flags.parts) s.generate_parts = true;
  if (flags['smart-poly']) s.smart_poly = true;
  if (flags['geometry-quality']) s.geometry_quality = flags['geometry-quality'];
  if (flags['texture-quality']) s.texture_quality = flags['texture-quality'];
  if (flags['texture-alignment']) s.texture_alignment = flags['texture-alignment'];
  if (flags.negative) s.negative_prompt = flags.negative;
  if (flags['image-autofix']) s.enable_image_autofix = true;
  if (flags.seed) s.seed = Number(flags.seed);
  if (flags['gen-model']) s.gen_image_model_version = flags['gen-model'];
  return s;
}

function taskIdOf(data) {
  // Progress / export endpoints key on the OPERATOR id, not the project id.
  return pick(data, 'operator_id', 'task_id', 'id', 'data.operator_id', 'data.task_id', 'data.id');
}

// Resolve either a project id or an operator id to { projectId, operatorId, detail? }.
async function resolveIds(id) {
  // Case 1: id is already a project id.
  try {
    const detail = await client.projectDetail(id);
    if (detail && detail.id) {
      return { projectId: detail.id, operatorId: detail.operator?.operator_id || detail.operator_id || null, detail };
    }
  } catch { /* not a project id — try operator id */ }
  // Case 2: id is an operator id — find the owning project in the asset list.
  const hit = await client.findProjectByOperator(id);
  if (hit) return { projectId: hit.id, operatorId: hit.operator?.operator_id || hit.operator_id || id, detail: hit };
  throw new Error('Cannot resolve id ' + id + ' to a Tripo project (not found in project detail or asset list).');
}

async function waitForTask(id, { timeoutSec = 600, label = 'task' } = {}) {
  const t0 = Date.now();
  let last = '';
  for (;;) {
    let info;
    try {
      info = taskInfoFromProgress(await client.progress([id]), id);
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      console.error('  (progress check error:', e.message, ')');
      info = { status: '', progress: 0 };
    }
    const line = `${info.status || '?'} ${Math.round(info.progress)}%`;
    if (line !== last) { console.log(`  [${label}] ${line}`); last = line; }
    if (STATUS_DONE.has(info.status) || info.progress >= 100) return info;
    if (STATUS_FAIL.has(info.status)) {
      const err = new Error(`${label} ${id} failed: ${JSON.stringify(info.raw).slice(0, 500)}`);
      err.info = info; throw err;
    }
    if ((Date.now() - t0) / 1000 > timeoutSec) throw new Error(`${label} ${id} timed out after ${timeoutSec}s`);
    await sleep(3000);
  }
}

async function downloadUrl(url, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outFile, buf);
  console.log('Saved', outFile, `(${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
  return outFile;
}

// Ask the project detail for result model URLs and download the first one.
async function fetchModelResult(id, outFile, { format = 'gltf' } = {}) {
  const { projectId, detail } = await resolveIds(id);
  const exts = format === 'gltf' ? ['.gltf', '.glb'] : ['.' + format];
  const urls = deepFindUrls(detail, exts);
  if (!urls.length) {
    console.error('No result URL found in project detail (project ' + projectId + '). Raw keys:', Object.keys(detail || {}).join(', '));
    console.error(JSON.stringify(detail).slice(0, 1200));
    return null;
  }
  // Prefer the main model file (not thumbnails/renders).
  const main = urls.find(u => /model|result|mesh|pbr|\.glb|\.gltf|\.fbx|\.obj|\.stl|\.usdz|\.3mf/i.test(u)) || urls[0];
  console.log('Result URL:', main.split('?')[0]);
  if (outFile) await downloadUrl(main, outFile);
  return main;
}

// ---------- commands ----------
const commands = {
  async help() {
    console.log(`Tripo Studio local workflow CLI

  node src/cli.mjs login                     Show how to (re)capture the browser session
  node src/cli.mjs profile                   Account profile
  node src/cli.mjs quota                     Credits / quota
  node src/cli.mjs assets [--size 20]        List your assets
  node src/cli.mjs models                    List known model versions
  node src/cli.mjs t2m --prompt "..." [opts] Text → 3D
  node src/cli.mjs i2m --image x.png [opts]  Image → 3D
  node src/cli.mjs status <id>               One progress check
  node src/cli.mjs wait <id> [--timeout 600] Wait until the task finishes
  node src/cli.mjs result <id> [--format gltf] [--out file]   Download the finished model
  node src/cli.mjs export <id> --format glb|gltf|fbx|obj|stl|usdz|3mf [--out file]
  node src/cli.mjs history <id>              Task history / versions

Options for t2m / i2m:
  --model <version>            default ${DEFAULT_SETTINGS.model_version}
  --face-limit <n>             default ${DEFAULT_SETTINGS.face_limit}
  --no-pbr / --no-texture / --quad / --parts / --smart-poly
  --geometry-quality detailed|standard
  --texture-quality detailed|standard
  --texture-alignment original_image|geometry
  --negative "..."
  --image-autofix / --seed <n>
  --wait                       Wait for completion and download the result
  --out <file>                 Output file when used with --wait (default ${WORK_DIR}\\<id>.glb)

Session: captured browser session at ~/.tripo-workflow/session.json
`);
  },

  async login() {
    console.log('1) Launch the debug Edge window:  powershell -ExecutionPolicy Bypass -File scripts/debug-edge.ps1');
    console.log('   (or manually: msedge --remote-debugging-port=9333 --user-data-dir=<dedicated profile> https://studio.tripo3d.com/)');
    console.log('2) Log in to https://studio.tripo3d.com in that window.');
    console.log('3) Run: node scripts/live-sync.mjs --watch   (keeps the local session file in sync; one-shot: node scripts/capture-session.mjs)');
    console.log('4) Then retry your command.');
  },

  async profile() { console.log(JSON.stringify(await client.profile(), null, 2)); },
  async quota() { console.log(JSON.stringify(await client.quota(), null, 2)); },
  async assets(flags) { console.log(JSON.stringify(await client.assets({ size: Number(flags.size || 20), offset: Number(flags.offset || 0) }), null, 2)); },
  async models() { console.log(MODEL_VERSIONS.join('\n')); },

  async t2m(flags) {
    const prompt = flags.prompt || flags._.slice(2).join(' ');
    if (!prompt) throw new Error('--prompt is required');
    const data = await client.textToModel({ prompt, ...settingsFromFlags(flags) });
    const op = taskIdOf(data);
    const projectId = pick(data, 'project_id', 'data.project_id');
    console.log('Submitted. operator id =', op, '| project id =', projectId, op ? '' : '\nraw: ' + JSON.stringify(data).slice(0, 500));
    if (flags.wait && op) await commands._finish(projectId || op, flags);
    else if (op) console.log('Check: node src/cli.mjs status ' + op);
  },

  async i2m(flags) {
    if (!flags.image) throw new Error('--image is required');
    const file = path.resolve(flags.image);
    console.log('Uploading reference image', file, '...');
    const up = await client.uploadReferenceImage(file);
    console.log('Uploaded:', up.bucket, up.key, '| audit =', up.image_audit_result);
    if (String(up.image_audit_result).toLowerCase() !== 'pass') throw new Error('Image audit did not pass: ' + JSON.stringify(up.auditRaw).slice(0, 300));
    const data = await client.imageToModel({ image: { bucket: up.bucket, key: up.key }, ...settingsFromFlags(flags) });
    const op = taskIdOf(data);
    const projectId = pick(data, 'project_id', 'data.project_id');
    console.log('Submitted. operator id =', op, '| project id =', projectId, op ? '' : '\nraw: ' + JSON.stringify(data).slice(0, 500));
    if (flags.wait && op) await commands._finish(projectId || op, flags);
    else if (op) console.log('Check: node src/cli.mjs status ' + op);
  },

  async status(flags) {
    const id = flags._[1]; if (!id) throw new Error('usage: status <taskId>');
    console.log(JSON.stringify(await client.progress([id]), null, 2));
  },

  async wait(flags) {
    const id = flags._[1]; if (!id) throw new Error('usage: wait <taskId>');
    const info = await waitForTask(id, { timeoutSec: Number(flags.timeout || 600) });
    console.log('Done:', info.status, info.progress + '%');
    if (flags.out || flags.result) {
      const out = flags.out && flags.out !== true ? path.resolve(flags.out) : path.join(WORK_DIR, id + '.glb');
      await fetchModelResult(id, out, { format: (flags.format || 'glb').toLowerCase() });
    }
  },

  async _finish(id, flags) {
    await waitForTask(id, { timeoutSec: Number(flags.timeout || 600) });
    const out = flags.out && flags.out !== true ? path.resolve(flags.out) : path.join(WORK_DIR, id + '.glb');
    const { projectId, detail } = await resolveIds(id);
    const urls = deepFindUrls(detail, ['.glb', '.gltf']);
    if (!urls.length) throw new Error('No glb/gltf URL in project detail for ' + projectId);
    const main = urls.find(u => /model|result|mesh|pbr/i.test(u)) || urls[0];
    console.log('Result URL:', main.split('?')[0]);
    await downloadUrl(main, out);
  },

  async result(flags) {
    const id = flags._[1]; if (!id) throw new Error('usage: result <taskId> [--out file]');
    const out = flags.out && flags.out !== true ? path.resolve(flags.out) : path.join(WORK_DIR, id + '.glb');
    await fetchModelResult(id, out, { format: (flags.format || 'glb').toLowerCase() });
  },

  async history(flags) {
    const id = flags._[1]; if (!id) throw new Error('usage: history <taskId>');
    console.log(JSON.stringify(await client.history(id), null, 2));
  },

  async export(flags) {
    const id = flags._[1]; if (!id) throw new Error('usage: export <taskId> --format glb [--out file]');
    const format = (flags.format || 'glb').toLowerCase();
    const { projectId, operatorId } = await resolveIds(id);
    console.log('Requesting export', projectId, '→', format, '...');
    const data = await client.export({ project_id: projectId, operator_id: operatorId, name: (flags.name || projectId), format: format === 'glb' ? 'gltf' : format });
    console.log('Export response:', JSON.stringify(data).slice(0, 600));
    const direct = deepFindUrls(data, ['.' + format, '.zip', '.glb', '.gltf'])[0];
    if (direct) {
      const out = flags.out && flags.out !== true ? path.resolve(flags.out) : path.join(WORK_DIR, id + '.' + format);
      await downloadUrl(direct, out);
      return;
    }
    const opId = taskIdOf(data);
    if (!opId) throw new Error('No operator id / url in export response');
    console.log('Waiting for export operator', opId, '...');
    try { await waitForTask(opId, { timeoutSec: Number(flags.timeout || 600), label: 'export' }); } catch (e) { console.error('  wait warning:', e.message); }
    const dl = await client.downloadWithName(id + '.' + format, opId);
    console.log('download_with_name:', JSON.stringify(dl).slice(0, 500));
    const url = typeof dl === 'string' ? dl : (dl?.model_url || deepFindUrls(dl, ['.' + format, '.zip', '.glb', '.gltf'])[0]);
    if (!url) throw new Error('No download url in response: ' + JSON.stringify(dl).slice(0, 300));
    const out = flags.out && flags.out !== true ? path.resolve(flags.out) : path.join(WORK_DIR, id + '.' + format);
    await downloadUrl(url, out);
  },

};

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flags = parseArgs(rest);
flags._.unshift(cmd);
if (!commands[cmd]) { console.error('Unknown command:', cmd); await commands.help(); process.exit(1); }
try {
  await commands[cmd](flags);
} catch (e) {
  if (e instanceof SessionExpiredError) {
    console.error('\n⚠ ' + e.message + '\n');
  } else {
    console.error('\n✖ ' + e.message);
  }
  process.exit(1);
}
