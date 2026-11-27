/* /api/content —— 站点内容数据（KV 存储）
   GET 公开读取（没保存过则 404，前端回退到内置 content.js）
   POST 需管理 token，保存内容数据 */
import { json, requireAdmin, renewAdmin } from './_lib.js';

const CONTENT_KEY = 'content';

export async function onRequestGet({ env }) {
  const d = await env.BLOG_KV.get(CONTENT_KEY, 'json');
  if (!d) return json({ error: 'no content' }, 404);
  return json(d);
}

export async function onRequestPost({ request, env }) {
  const ok = await requireAdmin(request, env);
  if (!ok) return json({ error: 'unauthorized' }, 401);
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || !Array.isArray(body.articles)) {
      return json({ error: 'bad content' }, 400);
    }
    const token = (request.headers.get('x-admin-token') || '').trim();
    await renewAdmin(env, token); // 续期
    await env.BLOG_KV.put(CONTENT_KEY, JSON.stringify(body));
    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
