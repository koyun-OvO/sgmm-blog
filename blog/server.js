/* ============================================================
   圣光猫猫博客 · 服务端
   作用：
   1. 托管博客静态页面（index.html 等）
   2. /api/bilibili —— 服务端拉取 B 站最新投稿（带 10 分钟缓存）
   3. /api/steam    —— 服务端拉取 Steam 最近游玩（带 10 分钟缓存）
   浏览器端只请求自己网站的 /api/*，不再受跨域限制。
   启动：node server.js  （默认端口 3000，可用环境变量 PORT 覆盖）
   ============================================================ */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;  /* data/ 与密钥所在地（本地运行时数据） */
/* 站点静态文件唯一来源：本地与线上同一份，物理上不可能再出现两份漂移 */
const SITE = path.join(__dirname, '..', 'blog-cf', 'public');
const PORT = process.env.PORT || 3000;

/* ---------- 在线编辑后台：数据目录与登录态 ---------- */
const DATA_DIR = path.join(ROOT, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');   // 旧文件（已不再使用）
/* 管理密码：只从 data/admin_password.txt 读取（该文件不进 git，仓库里不出现任何明文密码）；
   未配置该文件时后台登录直接拒绝 */
const PASSWORD_FILE = path.join(DATA_DIR, 'admin_password.txt');
function getAdminPassword() {
  try {
    const p = fs.readFileSync(PASSWORD_FILE, 'utf8').trim();
    if (p) return p;
  } catch (e) { /* 未配置密码文件 */ }
  return null;
}
const CONTENT_FILE = path.join(DATA_DIR, 'content.json'); // 线上内容数据（保存后同时回写 assets/content.js）
const tokens = new Map(); // token -> 过期时间
const commentRate = new Map(); // ip -> 上次留言时间戳（3 分钟限流）
const loginFails = new Map(); // ip -> {count, lockUntil}（登录防爆破）
const TOKEN_TTL = 7 * 24 * 3600 * 1000; // 登录 7 天有效
const LOGIN_MAX_FAILS = 5;            // 连续错 5 次
const LOGIN_LOCK_MS = 15 * 60 * 1000; // 锁 15 分钟

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function readJSONFile(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }
function cleanTokens() { const now = Date.now(); for (const [t, exp] of tokens) if (exp < now) tokens.delete(t); }

function readContentData() {
  let d = readJSONFile(CONTENT_FILE);
  if (d) return d;
  try { // 首次运行：执行 assets/content.js 取出数据（兼容无引号 key 与注释）
    const js = fs.readFileSync(path.join(SITE, 'assets', 'content.js'), 'utf8');
    const fn = new Function('window', js + '\n;return window.BLOG_CONTENT;');
    d = fn({});
    if (d && Array.isArray(d.articles)) return d;
  } catch (e) { /* ignore */ }
  return null;
}
function writeContentData(d) {
  fs.writeFileSync(CONTENT_FILE, JSON.stringify(d, null, 2));
  // 同步回写静态文件，纯静态访问的场景也能拿到最新内容
  fs.writeFileSync(path.join(SITE, 'assets', 'content.js'),
    '/* 圣光猫猫博客内容数据（由管理后台生成） */\nwindow.BLOG_CONTENT = ' + JSON.stringify(d, null, 2) + ';\n');
}
function readBody(req) {
  return new Promise((res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => res(b)); });
}

/* ---------- 内容配置（与 assets/content.js 保持一致） ---------- */
const BILI_MID = '92393577';
const STEAM_ID = '76561199029020603';

/* ---------- 简易缓存 ---------- */
const cache = new Map(); // key -> {t, data}
const TTL = 10 * 60 * 1000; // 10 分钟
function getCached(key) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < TTL) return c.data;
  return null;
}
function setCached(key, data) {
  cache.set(key, { t: Date.now(), data });
}

/* ---------- 通用抓取（带超时） ---------- */
function fetchText(url, timeout = 12000, headers = {}) {
  return new Promise((resolve, reject) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        ...headers,
      },
    })
      .then((r) => {
        clearTimeout(timer);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(resolve)
      .catch((e) => { clearTimeout(timer); reject(e); });
  });
}

/* ---------- B 站：RSSHub 镜像矩阵，XML -> JSON ---------- */
const RSS_MIRRORS = [
  `https://rsshub.rssforever.com/bilibili/user/video/${BILI_MID}`,
  `https://hub.slarker.me/bilibili/user/video/${BILI_MID}`,
  `https://rsshub.app/bilibili/user/video/${BILI_MID}`,
  `https://rsshub.ktachibana.party/bilibili/user/video/${BILI_MID}`,
];

function parseItem(tag, xml) {
  const m = xml.match(new RegExp(`<item>[\\s\\S]*?<${tag}>([\\s\\S]*?)<\\/${tag}>[\\s\\S]*?<\\/item>`));
  return m ? m[1] : '';
}
function decodeXml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/* B 站辅助：时间戳 → 2026-11-27；播放量 → 万格式 */
function biliDate(ts) {
  const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function biliPlay(v) {
  if (v == null) return '';
  if (v >= 10000) return (Math.round(v / 1000) / 10) + '万';
  return String(v);
}
/* RSS 只有标题/日期/封面，逐个调 B 站公开接口补精确日期+播放量 */
async function enrichBilibili(items) {
  return Promise.all(items.map(async (it) => {
    try {
      const bvid = (it.link.match(/BV[0-9A-Za-z]+/) || [])[0];
      if (!bvid) return it;
      const raw = await fetchText('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid, 8000);
      const d = JSON.parse(raw);
      if (d.code !== 0 || !d.data) return it;
      return Object.assign({}, it, { date: biliDate(d.data.pubdate), play: biliPlay(d.data.stat && d.data.stat.view) });
    } catch (e) { return it; }
  }));
}

async function fetchBilibili() {
  // 通道1：RSSHub 镜像
  for (const url of RSS_MIRRORS) {
    try {
      const xml = await fetchText(url);
      if (!xml.includes('<item')) continue;
      const items = xml.split('<item>').slice(1, 7).map((chunk) => {
        const title = decodeXml(parseItem('title', '<item>' + chunk));
        const link = decodeXml(parseItem('link', '<item>' + chunk)).trim();
        const pubDate = decodeXml(parseItem('pubDate', '<item>' + chunk)).trim();
        const desc = decodeXml(parseItem('description', '<item>' + chunk));
        const cover = (desc.match(/<img[^>]+src="([^"]+)"/) || [])[1] || '';
        let date = pubDate.slice(5, 16);
        try { date = biliDate(new Date(pubDate).getTime() / 1000); } catch (e) { /* 保留原格式 */ }
        const play = (desc.replace(/<[^>]+>/g, ' ').match(/播放[:：\s]*([\d.]+[万亿]?)/) || [])[1] || '';
        return { title, link, date, cover, play };
      });
      const name = decodeXml((xml.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')
        .replace(/\s*的bilibili.*$/, '').trim() || '圣光猫猫';
      if (items.length) return { source: 'rsshub', name, videos: await enrichBilibili(items) };
    } catch (e) { /* 换下一个镜像 */ }
  }
  // 通道2：B 站主页 HTML 里内嵌的 JSON
  try {
    const html = await fetchText(`https://space.bilibili.com/${BILI_MID}/video`);
    const m = html.match(/"list":\[{"created":[\s\S]*?"vlist":\[([\s\S]*?)\]}/);
    if (m) {
      const vlist = JSON.parse('[' + m[1] + ']');
      const videos = vlist.slice(0, 6).map((v) => ({
        title: v.title,
        link: `https://www.bilibili.com/video/${v.bvid}`,
        date: biliDate(v.created),
        cover: v.pic.startsWith('//') ? 'https:' + v.pic : v.pic,
        play: biliPlay(v.play),
      }));
      return { source: 'bilibili', name: '圣光猫猫', videos };
    }
  } catch (e) { /* 忽略 */ }
  throw new Error('all bilibili sources failed');
}

/* ---------- Steam：通道0官方API（推荐）→ 直连 → RSSHub → 中转代理 ---------- */
const STEAM_KEY_FILE = path.join(DATA_DIR, 'steam_key.txt');
function getSteamKey() {
  try { return fs.readFileSync(STEAM_KEY_FILE, 'utf8').trim(); } catch (e) { return process.env.STEAM_API_KEY || ''; }
}

const STEAM_STATES = ['离线', '在线', '忙碌', '离开', '打盹', '寻找交易', '寻找游玩'];
function decodeSteamHtml(s) {
  return (s || '').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

async function fetchSteamOfficial(key) {
  const out = { source: 'steam-api', games: [], summary: '', comments: [] };
  /* 个人信息：昵称/头像/在线状态/正在玩 */
  try {
    const p = JSON.parse(await fetchText(
      `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(key)}&steamids=${STEAM_ID}`,
      12000
    ));
    const pl = (p.response && p.response.players && p.response.players[0]) || {};
    out.name = pl.personaname || '';
    out.avatar = pl.avatarfull || pl.avatarmedium || '';
    out.state = STEAM_STATES[pl.personastate] || '离线';
    out.playing = pl.gameextrainfo || '';
    out.profileUrl = pl.profileurl || `https://steamcommunity.com/profiles/${STEAM_ID}/`;
  } catch (e) { /* 信息缺失不致命 */ }
  /* 最近游玩（带图标） */
  try {
    const g = JSON.parse(await fetchText(
      `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v0001/?key=${encodeURIComponent(key)}&steamid=${STEAM_ID}&count=5`,
      12000
    ));
    const list = (g.response && g.response.games) || [];
    out.games = list.map((x) => ({
      name: x.name || ('App ' + x.appid),
      hours: x.playtime_2weeks
        ? (Math.round(x.playtime_2weeks / 60 * 10) / 10) + ' hrs（近两周）'
        : (Math.round(x.playtime_forever / 60 * 10) / 10) + ' hrs',
      icon: x.appid
        ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${x.appid}/header.jpg`
        : '',
      link: `https://store.steampowered.com/app/${x.appid}/`,
    }));
  } catch (e) { /* games 兜底走主页抓取 */ }
  /* 全库总时长 */
  try {
    const o = JSON.parse(await fetchText(
      `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key)}&steamid=${STEAM_ID}&include_played_free_games=1`,
      20000
    ));
    const gl = (o.response && o.response.games) || [];
    out.totalGames = (o.response && o.response.game_count) || gl.length;
    out.totalHours = Math.round(gl.reduce((s, x) => s + (x.playtime_forever || 0), 0) / 60);
  } catch (e) { /* 总时长拿不到就算了 */ }
  /* 个人资料摘要 + 留言板（steamcommunity 大陆网络不通时留空，不影响其他数据） */
  try {
    const html = await fetchText(`https://steamcommunity.com/profiles/${STEAM_ID}/`, 12000, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    });
    const sm = html.match(/profile_summary[^>]*>([\s\S]*?)<\/div>/);
    if (sm) out.summary = decodeSteamHtml(sm[1]).slice(0, 200);
    try {
      const raw = await fetchText(
        `https://steamcommunity.com/comment/Profile/render/${STEAM_ID}/-1?start=0&count=5`,
        12000,
        { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'X-Requested-With': 'SteamOverlay', 'Referer': `https://steamcommunity.com/profiles/${STEAM_ID}/` }
      );
      const d = JSON.parse(raw);
      const chunksHtml = d.comments_html || '';
      const starts = [];
      const re = /<div[^>]*class="commentthread_comment[^"]*"[^>]*id="comment_\d+"/g;
      let m2;
      while ((m2 = re.exec(chunksHtml))) starts.push(m2.index);
      const chunks = starts.map((s, i) => chunksHtml.slice(s, starts[i + 1] || chunksHtml.length));
      const fmt = (ts) => { try { const dt = new Date(Number(ts) * 1000), p = (n) => String(n).padStart(2, '0'); return `${dt.getFullYear()}.${p(dt.getMonth() + 1)}.${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`; } catch (e) { return ''; } };
      out.comments = chunks.map((c) => ({
        author: ((c.match(/commentthread_author_link[^>]*>[\s\S]*?<bdi>([^<]+)<\/bdi>/) || c.match(/commentthread_author_link[^>]*>[\s\S]*?<span[^>]*>([^<]+)</) || [])[1] || '').trim(),
        text: decodeSteamHtml((c.match(/commentthread_comment_text[^>]*>([\s\S]*?)<\/div>/) || [])[1]).slice(0, 120),
        time: fmt((c.match(/data-timestamp="(\d+)"/) || [])[1] || ''),
      })).filter((x) => x.text);
    } catch (e) { /* 留言板可空 */ }
  } catch (e) { /* 摘要/留言板可空 */ }
  if (!out.games.length && !out.summary && !out.comments.length) throw new Error('all steam sources failed');
  return out;
}

/* 通道1~3 的源：抓主页（家庭宽带可行，数据中心 IP 会被 Steam 拒绝） */
const STEAM_RSS_MIRRORS = [
  `https://rsshub.rssforever.com/steam/games/${STEAM_ID}`,
  `https://hub.slarker.me/steam/games/${STEAM_ID}`,
  `https://rsshub.ktachibana.party/steam/games/${STEAM_ID}`,
];
const STEAM_RELAYS = [
  u => u,
  u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  u => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  u => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
];

async function fetchSteam() {
  // 通道0：官方 API + 主页摘要 + 留言板（data/steam_key.txt 或环境变量 STEAM_API_KEY）
  const steamKey = getSteamKey();
  if (steamKey) {
    try { return await fetchSteamOfficial(steamKey); } catch (e) { /* 走下一通道 */ }
  }
  // 通道1：直连个人主页 HTML
  for (const mk of STEAM_RELAYS.slice(0, 1)) {
    try {
      const html = await fetchText(mk(`https://steamcommunity.com/profiles/${STEAM_ID}/`), 12000, {
        'Accept-Language': 'zh-CN,zh;q=0.9',
      });
      const data = parseSteamHtml(html);
      if (data) return data;
    } catch (e) { /* 走下一通道 */ }
  }
  // 通道2：RSSHub steam/games 路由
  for (const url of STEAM_RSS_MIRRORS) {
    try {
      const xml = await fetchText(url);
      if (!xml.includes('<item')) continue;
      const items = xml.split('<item>').slice(1, 6).map((chunk) => {
        const title = decodeXml(parseItem('title', '<item>' + chunk)).trim(); // "游戏名 — 123.4 hrs"
        const link = decodeXml(parseItem('link', '<item>' + chunk)).trim();
        const m = title.match(/^(.*?)\s*[—-]\s*([\d.,]+\s*(?:hrs|hours|小时).*)$/);
        return { name: m ? m[1].trim() : title, hours: m ? m[2] : '', link: link || `https://steamcommunity.com/profiles/${STEAM_ID}/` };
      });
      const name = decodeXml((xml.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
      if (items.length) return { source: 'rsshub', name, games: items };
    } catch (e) { /* 走下一通道 */ }
  }
  // 通道3：中转代理抓主页
  for (const mk of STEAM_RELAYS.slice(1)) {
    try {
      const html = await fetchText(mk(`https://steamcommunity.com/profiles/${STEAM_ID}/`), 15000);
      const data = parseSteamHtml(html);
      if (data && data.games.length) return data;
    } catch (e) { /* 走下一通道 */ }
  }
  throw new Error('all steam sources failed (steamcommunity 在大陆网络可能不可达)');
}

function parseSteamHtml(html) {
  const name = (html.match(/id="personaName"[^>]*>([^<]+)</) || [])[1] || '';
  const rows = [];
  const re = /<a class="gameListRowItem[^"]*"\s+href="([^"]+)"[\s\S]*?gameListRowItemName">\s*([^<]+?)\s*<[\s\S]*?gameListRowHours[^>]*>\s*([\s\S]*?)\s*<\/div>/g;
  let m;
  while ((m = re.exec(html)) && rows.length < 5) {
    rows.push({ name: m[2], hours: m[3].replace(/<[^>]+>/g, '').trim(), link: m[1] });
  }
  if (!rows.length && !name) return null;
  return { source: 'steam', name: name.trim(), games: rows };
}

/* ---------- 静态文件 ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
};

function serveStatic(req, res, urlPath) {
  let p = urlPath === '/' ? '/index.html' : urlPath;
  p = decodeURIComponent(p.split('?')[0]);
  const file = path.join(SITE, p);
  if (!file.startsWith(SITE)) { res.writeHead(403); res.end('forbidden'); return; }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const ext = path.extname(file).toLowerCase();
  /* HTML 不缓存（改完刷新立刻生效）；静态资源短缓存 */
  const cache = (ext === '.html' || ext === '.htm') ? 'no-cache, no-store, must-revalidate' : 'public, max-age=120';
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      /* 统一走丢页：与线上 404.html 同一份 */
      try {
        const nf = path.join(SITE, '404.html');
        if (fs.existsSync(nf)) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(fs.readFileSync(nf));
          return;
        }
      } catch (e) { /* 降级为纯文本 */ }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return;
    }
    /* ---- Range 支持：音频/视频拖动进度、跨页续播必须依赖 206 分段 ---- */
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        let start = m[1] === '' ? null : parseInt(m[1], 10);
        let end = m[2] === '' ? null : parseInt(m[2], 10);
        if (start === null) {                       /* bytes=-N：最后 N 字节 */
          const n = end === null ? 0 : end;
          start = Math.max(0, st.size - n); end = st.size - 1;
        } else if (end === null || end >= st.size) {
          end = st.size - 1;
        }
        if (start > end || start >= st.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return;
        }
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${st.size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': cache,
        });
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cache,
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- QQ 音乐收藏歌单 ---------- */
const QQ_DISS_ID = '1592035449';
/* 登录态：把 QQ 音乐网页版的 Cookie 存进 data/qq_cookie.txt 即可解锁在线播放 */
const QQ_COOKIE_FILE = path.join(DATA_DIR, 'qq_cookie.txt');
function getQQCookie() {
  try { return fs.readFileSync(QQ_COOKIE_FILE, 'utf8').trim(); } catch (e) { return ''; }
}
function fetchPostText(url, body, timeout = 12000, headers = {}) {
  return new Promise((resolve, reject) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    fetch(url, {
      method: 'POST', signal: ctrl.signal, body,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        ...headers,
      },
    })
      .then((r) => { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(resolve).catch((e) => { clearTimeout(timer); reject(e); });
  });
}
async function fetchQQPlaylist() {
  // 老版歌单接口（CmsGetDissInfo 已不可用），可完整返回收藏歌单
  const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${QQ_DISS_ID}&format=json&nosign=1`;
  const txt = await fetchText(url, 15000, { Referer: 'https://y.qq.com/' });
  const d = JSON.parse(txt);
  const cd = d.cdlist && d.cdlist[0];
  const list = (cd && cd.songlist) || [];
  const songs = list.slice(0, 300).map((s) => ({
    name: s.songname || s.name || '',
    singer: ((s.singer || []).map((x) => x.name)).join('/') || '未知歌手',
    mid: s.songmid || s.mid || '',
    interval: s.interval || 0,
  })).filter((s) => s.mid);
  return { dissid: Number(QQ_DISS_ID), total: cd ? cd.songnum : songs.length, count: songs.length, songs };
}
async function fetchQQPlayUrl(mid) {
  const cookie = getQQCookie();
  const uinM = cookie.match(/uin=o?(\d+)/i);
  const uin = uinM ? uinM[1] : '0';
  const guid = Math.floor(Math.random() * 10000000000).toString();
  const payload = JSON.stringify({
    req: { module: 'vkey.GetVkeyServerBase', method: 'CgiGetVkey', param: { guid, songmid: [mid], songtype: [0], uin, loginflag: cookie ? 1 : 0, platform: '20', filename: [`M500${mid}.mp3`, `M800${mid}.mp3`] } },
  });
  const txt = await fetchPostText('https://u.y.qq.com/cgi-bin/musicu.fcg', payload, 12000,
    cookie ? { Cookie: cookie } : {});
  const d = JSON.parse(txt);
  const info = d.req && d.req.data && d.req.data.midurlinfo && d.req.data.midurlinfo[0];
  const purl = info && info.purl;
  if (!purl) throw new Error(cookie ? 'no purl（Cookie 可能已过期）' : 'no purl（版权歌曲需要登录态，见 data/qq_cookie.txt 说明）');
  const sipArr = (d.req.data.sip || []).filter(Boolean);
  const sip = sipArr.find((s) => s.startsWith('https')) || sipArr[0] || 'http://ws.stream.qqmusic.qq.com/';
  return { url: sip.replace(/^http:/, 'https:') + purl };
}

/* ---------- 本地音乐：扫描 assets/music/ 目录 ---------- */
const MUSIC_DIR = path.join(SITE, 'assets', 'music');
const AUDIO_EXT = ['.mp3', '.m4a', '.flac', '.wav', '.ogg'];
function listMusicFiles() {
  try {
    return fs.readdirSync(MUSIC_DIR)
      .filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()))
      .sort()
      .map((f) => {
        /* 歌名美化：去扩展名、去 "(1)" 下载后缀、"+" 转空格 */
        const name = f.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)$/, '').replace(/\+/g, ' ').trim();
        return {
          name,
          url: 'assets/music/' + encodeURIComponent(f),
        };
      });
  } catch (e) { return []; }
}

/* ---------- HTTP 服务 ---------- */
const server = http.createServer(async (req, res) => {
  const url = req.url;

  /* ---- 本地音乐列表 ---- */
  if (url.startsWith('/api/music/list')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ tracks: listMusicFiles() }));
    return;
  }

  /* ---- 网易云搜索（10 分钟缓存） ---- */
  if (url.startsWith('/api/music/search')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const kw = decodeURIComponent((url.match(/[?&]kw=([^&]+)/) || [])[1] || '').trim().slice(0, 60);
    if (!kw) { res.writeHead(400); res.end('{"error":"no keyword"}'); return; }
    const hit = getCached('musicsearch:' + kw);
    if (hit) { res.end(JSON.stringify(hit)); return; }
    try {
      const r = await fetch('https://music.163.com/api/search/get/web?s=' + encodeURIComponent(kw) + '&type=1&limit=20', {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 'Referer': 'https://music.163.com' },
      });
      const d = await r.json();
      const songs = (d.result && d.result.songs) || [];
      const data = {
        kw,
        tracks: songs.map((s) => ({
          id: s.id,
          name: s.name || '未命名',
          artist: (s.artists || []).map((a) => a.name).join(' / '),
          album: (s.album && s.album.name) || '',
          duration: Math.max(0, Math.round((s.duration || 0) / 1000)),
          cover: (s.album && s.album.picUrl) || '',
          url: 'https://music.163.com/song/media/outer/url?id=' + s.id + '.mp3',
        })),
      };
      setCached('musicsearch:' + kw, data);
      res.end(JSON.stringify(data));
    } catch (e) { res.writeHead(502); res.end(JSON.stringify({ error: String(e.message || e) })); }
    return;
  }

  /* ---- QQ 音乐歌单：歌曲列表（30 分钟缓存） ---- */
  if (url.startsWith('/api/qqmusic/play')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const mid = decodeURIComponent((url.match(/[?&]mid=([^&]+)/) || [])[1] || '');
    if (!mid) { res.writeHead(400); res.end('{"error":"no mid"}'); return; }
    try {
      const data = await fetchQQPlayUrl(mid);
      res.end(JSON.stringify(data));
    } catch (e) { res.writeHead(404); res.end(JSON.stringify({ error: String(e.message || e) })); }
    return;
  }
  if (url.startsWith('/api/qqmusic')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const hasCookie = !!getQQCookie();
    const hit = getCached('qq');
    if (hit) { res.end(JSON.stringify({ ...hit, hasCookie })); return; }
    try {
      const data = await fetchQQPlaylist();
      setCached('qq', data);
      res.end(JSON.stringify({ ...data, hasCookie }));
    } catch (e) { res.writeHead(502); res.end(JSON.stringify({ error: String(e.message || e) })); }
    return;
  }

  /* ---- 管理后台登录：密码比对 + 防爆破（连续错 5 次锁 15 分钟） ---- */
  if (url.startsWith('/api/admin/login') && req.method === 'POST') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const ip = String(req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '').replace(/^::1$/, 'local');
      const fail = loginFails.get(ip);
      if (fail && fail.lockUntil && fail.lockUntil > Date.now()) {
        res.writeHead(429);
        res.end(JSON.stringify({ error: 'locked', retry: Math.ceil((fail.lockUntil - Date.now()) / 1000) }));
        return;
      }
      const { password } = JSON.parse(await readBody(req) || '{}');
      if (!password || typeof password !== 'string') { res.writeHead(400); res.end('{"error":"no password"}'); return; }
      const adminPwd = getAdminPassword();
      if (!adminPwd || sha256(password) !== sha256(adminPwd)) {
        const f = loginFails.get(ip) || { count: 0, lockUntil: 0 };
        f.count += 1;
        if (f.count >= LOGIN_MAX_FAILS) { f.lockUntil = Date.now() + LOGIN_LOCK_MS; f.count = 0; }
        loginFails.set(ip, f);
        res.writeHead(401); res.end(JSON.stringify({ error: 'wrong password', left: LOGIN_MAX_FAILS - f.count }));
        return;
      }
      loginFails.delete(ip); // 登录成功清空失败记录
      cleanTokens();
      const token = crypto.randomBytes(24).toString('hex');
      tokens.set(token, Date.now() + TOKEN_TTL);
      res.end(JSON.stringify({ ok: true, token }));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message || e) })); }
    return;
  }

  /* ---- 内容读写：GET 公开，POST 需要登录 token ---- */
  if (url.startsWith('/api/content')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'POST') {
      cleanTokens();
      const token = (req.headers['x-admin-token'] || '').trim();
      if (!token || !tokens.has(token)) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
      try {
        const body = JSON.parse(await readBody(req));
        if (!body || typeof body !== 'object' || !Array.isArray(body.articles)) {
          res.writeHead(400); res.end('{"error":"bad content"}'); return;
        }
        tokens.set(token, Date.now() + TOKEN_TTL); // 续期
        writeContentData(body);
        res.end(JSON.stringify({ ok: true }));
      } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message || e) })); }
      return;
    }
    const data = readContentData();
    if (!data) { res.writeHead(404); res.end('{"error":"no content"}'); return; }
    res.end(JSON.stringify(data));
    return;
  }

  /* ---- 留言评论：GET 公开读取，POST 任何人可留言（限流：每 IP 3 分钟 1 条），DELETE 需管理 token ---- */
  if (url.startsWith('/api/comments')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
    const readComments = () => {
      const d = readJSONFile(COMMENTS_FILE);
      return d && typeof d.pages === 'object' ? d : { pages: {} };
    };
    const page = url.startsWith('/api/comments?')
      ? decodeURIComponent((url.match(/[?&]page=([^&]+)/) || [])[1] || '')
      : '';
    const RATE_MS = 3 * 60 * 1000; // 限流：3 分钟
    const ip = String(req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '').replace(/^::1$/, 'local');

    if (req.method === 'GET') {
      if (!page) { res.writeHead(400); res.end('{"error":"no page"}'); return; }
      const store = readComments();
      const list = (store.pages[page] || []).slice().sort((a, b) => b.ts - a.ts);
      res.end(JSON.stringify({ list }));
      return;
    }

    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const { page: p, name, text } = body;
        if (!p || typeof p !== 'string' || p.length > 60) { res.writeHead(400); res.end('{"error":"bad page"}'); return; }
        const n = String(name || '').trim().slice(0, 16) || '路过的猫猫';
        const t = String(text || '').trim().slice(0, 500);
        if (!t) { res.writeHead(400); res.end('{"error":"empty text"}'); return; }
        /* 限流：每个 IP 3 分钟最多 1 条 */
        const last = commentRate.get(ip) || 0;
        if (Date.now() - last < RATE_MS) {
          res.writeHead(429);
          res.end(JSON.stringify({ error: 'rate_limited', retry: Math.ceil((RATE_MS - (Date.now() - last)) / 1000) }));
          return;
        }
        const store = readComments();
        if (!store.pages[p]) store.pages[p] = [];
        store.pages[p].push({
          id: crypto.randomBytes(8).toString('hex'),
          name: n, text: t, ts: Date.now(),
        });
        fs.writeFileSync(COMMENTS_FILE, JSON.stringify(store, null, 2));
        commentRate.set(ip, Date.now());
        if (commentRate.size > 5000) commentRate.clear(); // 防内存膨胀
        res.end(JSON.stringify({ ok: true }));
      } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message || e) })); }
      return;
    }

    if (req.method === 'DELETE') {
      cleanTokens();
      const token = (req.headers['x-admin-token'] || '').trim();
      if (!token || !tokens.has(token)) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const { page: p, id } = body;
        if (!p || !id) { res.writeHead(400); res.end('{"error":"bad params"}'); return; }
        const store = readComments();
        store.pages[p] = (store.pages[p] || []).filter((c) => c.id !== id);
        fs.writeFileSync(COMMENTS_FILE, JSON.stringify(store, null, 2));
        res.end(JSON.stringify({ ok: true }));
      } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message || e) })); }
      return;
    }
    res.writeHead(405); res.end('{"error":"method"}');
    return;
  }

  if (url.startsWith('/api/bilibili')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const hit = getCached('bili');
    if (hit) { res.end(JSON.stringify(hit)); return; }
    try {
      const data = await fetchBilibili();
      setCached('bili', data);
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(502); res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }

  if (url.startsWith('/api/steam')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const hit = getCached('steam');
    if (hit) { res.end(JSON.stringify(hit)); return; }
    try {
      const data = await fetchSteam();
      setCached('steam', data);
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(502); res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }

  serveStatic(req, res, url);
});

server.listen(PORT, () => {
  console.log(`圣光猫猫博客已启动 ➜ http://localhost:${PORT}`);
  console.log(`  B站接口:  /api/bilibili`);
  console.log(`  Steam接口: /api/steam`);
});
