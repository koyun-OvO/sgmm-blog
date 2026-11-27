/* 文件上传（管理员）：POST /api/file
   - 请求体：原始文件字节
   - 头：x-admin-token（登录 token）、x-file-name（URL 编码的文件名）、x-file-type（MIME）
   - 存储：KV，file:<id> = 字节，filemeta:<id> = JSON 元数据
   - 返回：{ ok:true, id, url:'/api/file/<id>', name, size } */
import { json, requireAdmin } from './_lib.js';

const MAX_SIZE = 20 * 1024 * 1024; /* 20MB，KV 单值上限 25MiB 内留余量 */

export async function onRequestPost({ request, env }) {
  if (!(await requireAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  if (!env.BLOG_KV) return json({ error: 'KV unavailable' }, 500);

  const nameEnc = request.headers.get('x-file-name') || 'file';
  const type = (request.headers.get('x-file-type') || 'application/octet-stream').split(';')[0];
  let name = 'file';
  try { name = decodeURIComponent(nameEnc).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120); } catch (e) { /* keep */ }

  const buf = await request.arrayBuffer();
  if (!buf || !buf.byteLength) return json({ error: 'empty file' }, 400);
  if (buf.byteLength > MAX_SIZE) return json({ error: 'too large', max: MAX_SIZE }, 413);

  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  await env.BLOG_KV.put('file:' + id, buf);
  await env.BLOG_KV.put('filemeta:' + id, JSON.stringify({ name, type, size: buf.byteLength, at: Date.now() }));

  return json({ ok: true, id, url: '/api/file/' + id, name, size: buf.byteLength });
}
