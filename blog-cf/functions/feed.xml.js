/* /feed.xml —— RSS 2.0 订阅源
   文章列表（标题/链接/发布时间/摘要），读者用 RSS 阅读器订阅。
   pubDate 用 createdAt（创建时间），不随编辑变动。 */
const BASE = 'https://sgmm.top';

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function onRequestGet({ env }) {
  let articles = [];
  try {
    const d = await env.BLOG_KV.get('content', 'json');
    if (d && Array.isArray(d.articles)) articles = d.articles;
  } catch (e) { /* 读失败就空源 */ }

  const items = articles.filter(a => a.slug).map(a => {
    const link = `${BASE}/article?slug=${encodeURIComponent(a.slug)}`;
    const pub = new Date((a.createdAt || a.date || '') + 'T00:00:00+08:00').toUTCString();
    return `    <item>
      <title>${esc(a.title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${pub}</pubDate>
      <description>${esc(a.excerpt || '')}</description>
    </item>`;
  }).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>圣光猫猫的博客</title>
    <link>${BASE}/</link>
    <description>圣光猫猫(koyun)的个人博客：文章、碎碎念、项目与游戏日常</description>
    <language>zh-CN</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=1800',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    } });
}
