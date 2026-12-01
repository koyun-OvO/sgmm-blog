/* 音乐清单：内联 TRACKS（兜底曲目，须为线上可访问地址）+ KV 内容里的自定义曲目（编辑器上传）合并 */
const TRACKS = [
  {
    "name": "Misty Memory - 塞壬唱片",
    "url": "https://sgmm.top/api/file/mx4090wtzbdixj"
  }
];

export async function onRequestGet({ env }) {
  /* 归一化：剥协议与域名，decode——绝对/相对地址视为同一首，避免 KV 曲目重复 */
  const norm = (u) => { try { return decodeURIComponent(String(u || '')).replace(/^https?:\/\/[^/]+/i, ''); } catch (e) { return u; } };
  const seen = new Set(TRACKS.map(t => norm(t.url)));
  const list = TRACKS.slice();
  try {
    const raw = env && env.BLOG_KV ? await env.BLOG_KV.get('content') : null;
    if (raw) {
      const d = JSON.parse(raw);
      (d.music || []).forEach(m => {
        if (m && m.url && !seen.has(norm(m.url))) { seen.add(norm(m.url)); list.push({ name: m.name || '未命名', url: m.url }); }
      });
    }
  } catch (e) { /* KV 读取失败不影响内置曲目 */ }
  return new Response(JSON.stringify({ tracks: list }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
