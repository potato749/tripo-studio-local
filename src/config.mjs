// Shared constants for the local Tripo Studio workflow.
import path from 'node:path';
import os from 'node:os';

export const API_BASE = process.env.TRIPO_API_BASE || 'https://api-cn.tripo3d.com';
export const AUTH_BASE = process.env.TRIPO_AUTH_BASE || 'https://auth-cn.tripo3d.com';
export const STUDIO_ORIGIN = 'https://studio.tripo3d.com';
export const APP_VERSION = process.env.TRIPO_APP_VERSION || '1.0.0';

// Where the captured browser session (JWT + cookie) is stored. Keep it OUT of any repo you share.
export const DATA_DIR = process.env.TRIPO_DATA_DIR || path.join(os.homedir(), '.tripo-workflow');
export const SESSION_FILE = process.env.TRIPO_SESSION_FILE || path.join(DATA_DIR, 'session.json');
export const WORK_DIR = process.env.TRIPO_WORK_DIR || path.join(process.cwd(), 'tripo-out');

// Defaults mirroring the Studio web app's "Hht" settings object.
export const DEFAULT_SETTINGS = {
  enable_image_autofix: false,
  face_limit: 2000000,
  generate_parts: false,
  geometry_quality: 'detailed',
  model_version: 'v3.1-20260211',
  negative_prompt: '',
  pbr: true,
  quad: false,
  smart_poly: false,
  texture: true,
  texture_alignment: 'original_image',
  texture_quality: 'detailed',
};

export const MODEL_VERSIONS = [
  'v2.5-20250123',
  'v3.0-20250812',
  'v3.1-20260211',
  'v3.5-20261108',
  'Nexus-v1.0-20260214',
  'Nexus-v2.0-20260801',
  'Tripo P 1.0',
  'Tripo P 2.0',
];

export const EXPORT_FORMATS = ['gltf', 'fbx', 'obj', 'stl', 'usdz', '3mf'];
