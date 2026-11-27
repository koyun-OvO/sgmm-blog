/* 文件下载/播放：GET /api/file/<id>
   - ?download=1 时以附件方式下载，否则内联（音频/图片可直接播放）
   DELETE /api/file/<id>（管理员）：同时删除文件与元数据 */
import { json, requireAdmin } from '../_lib.js';

export async function onRequestGet({ request, env }) {
  if (!env.BLOG_KV) return json({ error: 'KV unavailable' }, 500);
  const url = new URL(request.url);
  const id = decodeURIComponent(url.pathname.split('/').pop() || '');
  if (!id || !/^[a-z0-9]+$/i.test(id)) return json({ error: 'bad id' }, 400);

  const metaRaw = await env.BLOG_KV.get('filemeta:' + id);
  let meta = { name: id, type: 'application/octet-stream', size: 0 };
  try { if (metaRaw) meta = Object.assign(meta, JSON.parse(metaRaw)); } catch (e) { /* keep */ }

  const buf = await env.BLOG_KV.get('file:' + id, { type: 'arrayBuffer' });
  if (!buf) return json({ error: 'not found' }, 404);

  const download = url.searchParams.get('download') === '1';
  return new Response(buf, {
    headers: {
      'Content-Type': meta.type || 'application/octet-stream',
      'Content-Length': String(buf.byteLength),
      'Content-Disposition': (download ? 'attachment' : 'inline') + '; filename*=UTF-8\'\'' + encodeURIComponent(meta.name || id),
      'Cache-Control': 'public, max-age=86400',
      'Accept-Ranges': 'none',
    },
  });
}

export async function onRequestDelete({ request, env }) {
  if (!(await requireAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  if (!env.BLOG_KV) return json({ error: 'KV unavailable' }, 500);
  const url = new URL(request.url);
  const id = decodeURIComponent(url.pathname.split('/').pop() || '');
  if (!id || !/^[a-z0-9]+$/i.test(id)) return json({ error: 'bad id' }, 400);
  await env.BLOG_KV.delete('file:' + id);
  await env.BLOG_KV.delete('filemeta:' + id);
  return json({ ok: true });
}
