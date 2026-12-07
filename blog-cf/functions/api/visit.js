/* /api/visit —— 今日访客计数（KV 按天去重）
   统计口径：按北京时间「自然日」去重的独立 IP，同一天同一访客只计 1 次。
   隐私：IP 原文不落任何存储，只存 sha256 摘要。
   防刷护栏（保 KV 免费额度：每天只有 1000 次写入，别挤爆留言限流）：
     1) 同一访客每天只有第一次访问触发写入（标记 25h 自动过期）；
     2) Worker 实例内存再去重一层，反复刷新不打 KV；
     3) 当日计数到 CAP 就只读不写——被恶意刷 IP 时数字最多停住，
        不会耗尽写入额度连累留言功能。 */
import { json } from './_lib.js';

const SALT = 'sgmm-neko-2026';
const CAP = 300; /* 每日写入上限（每次新访客 2 次写入：计数+标记） */

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.BLOG_KV) return json({ date: '', today: 0 });

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  /* 北京时间自然日（Worker 是 UTC，+8h 后取日期段） */
  const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const dayKey = 'vday:' + day;
  const h = await sha256Hex(SALT + ip);

  /* 实例内存去重：同一 isolate 里同一访客不再反复读 KV */
  const mem = (globalThis.__sgVisitSeen = globalThis.__sgVisitSeen || new Set());
  const memKey = day + ':' + h;
  if (!mem.has(memKey)) {
    mem.add(memKey);
    try {
      const seenKey = 'vseen:' + day + ':' + h;
      if (!(await env.BLOG_KV.get(seenKey))) {
        const cur = parseInt(await env.BLOG_KV.get(dayKey)) || 0;
        if (cur < CAP) {
          /* 计数与标记都带过期：隔天自动清理，KV 不会积垃圾 */
          await env.BLOG_KV.put(dayKey, String(cur + 1), { expirationTtl: 172800 });
          await env.BLOG_KV.put(seenKey, '1', { expirationTtl: 90000 });
        }
      }
    } catch (e) { /* KV 抖动不影响页面，最多少计一次 */ }
  }

  let today = 0;
  try { today = parseInt(await env.BLOG_KV.get(dayKey)) || 0; } catch (e) {}
  return json({ date: day, today });
}
