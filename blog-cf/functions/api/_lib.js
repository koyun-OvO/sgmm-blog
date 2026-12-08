/* 圣光猫猫博客 · Cloudflare Functions 公共工具 */

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      /* _headers 的 /* 规则不覆盖 Functions 动态响应，这里补齐全站安全头 */
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    },
  });
}

/* sha256（WebCrypto 版，Workers 环境无 Node crypto） */
export async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* 校验管理 token（登录时写入 KV，7 天过期） */
export async function requireAdmin(request, env) {
  const token = (request.headers.get('x-admin-token') || '').trim();
  if (!token || !env.BLOG_KV) return false;
  const v = await env.BLOG_KV.get('token:' + token);
  return !!v;
}

/* 登录态续期 */
export async function renewAdmin(env, token) {
  await env.BLOG_KV.put('token:' + token, '1', { expirationTtl: 7 * 24 * 3600 });
}

/* 带超时的抓取（Workers 原生 fetch + AbortSignal.timeout） */
export function fetchText(url, timeout = 12000, headers = {}) {
  return fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      ...headers,
    },
  }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  });
}

/* ---------- RSS XML 解析（与原 server.js 一致） ---------- */
export function parseItem(tag, xml) {
  const m = xml.match(new RegExp(`<item>[\\s\\S]*?<${tag}>([\\s\\S]*?)<\\/${tag}>[\\s\\S]*?<\\/item>`));
  return m ? m[1] : '';
}
export function decodeXml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/* ---------- 10 分钟边缘缓存 ---------- */
export async function cachedJson(request, key, producer) {
  const cache = caches.default;
  try {
    const url = new URL(request.url);
    const ck = new Request(url.origin + '/__edgecache/' + key);
    const hit = await cache.match(ck);
    if (hit) return hit;
    const data = await producer();
    const res = json(data);
    res.headers.set('Cache-Control', 'public, max-age=600');
    await cache.put(ck, res.clone());
    return res;
  } catch (e) {
    /* 缓存机制出错不影响正常取数 */
    return json(await producer());
  }
}
