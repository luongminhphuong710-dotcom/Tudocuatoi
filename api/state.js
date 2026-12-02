// Each person's wardrobe: items, outfits, diary, inspiration boards, doll profile.
import { json, fail, wrap, body, readJSON, writeJSON, requireApproved } from './_lib.js';

const KINDS = new Set(['item', 'look', 'ootd', 'inspo', 'profile']);
const statePath = uid => `data/${uid}/state.json`;

export const GET = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const s = await readJSON(statePath(user.id)) || { docs: {} };
  return json({ docs: Object.values(s.docs || {}) });
});

export const POST = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const b = await body(request, 260000);
  const s = await readJSON(statePath(user.id)) || { docs: {} };
  s.docs = s.docs || {};
  if (b.op === 'put') {
    const d = b.doc;
    if (!d || typeof d !== 'object' || !/^[\w-]{1,60}$/.test(String(d.id || '')) || !KINDS.has(d.kind)) return fail('Dữ liệu không hợp lệ.');
    if (!s.docs[d.id] && Object.keys(s.docs).length >= 5000) return fail('Tủ đồ đã đạt giới hạn 5.000 mục.', 413);
    s.docs[d.id] = d;
  } else if (b.op === 'del') {
    delete s.docs[String(b.id || '')];
  } else return fail('Yêu cầu không hợp lệ.');
  s.updated = Date.now();
  await writeJSON(statePath(user.id), s);
  return json({ ok: true });
});
