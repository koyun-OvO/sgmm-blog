/* /api/content —— 站点内容数据（KV 存储）
   GET 公开读取（没保存过则 404，前端回退到内置 content.js）
   POST 需管理 token，保存内容数据 */
import { json, requireAdmin, renewAdmin } from './_lib.js';

const CONTENT_KEY = 'content';

/* slug 生成：日期前 8 位数字 + 标题哈希 4 位 base36，冲突时追加序号。
   生成后永不改变（这就是「独立门牌号」：删中间文章不影响别的链接）。 */
function genSlug(date, title, taken) {
  const d = String(date || '').replace(/[^0-9]/g, '').slice(0, 8) || '00000000';
  const s = String(title || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const base = d + '-' + (h % 1679616).toString(36).padStart(4, '0');
  let slug = base, i = 2;
  while (taken.has(slug)) slug = base + '-' + i++;
  taken.add(slug);
  return slug;
}

/* A7 slug 惰性迁移：文章缺 slug/createdAt/updatedAt 时补齐并写回 KV。
   幂等：全部齐了就不再写。文章正文一字不改，只加门牌号。 */
function migrateSlugs(d) {
  if (!d || !Array.isArray(d.articles)) return false;
  const taken = new Set(d.articles.map(a => a.slug).filter(Boolean));
  let dirty = false;
  for (const a of d.articles) {
    if (!a.slug) { a.slug = genSlug(a.date, a.title, taken); dirty = true; }
    if (!a.createdAt) {
      const m = String(a.date || '').match(/(\d{4})[.\/\-](\d{1,2})[.\/\-](\d{1,2})/);
      a.createdAt = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : a.slug.slice(0, 4) + '-01-01';
      dirty = true;
    }
    if (!a.updatedAt) { a.updatedAt = a.createdAt; dirty = true; }
  }
  return dirty;
}

export async function onRequestGet({ env }) {
  const d = await env.BLOG_KV.get(CONTENT_KEY, 'json');
  if (!d) return json({ error: 'no content' }, 404);
  if (migrateSlugs(d)) {                    // 首次访问自动补门牌号
    try { await env.BLOG_KV.put(CONTENT_KEY, JSON.stringify(d)); } catch (e) { /* 写失败下次再试 */ }
  }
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
