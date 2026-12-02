// Admin: accounts, community switch, post moderation.
import { json, fail, wrap, body, clean, readJSON, writeJSON, listAll, userPath, publicUser, requireAdmin, getSettings, DEFAULT_SETTINGS, resetReqPath, makeResetLink } from './_lib.js';
import { allPosts } from './posts.js';

async function allUsers() {
  const blobs = await listAll('auth/users/', 5000);
  const us = await Promise.all(blobs.map(b => readJSON(b.pathname).catch(() => null)));
  return us.filter(u => u && u.status !== 'deleted').sort((a, b) => (b.created || 0) - (a.created || 0));
}

export const GET = wrap(async request => {
  const { error } = await requireAdmin(request);
  if (error) return error;
  const a = new URL(request.url).searchParams.get('a') || 'overview';
  if (a === 'users') return json({ users: (await allUsers()).map(publicUser) });
  if (a === 'posts') return json({ posts: (await allPosts()).filter(p => p.status !== 'removed') });
  if (a === 'settings') return json({ settings: await getSettings() });
  if (a === 'resets') {
    const blobs = await listAll('resets/req-', 2000);
    const rs = (await Promise.all(blobs.map(b => readJSON(b.pathname).catch(() => null)))).filter(Boolean).sort((x, y) => y.at - x.at);
    return json({ resets: rs });
  }
  const [us, ps, s, rb] = await Promise.all([allUsers(), allPosts(), getSettings(), listAll('resets/req-', 2000)]);
  const rs = (await Promise.all(rb.map(b => readJSON(b.pathname).catch(() => null)))).filter(r => r && r.status === 'open');
  return json({ settings: s, counts: {
    users: us.length, pendingUsers: us.filter(u => u.status === 'pending').length, blocked: us.filter(u => u.status === 'blocked').length,
    posts: ps.filter(p => p.status !== 'removed').length, pendingPosts: ps.filter(p => p.status === 'pending').length, pendingResets: rs.length } });
});

export const POST = wrap(async request => {
  const { user: me, error } = await requireAdmin(request);
  if (error) return error;
  const b = await body(request, 20000);
  if (b.a === 'user') {
    const u = await readJSON(userPath(clean(b.id, 30)));
    if (!u) return fail('Không tìm thấy tài khoản.', 404);
    if (u.id === me.id && (b.status || b.role)) return fail('Bạn không thể tự đổi quyền hoặc khoá tài khoản của chính mình.');
    if (b.status) { if (!['approved', 'pending', 'blocked', 'rejected'].includes(b.status)) return fail('Trạng thái không hợp lệ.'); u.status = b.status; }
    if (b.role) { if (!['admin', 'user'].includes(b.role)) return fail('Vai trò không hợp lệ.'); u.role = b.role; if (b.role === 'admin') u.status = 'approved'; }
    u.reviewedBy = me.id; u.reviewedAt = Date.now();
    await writeJSON(userPath(u.id), u);
    return json({ user: publicUser(u) });
  }
  if (b.a === 'users-bulk') {
    const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 200);
    if (!['approved', 'rejected'].includes(b.status)) return fail('Trạng thái không hợp lệ.');
    for (const id of ids) { const u = await readJSON(userPath(clean(id, 30))); if (u && u.id !== me.id) { u.status = b.status; u.reviewedBy = me.id; u.reviewedAt = Date.now(); await writeJSON(userPath(u.id), u); } }
    return json({ ok: true });
  }
  if (b.a === 'post') {
    const p = await readJSON(`posts/${clean(b.id, 30)}.json`);
    if (!p) return fail('Không tìm thấy bài đăng.', 404);
    if (!['approved', 'rejected', 'removed', 'pending'].includes(b.status)) return fail('Trạng thái không hợp lệ.');
    p.status = b.status; p.note = clean(b.note, 200); p.reviewedBy = me.id; p.reviewedAt = Date.now();
    await writeJSON(`posts/${p.id}.json`, p);
    return json({ post: p });
  }
  if (b.a === 'reset-link') {
    const u = await readJSON(userPath(clean(b.id, 30)));
    if (!u) return fail('Không tìm thấy tài khoản.', 404);
    const link = await makeResetLink(request, u, me.id);
    const req = await readJSON(resetReqPath(u.id));
    if (req) await writeJSON(resetReqPath(u.id), { ...req, status: 'sent', sentAt: Date.now() });
    return json({ link, name: u.name, expiresInHours: 48 });
  }
  if (b.a === 'reset-dismiss') {
    const req = await readJSON(resetReqPath(clean(b.id, 30)));
    if (req) await writeJSON(resetReqPath(req.uid), { ...req, status: 'dismissed' });
    return json({ ok: true });
  }
  if (b.a === 'settings') {
    const s = await getSettings();
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (typeof b[k] === 'boolean') s[k] = b[k];
    await writeJSON('config/settings.json', s);
    return json({ settings: s });
  }
  return fail('Yêu cầu không hợp lệ.');
});
