// Photos: upload (own folder), view (signed-in members), delete (own only).
import { json, fail, wrap, newId, putBinary, getBinary, removeBlob, requireApproved } from './_lib.js';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const pathOk = p => /^img\/[\w-]+\/[\w-]+\.(png|jpg|webp)$/.test(p);

export const GET = wrap(async request => {
  const { error } = await requireApproved(request);
  if (error) return error;
  const p = new URL(request.url).searchParams.get('p') || '';
  if (!pathOk(p)) return fail('Không tìm thấy ảnh.', 404);
  const r = await getBinary(p, request.headers.get('if-none-match') || undefined);
  if (!r) return fail('Không tìm thấy ảnh.', 404);
  if (r.statusCode === 304) return new Response(null, { status: 304, headers: { etag: r.blob.etag, 'cache-control': 'private, max-age=31536000, immutable' } });
  return new Response(r.stream, { headers: { 'content-type': r.blob.contentType || 'image/png', etag: r.blob.etag,
    'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
});

export const POST = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const type = (request.headers.get('content-type') || '').split(';')[0];
  if (!TYPES[type]) return fail('Chỉ nhận ảnh PNG, JPG hoặc WebP.');
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length || buf.length > 4 * 1024 * 1024) return fail('Ảnh quá lớn (tối đa 4MB).', 413);
  const p = `img/${user.id}/${newId(16)}.${TYPES[type]}`;
  await putBinary(p, buf, type);
  return json({ ref: 's:' + p });
});

export const DELETE = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const p = new URL(request.url).searchParams.get('p') || '';
  if (!pathOk(p) || !p.startsWith(`img/${user.id}/`)) return fail('Không xoá được ảnh này.', 403);
  await removeBlob(p);
  return json({ ok: true });
});
