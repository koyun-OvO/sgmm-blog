/* /api/admin/login —— 管理后台登录（密码哈希在 Cloudflare 环境变量 ADMIN_HASH 里）
   防爆破：同 IP 连续错 5 次，锁 15 分钟（KV 记录，自动过期解禁） */
import { json, sha256Hex } from '../_lib.js';

const MAX_FAILS = 5;
const LOCK_SEC = 15 * 60;

export async function onRequestPost({ request, env }) {
  try {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const lockKey = 'loginlock:' + ip;
    const failKey = 'loginfail:' + ip;
    const lockedUntil = await env.BLOG_KV.get(lockKey);
    if (lockedUntil && Number(lockedUntil) > Date.now()) {
      return json({ error: 'locked', retry: Math.ceil((Number(lockedUntil) - Date.now()) / 1000) }, 429);
    }
    const { password } = await request.json();
    if (!password || typeof password !== 'string') return json({ error: 'no password' }, 400);
    const hash = env.ADMIN_HASH || '';
    if (!hash) return json({ error: 'ADMIN_HASH not configured' }, 500);
    if ((await sha256Hex(password)) !== hash) {
      const fails = Number((await env.BLOG_KV.get(failKey)) || '0') + 1;
      if (fails >= MAX_FAILS) {
        await env.BLOG_KV.put(lockKey, String(Date.now() + LOCK_SEC * 1000), { expirationTtl: LOCK_SEC });
        await env.BLOG_KV.delete(failKey);
        return json({ error: 'locked', retry: LOCK_SEC }, 429);
      }
      await env.BLOG_KV.put(failKey, String(fails), { expirationTtl: 15 * 60 });
      return json({ error: 'wrong password', left: MAX_FAILS - fails }, 401);
    }
    await env.BLOG_KV.delete(failKey); // 登录成功清空失败记录
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    await env.BLOG_KV.put('token:' + token, '1', { expirationTtl: 7 * 24 * 3600 });
    return json({ ok: true, token });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}
