/* ============================================================
   sgmm.top 一键部署脚本（Cloudflare Pages）
   用法：把 API Token 给我后，我在 blog-cf 目录执行
        CF_TOKEN=xxxx node deploy.mjs
   自动完成：
   1. 找到 Cloudflare 账户
   2. 创建 KV 命名空间（sgmm-blog-kv）并回填 wrangler.toml
   3. 创建 Pages 项目 sgmm-blog
   4. wrangler pages deploy 上传全部静态文件 + Functions
   5. 绑定自定义域名 sgmm.top / www.sgmm.top
   ============================================================ */
import { readFileSync, writeFileSync } from 'node:fs';

const TOKEN = process.env.CF_TOKEN;
if (!TOKEN) { console.error('缺少 CF_TOKEN 环境变量'); process.exit(1); }
const API = 'https://api.cloudflare.com/client/v4';
const H = { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };

async function api(method, path, body) {
  const r = await fetch(API + path, {
    method, headers: H,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!d.success) throw new Error(path + ' → ' + JSON.stringify(d.errors));
  return d.result;
}

/* 1. 账户 */
const accounts = await api('GET', '/accounts');
if (!accounts.length) { console.error('Token 没有关联任何 Cloudflare 账户'); process.exit(1); }
const accountId = accounts[0].id;
console.log('✔ 账户:', accounts[0].name, '(' + accountId + ')');

/* 2. KV 命名空间 */
let ns = (await api('GET', `/accounts/${accountId}/storage/kv/namespaces`))
  .find((n) => n.title === 'sgmm-blog-kv');
if (!ns) {
  ns = await api('POST', `/accounts/${accountId}/storage/kv/namespaces`, { title: 'sgmm-blog-kv' });
  console.log('✔ 已创建 KV: sgmm-blog-kv');
} else {
  console.log('✔ KV 已存在: sgmm-blog-kv');
}
let toml = readFileSync('wrangler.toml', 'utf8');
if (toml.includes('TO_BE_FILLED')) {
  toml = toml.replace('id = "TO_BE_FILLED"', `id = "${ns.id}"`);
  writeFileSync('wrangler.toml', toml);
  console.log('✔ wrangler.toml 已回填 KV id');
}

/* 3. Pages 项目 */
try {
  await api('POST', `/accounts/${accountId}/pages/projects`, {
    name: 'sgmm-blog', production_branch: 'main',
  });
  console.log('✔ 已创建 Pages 项目: sgmm-blog');
} catch (e) {
  if (String(e).includes('already exists')) console.log('✔ Pages 项目已存在');
  else throw e;
}

/* 4. 部署（wrangler 读取 wrangler.toml，含 KV 绑定与 ADMIN_HASH） */
console.log('… 上传静态文件与 Functions（首次约 1~2 分钟）');
const { execSync } = await import('node:child_process');
execSync('npx --yes wrangler@latest pages deploy', { stdio: 'inherit', env: { ...process.env, CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: accountId } });
console.log('✔ 部署完成: https://sgmm-blog.pages.dev');

/* 5. 绑定自定义域名 */
for (const domain of ['sgmm.top', 'www.sgmm.top']) {
  try {
    await api('POST', `/accounts/${accountId}/pages/projects/sgmm-blog/domains`, { name: domain });
    console.log('✔ 已绑定域名:', domain);
  } catch (e) {
    if (String(e).includes('already') || String(e).includes('1005')) console.log('✔ 域名已绑定:', domain);
    else console.log('⚠ 域名绑定待确认:', domain, String(e).slice(0, 120));
  }
}
console.log('\n全部完成 ✿  等域名 NS 生效后即可访问 https://sgmm.top');
