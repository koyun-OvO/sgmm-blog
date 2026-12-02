/* 音频代理：手机浏览器会拦截 https 页面里 http:// 音频（网易 outer/url 302 到 http CDN）
   → 前端把远端音频地址包成 /api/audio?u=<encodeURIComponent(url)>，由本函数同源转发。
   服务端跟随 302 拿到真实音频流，返回给浏览器就是 https 同源资源，混合内容问题消失。 */

/* 允许代理的音频源白名单（网易系 + 常用解析实例 + 音乐 CDN） */
const HOST_RE = /^https?:\/\/([^/]*\.)?(music\.163\.com|music\.126\.net|injahow\.cn|i-meto\.com|qq\.com|kugou\.com|kugou\.net)\//i;

export async function onRequestGet(context) {
  const { request, env } = context;
  const u = new URL(request.url).searchParams.get('u') || '';
  if (!u) return new Response('missing u', { status: 400 });
  let target;
  try {
    target = decodeURIComponent(u);
  } catch (e) {
    target = u;
  }
  if (!HOST_RE.test(target)) return new Response('host not allowed', { status: 403 });

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    'Referer': 'https://music.163.com/',
  };
  const range = request.headers.get('range');
  if (range) headers['Range'] = range;

  let up;
  try {
    /* 边缘缓存：只缓存「直出音频」的主机（injahow 解析直链、QQ/酷狗/网易 CDN）。
       不缓存 music.163.com —— outer/url 是 302 入口，网易对海外 IP 会落 HTML 反爬页，
       缓存它只会把 HTML 存一天。同 URL 音频缓存 1 天，重复播放/拖进度不打回源站 */
    const cacheOpts = /music\.163\.com/i.test(target)
      ? {}
      : { cf: { cacheEverything: true, cacheTtl: 86400 } };
    up = await fetch(target, { headers, redirect: 'follow', ...cacheOpts });
  } catch (e) {
    return new Response('upstream error', { status: 502 });
  }
  if (!up.ok && up.status !== 206) {
    /* 403 = 网易 VIP 独占等，原样返回状态码让前端 probe 判失败换源 */
    return new Response('upstream ' + up.status, { status: up.status });
  }

  const out = new Headers();
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const v = up.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!out.has('Content-Type')) out.set('Content-Type', 'audio/mpeg');
  out.set('Cache-Control', 'public, max-age=3600');
  out.set('Access-Control-Allow-Origin', '*');
  /* 调试头：观察边缘缓存命中情况（MISS/EXPIRED=回源，HIT=缓存直出） */
  out.set('X-Upstream-Cache', up.headers.get('cf-cache-status') || '-');
  return new Response(up.body, { status: up.status, headers: out });
}
