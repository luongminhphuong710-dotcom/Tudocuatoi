// Sign up, sign in, sign out, and "who am I".
import { json, fail, wrap, body, clean, readJSON, writeJSON, removeBlob, newId, emailKey, hashPassword, checkPassword,
  sessionCookie, clearCookie, userPath, publicUser, currentUser, getSettings, resetReqPath, resetTokPath } from './_lib.js';
import crypto from 'node:crypto';

const sameCode = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function userByEmail(email) {
  const idx = await readJSON(`auth/email/${emailKey(email)}.json`);
  return idx ? await readJSON(userPath(idx.id)) : null;
}
function setPassword(u, pw) { Object.assign(u, hashPassword(pw)); u.pwv = (u.pwv || 0) + 1; u.pwChangedAt = Date.now(); }

const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

export const GET = wrap(async request => {
  const u = await currentUser(request);
  const s = await getSettings();
  if (u && (!u.lastSeen || Date.now() - u.lastSeen > 6 * 3600e3)) { u.lastSeen = Date.now(); await writeJSON(userPath(u.id), u); }
  return json({ user: publicUser(u), settings: { communityOpen: s.communityOpen, requireApproval: s.requireApproval } });
});

export const POST = wrap(async request => {
  const b = await body(request, 20000);
  const a = b.a;

  if (a === 'logout') return json({ ok: true }, 200, { 'set-cookie': clearCookie });

  if (a === 'signup') {
    const email = clean(b.email, 120).toLowerCase(), name = clean(b.name, 60), pw = String(b.password || '');
    if (!emailOk(email)) return fail('Email chưa đúng.');
    if (name.length < 2) return fail('Nhập tên của bạn nhé.');
    if (pw.length < 8) return fail('Mật khẩu cần ít nhất 8 ký tự.');
    const idx = `auth/email/${emailKey(email)}.json`;
    if (await readJSON(idx)) return fail('Email này đã có tài khoản. Hãy đăng nhập.', 409);
    const s = await getSettings();
    // The first person who enters the setup code becomes the admin.
    let role = 'user', status = s.requireApproval ? 'pending' : 'approved';
    const code = clean(b.setupCode, 64);
    if (code && process.env.ADMIN_SETUP_CODE && code === process.env.ADMIN_SETUP_CODE) {
      const claimed = await readJSON('config/admin-claimed.json');
      if (claimed) return fail('Mã quản trị đã được dùng rồi.', 403);
      role = 'admin'; status = 'approved';
    } else if (code) return fail('Mã quản trị không đúng.', 403);
    const id = newId();
    const { salt, hash } = hashPassword(pw);
    const u = { id, email, name, role, status, salt, hash, created: Date.now(), lastSeen: Date.now() };
    await writeJSON(userPath(id), u);
    await writeJSON(idx, { id });
    if (role === 'admin') await writeJSON('config/admin-claimed.json', { id, at: Date.now() });
    return json({ user: publicUser(u) }, 200, { 'set-cookie': sessionCookie(id, 0) });
  }

  if (a === 'login') {
    const email = clean(b.email, 120).toLowerCase(), pw = String(b.password || '');
    const idx = await readJSON(`auth/email/${emailKey(email)}.json`);
    const u = idx && await readJSON(userPath(idx.id));
    if (!u || !checkPassword(pw, u.salt, u.hash)) return fail('Email hoặc mật khẩu chưa đúng.', 401);
    if (u.status === 'blocked') return fail('Tài khoản này đã bị khoá. Liên hệ quản trị viên nhé.', 403);
    if (u.status === 'deleted') return fail('Tài khoản này không còn hoạt động.', 403);
    u.lastSeen = Date.now(); await writeJSON(userPath(u.id), u);
    return json({ user: publicUser(u) }, 200, { 'set-cookie': sessionCookie(u.id, u.pwv || 0) });
  }

  // "Quên mật khẩu": leave a request for the admins. Same answer whether or not the email exists.
  if (a === 'forgot') {
    const email = clean(b.email, 120).toLowerCase();
    if (!emailOk(email)) return fail('Email chưa đúng.');
    const u = await userByEmail(email);
    if (u && u.status !== 'deleted') {
      const old = await readJSON(resetReqPath(u.id));
      if (!old || old.status !== 'open' || Date.now() - old.at > 10 * 60e3)
        await writeJSON(resetReqPath(u.id), { uid: u.id, name: u.name, email: u.email, contact: clean(b.contact, 120), note: clean(b.note, 200), at: Date.now(), status: 'open' });
    }
    return json({ ok: true });
  }

  // Set a new password with a link an admin created.
  if (a === 'reset') {
    const token = clean(b.token, 100), pw = String(b.password || '');
    if (pw.length < 8) return fail('Mật khẩu mới cần ít nhất 8 ký tự.');
    const t = token && await readJSON(resetTokPath(token));
    if (!t || t.exp < Date.now()) return fail('Link đặt lại đã hết hạn hoặc đã dùng rồi. Gửi yêu cầu mới nhé.', 410);
    const u = await readJSON(userPath(t.uid));
    if (!u || u.status === 'deleted') return fail('Tài khoản không còn hoạt động.', 404);
    setPassword(u, pw); u.lastSeen = Date.now();
    await writeJSON(userPath(u.id), u);
    await removeBlob(resetTokPath(token));
    const req = await readJSON(resetReqPath(u.id));
    if (req) await writeJSON(resetReqPath(u.id), { ...req, status: 'done', doneAt: Date.now() });
    return json({ user: publicUser(u) }, 200, { 'set-cookie': sessionCookie(u.id, u.pwv) });
  }

  // Admin who forgot their password: the admin code from the server settings proves who they are.
  if (a === 'adminRecover') {
    const email = clean(b.email, 120).toLowerCase(), code = clean(b.code, 64), pw = String(b.password || '');
    if (pw.length < 8) return fail('Mật khẩu mới cần ít nhất 8 ký tự.');
    const u = await userByEmail(email);
    if (!process.env.ADMIN_SETUP_CODE || !u || u.role !== 'admin' || !sameCode(code, process.env.ADMIN_SETUP_CODE))
      return fail('Email quản trị hoặc mã quản trị chưa đúng.', 403);
    setPassword(u, pw); u.status = 'approved'; u.lastSeen = Date.now();
    await writeJSON(userPath(u.id), u);
    return json({ user: publicUser(u) }, 200, { 'set-cookie': sessionCookie(u.id, u.pwv) });
  }

  if (a === 'profile') {
    const u = await currentUser(request);
    if (!u) return fail('Bạn cần đăng nhập.', 401);
    if (b.name) u.name = clean(b.name, 60);
    if (b.newPassword) {
      if (!checkPassword(String(b.password || ''), u.salt, u.hash)) return fail('Mật khẩu hiện tại chưa đúng.', 401);
      if (String(b.newPassword).length < 8) return fail('Mật khẩu mới cần ít nhất 8 ký tự.');
      setPassword(u, String(b.newPassword));
    }
    await writeJSON(userPath(u.id), u);
    return json({ user: publicUser(u) }, 200, b.newPassword ? { 'set-cookie': sessionCookie(u.id, u.pwv) } : {});
  }
  return fail('Yêu cầu không hợp lệ.');
});
