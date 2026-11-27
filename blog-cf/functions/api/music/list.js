/* 音乐清单：内联 TRACKS（本地部署时由 deploy.mjs 扫描生成）+ KV 内容里的自定义曲目（编辑器上传）合并 */
const TRACKS = [
  {
    "name": "塞壬唱片-MSR&Elvin Shen&ZT&Erik Castro&David Lin&左乙 - Misty Memory",
    "url": "assets/music/%E5%A1%9E%E5%A3%AC%E5%94%B1%E7%89%87-MSR%26Elvin%2BShen%26ZT%26Erik%2BCastro%26David%2BLin%26%E5%B7%A6%E4%B9%99%2B-%2BMisty%2BMemory(1).mp3"
  }
];

export async function onRequestGet({ env }) {
  const norm = (u) => { try { return decodeURIComponent(u); } catch (e) { return u; } };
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
