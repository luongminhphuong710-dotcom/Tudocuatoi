// Claude through Vercel AI Gateway (authenticated with the deployment's OIDC token, no API key stored).
import { getVercelOidcToken } from '@vercel/oidc';
import { json, fail, wrap, body, readJSON, writeJSON, requireApproved } from './_lib.js';

const MODELS = { quick: 'anthropic/claude-haiku-5.5', default: 'anthropic/claude-sonnet-5' };
const DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 150);

export const POST = wrap(async request => {
  const { user, error } = await requireApproved(request);
  if (error) return error;
  const b = await body(request, 4_200_000);
  const prompt = String(b.prompt || '').slice(0, 120000);
  if (!prompt) return fail('Thiếu nội dung.');
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 5).filter(u => typeof u === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(u));

  const day = new Date().toISOString().slice(0, 10);
  const usagePath = `usage/${user.id}/${day}.json`;
  const usage = await readJSON(usagePath) || { n: 0 };
  if (usage.n >= DAILY_LIMIT) return fail('Hôm nay bạn đã dùng hết lượt AI. Mai quay lại nhé.', 429);
  usage.n++; await writeJSON(usagePath, usage);

  let token = process.env.AI_GATEWAY_API_KEY;
  if (!token) { try { token = await getVercelOidcToken(); } catch { token = request.headers.get('x-vercel-oidc-token'); } }
  if (!token) return fail('AI chưa được cấu hình trên máy chủ.', 503);

  const content = [{ type: 'text', text: prompt }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))];
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODELS[b.tier] || MODELS.default, max_tokens: 4000,
      messages: [{ role: 'system', content: 'Bạn là trợ lý thời trang trong app "Tủ đồ của tôi". Trả lời bằng tiếng Việt. Khi được yêu cầu JSON, chỉ trả về JSON hợp lệ, không thêm chữ nào khác.' },
        { role: 'user', content }] }),
    signal: AbortSignal.timeout(110000)
  });
  if (!r.ok) {
    console.error('gateway', r.status, (await r.text()).slice(0, 500));
    return fail(r.status === 429 ? 'AI đang bận, thử lại sau ít phút nhé.' : 'AI chưa trả lời được, thử lại sau nhé.', r.status === 429 ? 429 : 502);
  }
  const d = await r.json();
  const text = d?.choices?.[0]?.message?.content;
  return json({ text: typeof text === 'string' ? text : Array.isArray(text) ? text.map(p => p.text || '').join('') : '' });
});
