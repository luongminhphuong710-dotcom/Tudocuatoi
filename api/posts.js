// Community: members post clothes they want to pass on; posts appear after admin approval.
import { json, fail, wrap, body, clean, readJSON, writeJSON, listAll, newId, requireApproved, getSettings } from './_lib.js';

const CONDS = ['Mới, còn tag', 'Như mới', 'Đã dùng, còn đẹp', 'Có lỗi nhỏ'];
const postPath = id => `posts/${id}.json`;
const view = (p, me) => ({ id: p.id, title: p.title, desc: p.desc, price: p.price, cond: p.cond, size: p.size, cat: p.cat, contact: p.contact,
  img: p.img, status: p.status, note: p.status === 'rejected' && p.uid === me ? p.note : undefined, author: p.authorName, mine: p.uid === me, created: p.created });

export async function allPosts() {
  const blobs = await listAll('posts/', 1000);
  const ps = await Promise.all(blobs.map(b => readJSON(b.pathname).catch(() => null)));
  return ps.filter(Boolean).sort((a, b) => (b.created || 0) - (a.created || 0));
}

export const GET = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const s = await getSettings();
  const scope = new URL(request.url).searchParams.get('scope') || 'feed';
  const ps = await allPosts();
  if (scope === 'mine') return json({ posts: ps.filter(p => p.uid === user.id && p.status !== 'removed').map(p => view(p, user.id)), communityOpen: s.communityOpen });
  if (!s.communityOpen && user.role !== 'admin') return json({ posts: [], communityOpen: false });
  return json({ posts: ps.filter(p => p.status === 'approved' || p.status === 'sold').map(p => view(p, user.id)), communityOpen: true });
});

export const POST = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const s = await getSettings();
  const b = await body(request, 20000);
  if (b.a === 'create') {
    if (!s.communityOpen && user.role !== 'admin') return fail('Cộng đồng chưa mở.', 403);
    const title = clean(b.title, 80), img = clean(b.img, 200);
    if (title.length < 2) return fail('Nhập tên món đồ nhé.');
    if (!/^s:img\/[\w-]+\/[\w-]+\.(png|jpg|webp)$/.test(img) || !img.startsWith(`s:img/${user.id}/`)) return fail('Thiếu ảnh món đồ.');
    const mine = (await allPosts()).filter(p => p.uid === user.id && p.status === 'pending');
    if (mine.length >= 20) return fail('Bạn đang có 20 bài chờ duyệt, đợi duyệt bớt rồi đăng tiếp nhé.', 429);
    const p = { id: newId(10), uid: user.id, authorName: user.name, title, img, desc: clean(b.desc, 600), price: clean(b.price, 40),
      cond: CONDS.includes(b.cond) ? b.cond : CONDS[1], size: clean(b.size, 20), cat: clean(b.cat, 20), contact: clean(b.contact, 120),
      status: s.postsNeedApproval && user.role !== 'admin' ? 'pending' : 'approved', created: Date.now() };
    await writeJSON(postPath(p.id), p);
    return json({ post: view(p, user.id) });
  }
  if (b.a === 'sold' || b.a === 'remove') {
    const p = await readJSON(postPath(clean(b.id, 30)));
    if (!p || p.uid !== user.id) return fail('Không tìm thấy bài đăng.', 404);
    p.status = b.a === 'sold' ? 'sold' : 'removed'; p.updated = Date.now();
    await writeJSON(postPath(p.id), p);
    return json({ ok: true });
  }
  return fail('Yêu cầu không hợp lệ.');
});
