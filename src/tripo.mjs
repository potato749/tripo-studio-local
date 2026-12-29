// Minimal Tripo Studio API client (no external dependencies, Node 18+ global fetch).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { API_BASE, STUDIO_ORIGIN, DEFAULT_SETTINGS, APP_VERSION } from './config.mjs';
import { getJwt, loadSession, refreshJwt, SessionExpiredError } from './session.mjs';

export class TripoApiError extends Error {
  constructor(status, code, message, body) {
    super(`Tripo API error ${status}${code ? ' code=' + code : ''}: ${message}`);
    this.name = 'TripoApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class TripoClient {
  constructor(opts = {}) {
    this.base = opts.base || API_BASE;
    this.debug = !!opts.debug;
  }

  async _headers() {
    const jwt = await getJwt();
    const session = loadSession();
    return {
      'Authorization': 'Bearer ' + jwt,
      'Content-Type': 'application/json',
      'Origin': STUDIO_ORIGIN,
      'Referer': STUDIO_ORIGIN + '/',
      'x-tripo-device-id': session.deviceId || crypto.randomUUID(),
      'x-tripo-start': String(Math.round(performance.now())),
      'x-tripo-app-version': APP_VERSION,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
    };
  }

  // Low-level JSON request against api-cn.tripo3d.com. Returns the `data` field of the envelope.
  async request(method, urlPath, body, { retryOn401 = true } = {}) {
    const doFetch = async () => {
      const headers = await this._headers();
      const res = await fetch(this.base + urlPath, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { res, text, json };
    };

    let { res, text, json } = await doFetch();
    if (res.status === 401 && retryOn401) {
      // Try to refresh the JWT from the stored cookie once, then retry.
      const session = loadSession();
      await refreshJwt(session);
      ({ res, text, json } = await doFetch());
    }
    if (!res.ok || !json || (json.code !== undefined && json.code !== 0 && json.code !== 200)) {
      const code = json?.code;
      const msg = json?.message || text.slice(0, 300);
      throw new TripoApiError(res.status, code, msg, json ?? text);
    }
    if (this.debug) console.error('[tripo]', method, urlPath, res.status);
    return json.data !== undefined ? json.data : json;
  }

  get(urlPath) { return this.request('GET', urlPath); }
  post(urlPath, body) { return this.request('POST', urlPath, body ?? {}); }

  // ---- account ----
  profile() { return this.get('/v2/studio/user/profile/detail'); }
  quota() { return this.post('/v2/studio/operation/quota', {}); }
  assets({ assetType = 'mine', offset = 0, size = 20, type = 'all' } = {}) {
    return this.get(`/v2/studio/assets/v2?asset_type=${assetType}&offset=${offset}&size=${size}&type=${type}`);
  }

  // ---- generation ----
  textToModel({ prompt, ...overrides }) {
    if (!prompt || !prompt.trim()) throw new Error('prompt is required');
    return this.post('/v2/studio/operation/text_to_model', {
      ...DEFAULT_SETTINGS,
      ...overrides,
      prompt,
      gen_image_model_version: overrides.gen_image_model_version || 'FLUX_1_dev',
      sketch_to_render: false,
      t_pose: false,
    });
  }

  imageToModel({ image, ...overrides }) {
    if (!image || !image.bucket || !image.key) throw new Error('image {bucket,key} is required');
    return this.post('/v2/studio/operation/image_to_model', { ...DEFAULT_SETTINGS, ...overrides, image });
  }

  multiviewToModel({ images, ...overrides }) {
    return this.post('/v2/studio/operation/multiview_to_model', { ...DEFAULT_SETTINGS, ...overrides, images });
  }

  progress(ids) { return this.post('/v2/studio/progress', { ids: Array.isArray(ids) ? ids : [ids] }); }
  projectDetail(id) { return this.get('/v2/studio/project/detail/v3/' + encodeURIComponent(id)); }
  history(id) { return this.get('/v2/studio/project/history/' + encodeURIComponent(id)); }
  freeRetry(id) { return this.post('/v2/studio/operation/free-retry/' + encodeURIComponent(id), {}); }

  // The project detail endpoint takes the PROJECT id, while generation / export progress
  // endpoints take the OPERATOR id. Look the project up in the asset list when we only have
  // an operator id (e.g. after a page reload).
  async findProjectByOperator(operatorId, { maxPages = 10, pageSize = 50 } = {}) {
    for (let page = 0; page < maxPages; page++) {
      const data = await this.assets({ size: pageSize, offset: page * pageSize });
      const projects = data?.projects || [];
      const hit = projects.find(p => p.id === operatorId || p.operator === operatorId || p.operator?.operator_id === operatorId);
      if (hit) return hit;
      if (projects.length < pageSize) break;
    }
    return null;
  }

  // ---- export / download ----
  // NOTE: export needs the project id, the operator id and a display `name`; a bare `id`
  // is rejected with code 1004 ("field name is not set").
  export(body) {
    return this.post('/v2/studio/operation/export', {
      animate_in_place: false,
      animations: [],
      bake_animation_frame: 0,
      enable_bake_animation: false,
      fbx_preset: 'blender',
      format: 'gltf',
      model_version: 'default',
      pack_uv: false,
      pivot_to_center_bottom: false,
      texture_packaging: 'embedded',
      texture_size: 2048,
      with_animation: true,
      is_owner: true,
      ...body,
    });
  }
  downloadWithName(file_name, operator_id) {
    return this.post('/v2/studio/operation/download_with_name', { file_name, operator_id });
  }

  // ---- reference image upload (STS + S3 PutObject + audit) ----
  async uploadReferenceImage(filePath) {
    const buf = fs.readFileSync(filePath);
    const ext = (path.extname(filePath).slice(1) || 'png').toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext] || 'application/octet-stream';
    const sts = await this.post('/v2/studio/storage/temporary_token', { client: 'baidu', format: ext });
    const { sts_ak, sts_sk, session_token, host, resource_bucket, resource_uri } = sts;
    if (!sts_ak || !host || !resource_bucket || !resource_uri) throw new Error('Unexpected temporary_token response: ' + JSON.stringify(sts).slice(0, 300));
    await s3PutObject({ accessKey: sts_ak, secretKey: sts_sk, sessionToken: session_token, host, bucket: resource_bucket, key: resource_uri, body: buf, contentType: mime });
    const audit = await this.post('/v2/studio/audit/image', { image: { bucket: resource_bucket, key: resource_uri } });
    const result = typeof audit === 'string' ? audit : (audit?.image_audit_result || audit?.result || audit?.audit_result || 'pass');
    return { bucket: resource_bucket, key: resource_uri, image_audit_result: result, auditRaw: audit };
  }
}

// ---- AWS SigV4 PutObject (single PUT) ----
function sha256hex(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function hmac(key, data) { return crypto.createHmac('sha256', key).update(data).digest(); }

async function s3PutObject({ accessKey, secretKey, sessionToken, host, bucket, key, body, contentType, region = 'bj' }) {
  const payloadHash = sha256hex(body);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;

  const attempt = async (hostHeader, canonicalUri) => {
    const canonicalHeaders = `host:${hostHeader}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\nx-amz-security-token:${sessionToken}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date;x-amz-security-token';
    const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
    const kDate = hmac('AWS4' + secretKey, date);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    const res = await fetch(`https://${hostHeader}${canonicalUri}`, {
      method: 'PUT',
      headers: {
        'Host': hostHeader,
        'Content-Type': contentType,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        'x-amz-security-token': sessionToken,
        'Authorization': authorization,
      },
      body,
    });
    return { res, text: await res.text() };
  };

  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  // 1) virtual-hosted style: <bucket>.<host>/<key>
  let r = await attempt(`${bucket}.${host}`, '/' + encodedKey);
  if (r.res.ok) return r.text;
  // 2) path style fallback: <host>/<bucket>/<key>
  const r2 = await attempt(host, `/${bucket}/` + encodedKey);
  if (r2.res.ok) return r2.text;
  throw new Error(`S3 upload failed: virtual-hosted ${r.res.status} ${r.text.slice(0, 200)} | path-style ${r2.res.status} ${r2.text.slice(0, 200)}`);
}

export { SessionExpiredError };
