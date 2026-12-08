/* /api/comments —— 留言评论（KV 存储，全网共享）
   GET ?page=xxx 公开读取；POST 任何人可留言；DELETE 需管理 token

   存储格式 v2：一条留言一个 key（comment:<page>:<ts>-<id>），
   彻底避免整存整取在并发下互相覆盖丢数据。
   旧格式（comments:pages 整包 JSON）由 migrate() 自动迁移：
   - 迁移 key 由原数据的 ts+id 决定（确定性），重复执行不会产生重复数据；
   - 旧整包 key 迁移成功后保留 7 天（自动过期），纯兜底，不参与读写。 */
import { json, requireAdmin, renewAdmin } from './_lib.js';

const OLD_KEY = 'comments:pages';
const MIG_FLAG = 'comments:migrated:v2';

/* 一次性迁移：旧整包 → 一条一 key（幂等，可安全并发） */
async function migrate(env) {
  try {
    if (await env.BLOG_KV.get(MIG_FLAG)) return;
    const old = await env.BLOG_KV.get(OLD_KEY, 'json');
    if (old && old.pages && typeof old.pages === 'object') {
      for (const [p, list] of Object.entries(old.pages)) {
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          if (!c || !c.id) continue;
          const ts = Number(c.ts) || 0;
          await env.BLOG_KV.put(
            'comment:' + p + ':' + ts + '-' + c.id,
            JSON.stringify({ id: c.id, name: c.name || '路过的猫猫', text: c.text || '', ts })
          );
        }
      }
      /* 旧数据完整保留 7 天后自动过期（只读兜底，不再参与读写） */
      await env.BLOG_KV.put(OLD_KEY, JSON.stringify(old), { expirationTtl: 7 * 86400 });
    }
    await env.BLOG_KV.put(MIG_FLAG, '1'); /* 永久标记，防止重复迁移 */
  } catch (e) { /* 迁移失败不阻塞读取，下次请求重试（幂等） */ }
}

/* 列出某页全部留言（新格式） */
async function listPage(env, p) {
  const out = [];
  let cursor;
  do {
    const r = await env.BLOG_KV.list({ prefix: 'comment:' + p + ':', cursor });
    for (const k of (r.keys || [])) {
      try {
        const v = await env.BLOG_KV.get(k.name, 'json');
        if (v && v.id) out.push(v);
      } catch (e) { /* 单条坏数据不影响整页 */ }
    }
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out;
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const page = url.searchParams.get('page') || '';
  if (!page) return json({ error: 'no page' }, 400);
  await migrate(env);
  const list = (await listPage(env, page)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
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
    const c = {
      id: crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      name: n, text: t, ts: Date.now(),
    };
    await env.BLOG_KV.put('comment:' + p + ':' + c.ts + '-' + c.id, JSON.stringify(c));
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
    await migrate(env);
    const r = await env.BLOG_KV.list({ prefix: 'comment:' + p + ':' });
    for (const k of (r.keys || [])) {
      const v = await env.BLOG_KV.get(k.name, 'json');
      if (v && v.id === id) {
        await env.BLOG_KV.delete(k.name);
        return json({ ok: true });
      }
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
