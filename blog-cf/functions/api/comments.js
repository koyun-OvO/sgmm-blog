/* /api/comments —— 留言评论（KV 存储，全网共享）
   GET ?page=xxx 公开读取；POST 任何人可留言；DELETE 需管理 token */
import { json, requireAdmin, renewAdmin } from './_lib.js';

const PAGES_KEY = 'comments:pages';

async function readStore(env) {
  const d = await env.BLOG_KV.get(PAGES_KEY, 'json');
  return d && typeof d.pages === 'object' ? d : { pages: {} };
}
async function writeStore(env, store) {
  await env.BLOG_KV.put(PAGES_KEY, JSON.stringify(store));
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const page = url.searchParams.get('page') || '';
  if (!page) return json({ error: 'no page' }, 400);
  const store = await readStore(env);
  const list = (store.pages[page] || []).slice().sort((a, b) => b.ts - a.ts);
  return json({ list });
}

export async function onRequestPost({ request, env }) {
  try {
    /* 限流：每个 IP 3 分钟最多 1 条（KV 记录，180 秒自动过期解禁） */
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const rlKey = 'rl:' + ip;
    if (await env.BLOG_KV.get(rlKey)) {
      return json({ error: 'rate_limited' }, 429);
    }
    const body = await request.json();
    const { page: p, name, text } = body;
    if (!p || typeof p !== 'string' || p.length > 60) return json({ error: 'bad page' }, 400);
    const n = String(name || '').trim().slice(0, 16) || '路过的猫猫';
    const t = String(text || '').trim().slice(0, 500);
    if (!t) return json({ error: 'empty text' }, 400);
    const store = await readStore(env);
    if (!store.pages[p]) store.pages[p] = [];
    store.pages[p].push({
      id: crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      name: n, text: t, ts: Date.now(),
    });
    await writeStore(env, store);
    await env.BLOG_KV.put(rlKey, '1', { expirationTtl: 180 });
    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!await requireAdmin(request, env)) return json({ error: 'unauthorized' }, 401);
  try {
    const body = await request.json();
    const { page: p, id } = body;
    if (!p || !id) return json({ error: 'bad params' }, 400);
    const store = await readStore(env);
    store.pages[p] = (store.pages[p] || []).filter((c) => c.id !== id);
    await writeStore(env, store);
    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
