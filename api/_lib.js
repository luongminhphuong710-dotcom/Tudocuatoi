// Shared helpers for the API: JSON responses, sessions, users, private Blob storage.
import crypto from 'node:crypto';
import { put, get, del, list } from '@vercel/blob';

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
export const fail = (msg, status = 400) => json({ error: msg }, status);

/* ---------- private Blob as a small document store ---------- */
export async function readJSON(pathname) {
  try {
    const r = await get(pathname, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch (e) {
    if (String(e && e.message || e).toLowerCase().includes('not found')) return null;
    throw e;
  }
}
export async function writeJSON(pathname, data) {
  await put(pathname, JSON.stringify(data), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' });
}
export async function removeBlob(pathname) { try { await del(pathname); } catch { /* already gone */ } }
export async function listAll(prefix, max = 2000) {
  const out = []; let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}
export const putBinary = (pathname, body, contentType) =>
  put(pathname, body, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType });
export const getBinary = (pathname, ifNoneMatch) => get(pathname, { access: 'private', ifNoneMatch });

/* ---------- ids, passwords, sessions ---------- */
export const newId = (n = 12) => crypto.randomBytes(n).toString('base64url');
export const emailKey = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 40);
export function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') };
}
export function checkPassword(pw, salt, hash) {
  const h = crypto.scryptSync(String(pw), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return want.length === h.length && crypto.timingSafeEqual(h, want);
}
const SECRET = () => {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error('AUTH_SECRET is not set');
  return s;
};
const sign = v => crypto.createHmac('sha256', SECRET()).update(v).digest('base64url');
const MAX_AGE = 60 * 60 * 24 * 30;
export function sessionCookie(uid, pwv = 0) {
  const payload = Buffer.from(JSON.stringify({ uid, pwv, exp: Date.now() + MAX_AGE * 1000 })).toString('base64url');
  return `td=${payload}.${sign(payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}
export const clearCookie = 'td=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
function readSession(request) {
  const c = request.headers.get('cookie') || '';
  const m = c.match(/(?:^|;\s*)td=([^;]+)/);
  if (!m) return null;
  const [payload, sig] = m[1].split('.');
  if (!payload || !sig) return null;
  const good = sign(payload);
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return d.exp > Date.now() ? d : null;
  } catch { return null; }
}

/* ---------- users ---------- */
export const userPath = id => `auth/users/${id}.json`;
export const publicUser = u => u && ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, created: u.created, lastSeen: u.lastSeen || null });
export async function currentUser(request) {
  const s = readSession(request);
  if (!s) return null;
  const u = await readJSON(userPath(s.uid));
  // a password change bumps pwv, which signs out every older session
  return u && u.status !== 'deleted' && (s.pwv || 0) === (u.pwv || 0) ? u : null;
}
/** Returns the user if signed in and approved (or admin), else a Response to send back. */
export async function requireApproved(request) {
  const u = await currentUser(request);
  if (!u) return { error: fail('Bạn cần đăng nhập.', 401) };
  if (u.role !== 'admin' && u.status !== 'approved') return { error: fail('Tài khoản chưa được duyệt.', 403) };
  return { user: u };
}
export async function requireAdmin(request) {
  const u = await currentUser(request);
  if (!u) return { error: fail('Bạn cần đăng nhập.', 401) };
  if (u.role !== 'admin') return { error: fail('Chỉ quản trị viên mới dùng được.', 403) };
  return { user: u };
}

/* ---------- site settings ---------- */
export const DEFAULT_SETTINGS = { communityOpen: false, requireApproval: true, postsNeedApproval: true };
export async function getSettings() { return { ...DEFAULT_SETTINGS, ...(await readJSON('config/settings.json') || {}) }; }

export async function body(request, max = 300000) {
  const t = await request.text();
  if (t.length > max) throw Object.assign(new Error('too large'), { status: 413 });
  try { return t ? JSON.parse(t) : {}; } catch { throw Object.assign(new Error('bad json'), { status: 400 }); }
}
export const clean = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
export function wrap(fn) {
  return async request => {
    try { return await fn(request); }
    catch (e) {
      if (e && e.status) return fail(e.status === 413 ? 'Dữ liệu quá lớn.' : 'Dữ liệu không hợp lệ.', e.status);
      console.error(e);
      return fail('Máy chủ đang gặp lỗi, thử lại sau nhé.', 500);
    }
  };
}

/* ---------- password reset links (made by an admin, sent to the person by chat/Zalo) ---------- */
export const tokenHash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
export const resetReqPath = uid => `resets/req-${uid}.json`;
export const resetTokPath = t => `resets/tok-${tokenHash(t)}.json`;
export async function makeResetLink(request, u, byId) {
  const token = crypto.randomBytes(24).toString('base64url');
  await writeJSON(resetTokPath(token), { uid: u.id, exp: Date.now() + 48 * 3600e3, by: byId, at: Date.now() });
  const origin = new URL(request.url).origin;
  return `${origin}/?reset=${token}`;
}
