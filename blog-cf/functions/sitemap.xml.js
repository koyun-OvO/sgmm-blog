/* /sitemap.xml —— 动态站点地图
   列出外壳 / 与全部子页 + 每篇文章的门牌号地址（含 lastmod=updatedAt）。
   每次请求现算，文章增删改自动同步，无需手动维护静态文件。 */

const BASE = 'https://sgmm.top';

const PAGES = [
  { loc: '/',        priority: '1.0', changefreq: 'weekly' },
  { loc: '/articles', priority: '0.9', changefreq: 'weekly' },
  { loc: '/moments',  priority: '0.8', changefreq: 'daily' },
  { loc: '/projects', priority: '0.7', changefreq: 'monthly' },
  { loc: '/bilibili', priority: '0.6', changefreq: 'weekly' },
  { loc: '/music',    priority: '0.6', changefreq: 'monthly' },
];

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function onRequestGet({ env }) {
  let articles = [];
  try {
    const d = await env.BLOG_KV.get('content', 'json');
    if (d && Array.isArray(d.articles)) articles = d.articles;
  } catch (e) { /* 读失败就只列页面 */ }

  const today = new Date().toISOString().slice(0, 10);
  const rows = PAGES.map(p =>
    `  <url><loc>${BASE}${p.loc}</loc><lastmod>${today}</lastmod><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`);
  for (const a of articles) {
    if (!a.slug) continue;
    const lm = a.updatedAt || a.createdAt || today;
    rows.push(`  <url><loc>${BASE}/article?slug=${encodeURIComponent(a.slug)}</loc><lastmod>${esc(lm)}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>`);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${rows.join('\n')}
</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=1800',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    } });
}
