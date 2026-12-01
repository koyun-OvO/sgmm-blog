/* 试听抢救解析：网易对 VIP/版权歌只发 30s 试听，跨 joox 搜同名完整版。
   服务端代调 GD Studio 聚合 API（可自定义 UA 过盾、规避浏览器 CORS 限制），
   搜索→打分选最像的一首→取 320k 完整版直链交给前端 /api/audio 代理播放。
   GET /api/resolve?name=<歌名>&artist=<歌手> → {url,size,br} 或 {url:null} */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const GD = 'https://music-api.gdstudio.xyz/api.php';

/* GD 偶发 503（上游忙），带退避重试 */
async function gd(params) {
  const q = new URLSearchParams(params).toString();
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(GD + '?' + q, { headers: { 'User-Agent': UA } });
      if (r.ok) {
        const t = await r.text();
        const s = t.trim()[0];
        if (s === '{' || s === '[') return JSON.parse(t);
      }
    } catch (e) {}
    await new Promise(res => setTimeout(res, 2500 * (i + 1)));
  }
  return null;
}

/* 歌名/歌手归一：去空格、括号注记、live/remix 标记，小写 */
function norm(s) {
  return (s || '').toLowerCase().replace(/\s+/g, '').replace(/[（(].*?[)）]/g, '')
    .replace(/live|remix|cover|demo|instrumental|版$|version/g, '');
}

function json(o) {
  return new Response(JSON.stringify(o), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

export async function onRequestGet(context) {
  const u = new URL(context.request.url);
  const name = (u.searchParams.get('name') || '').trim();
  const artist = (u.searchParams.get('artist') || '').trim();
  if (!name) return json({ url: null, error: 'no name' });

  const arr = await gd({ types: 'search', source: 'joox', name: (name + ' ' + artist).trim(), count: '5', pages: '1' });
  if (!Array.isArray(arr) || !arr.length) return json({ url: null, error: 'search fail' });

  /* 打分选最像的：原始名全等>深度归一名全等>互相包含，歌手包含加分 */
  const nm = norm(name), nmRaw = nm, ar = norm(artist);
  let best = null, bs = 0;
  for (const x of arr) {
    const xnRaw = norm(x.name);
    const xn = norm(xnRaw.toLowerCase().replace(/[（(].*?[)）]/g, '').replace(/live|remix|cover|demo|instrumental|version/g, '').replace(/版$/, ''));
    const xaRaw = Array.isArray(x.artist) ? x.artist.join('/') : (x.artist || '');
    const xa = norm(xaRaw);
    let s = 0;
    if (xnRaw === nmRaw) s += 3;
    else if (xn === nm) s += 2;
    else if (xn && (xn.includes(nm) || nm.includes(xn))) s += 1;
    if (ar && xa && (xa.includes(ar) || ar.includes(xa))) s += 1;
    if (s > bs) { bs = s; best = x; }
  }
  if (!best || bs < 2) return json({ url: null, error: 'no match' });

  const info = await gd({ types: 'url', source: 'joox', id: best.url_id || best.id, br: '320' });
  if (!info || !info.url) return json({ url: null, error: 'url fail' });
  return json({ url: info.url, size: info.size || 0, br: info.br || 0 });
}
