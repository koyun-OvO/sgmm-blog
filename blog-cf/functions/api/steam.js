/* /api/steam —— Steam 全家桶数据（官方 API + 个人主页 + 留言板，10 分钟边缘缓存）
   实测：api.steampowered.com 与 steamcommunity.com 在 CF 边缘均可直连 */
import { json, fetchText, cachedJson } from './_lib.js';

const STEAM_ID = '76561199029020603';
const PROFILE_URL = `https://steamcommunity.com/profiles/${STEAM_ID}/`;

const STATES = ['离线', '在线', '忙碌', '离开', '打盹', '寻找交易', '寻找游玩'];

function decodeHtml(s) {
  return (s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/* 官方 API：最近游玩 + 个人信息 + 拥有游戏总数/总时长 */
async function fetchOfficial(key) {
  const out = {};
  try {
    const p = JSON.parse(await fetchText(
      `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(key)}&steamids=${STEAM_ID}`,
      12000
    ));
    const pl = (p.response && p.response.players && p.response.players[0]) || {};
    out.name = pl.personaname || '';
    out.avatar = pl.avatarfull || pl.avatarmedium || '';
    out.state = STATES[pl.personastate] || '离线';
    out.playing = pl.gameextrainfo || '';
    out.profileUrl = pl.profileurl || PROFILE_URL;
  } catch (e) { /* 信息缺失不致命 */ }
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
  try {
    const o = JSON.parse(await fetchText(
      `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key)}&steamid=${STEAM_ID}&include_played_free_games=1`,
      20000
    ));
    const gl = (o.response && o.response.games) || [];
    out.totalGames = (o.response && o.response.game_count) || gl.length;
    out.totalHours = Math.round(gl.reduce((s, x) => s + (x.playtime_forever || 0), 0) / 60);
  } catch (e) { /* 总时长拿不到就算了 */ }
  return out;
}

/* 主页 HTML：个人资料摘要 */
async function fetchSummary() {
  const html = await fetchText(PROFILE_URL, 15000, {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  });
  if (/Access Denied/i.test(html.slice(0, 500))) throw new Error('steam denied');
  const m = html.match(/profile_summary[^>]*>([\s\S]*?)<\/div>/);
  return m ? decodeHtml(m[1]).slice(0, 200) : '';
}

/* 留言板：comment render 接口（JSON.comments_html 里解析最新几条） */
async function fetchComments(count = 5) {
  const raw = await fetchText(
    `https://steamcommunity.com/comment/Profile/render/${STEAM_ID}/-1?start=0&count=${count}`,
    15000,
    {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'X-Requested-With': 'SteamOverlay',
      'Referer': PROFILE_URL,
    }
  );
  const d = JSON.parse(raw);
  const html = d.comments_html || '';
  /* 每条评论以 <div ... class="commentthread_comment ..." id="comment_xxx"> 开头 */
  const starts = [];
  const re = /<div[^>]*class="commentthread_comment[^"]*"[^>]*id="comment_\d+"/g;
  let m;
  while ((m = re.exec(html))) starts.push(m.index);
  const chunks = starts.map((s, i) => html.slice(s, starts[i + 1] || html.length));
  const fmt = (ts) => {
    try {
      const dt = new Date(Number(ts) * 1000);
      const p = (n) => String(n).padStart(2, '0');
      return `${dt.getFullYear()}.${p(dt.getMonth() + 1)}.${p(dt.getDate())} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
    } catch (e) { return ''; }
  };
  return chunks.map((c) => {
    const author = (c.match(/commentthread_author_link[^>]*>[\s\S]*?<bdi>([^<]+)<\/bdi>/) || c.match(/commentthread_author_link[^>]*>[\s\S]*?<span[^>]*>([^<]+)</) || [])[1] || '';
    const text = decodeHtml((c.match(/commentthread_comment_text[^>]*>([\s\S]*?)<\/div>/) || [])[1]).slice(0, 120);
    const ts = (c.match(/data-timestamp="(\d+)"/) || [])[1] || '';
    return { author: author.trim(), text, time: fmt(ts) };
  }).filter((x) => x.text);
}

async function fetchSteam(env) {
  /* 1) 官方 API 主体（games 优先；没有 key 或失败则走主页抓取兜底） */
  let data = { name: '', games: [], state: '', playing: '', summary: '', comments: [] };
  if (env && env.STEAM_API_KEY) {
    try { data = Object.assign(data, await fetchOfficial(env.STEAM_API_KEY)); } catch (e) { /* 继续 */ }
  }
  /* 2) 摘要 */
  try { data.summary = await fetchSummary(); } catch (e) { /* 可空 */ }
  /* 3) 留言板最新几条 */
  try { data.comments = await fetchComments(5); } catch (e) { /* 可空 */ }
  /* 4) games 兜底：主页 HTML 抓取 */
  if (!data.games || !data.games.length) {
    try {
      const html = await fetchText(PROFILE_URL, 15000, { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept-Language': 'zh-CN,zh;q=0.9' });
      if (!/Access Denied/i.test(html.slice(0, 500))) {
        const rows = [];
        const re = /<a class="gameListRowItem[^"]*"\s+href="([^"]+)"[\s\S]*?gameListRowItemName">\s*([^<]+?)\s*<[\s\S]*?gameListRowHours[^>]*>\s*([\s\S]*?)\s*<\/div>/g;
        let m;
        while ((m = re.exec(html)) && rows.length < 5) rows.push({ name: m[2], hours: m[3].replace(/<[^>]+>/g, '').trim(), link: m[1], icon: '' });
        if (rows.length) data.games = rows;
        if (!data.name) data.name = (html.match(/id="personaName"[^>]*>([^<]+)</) || [])[1] || '';
        if (!data.summary) { const sm = html.match(/profile_summary[^>]*>([\s\S]*?)<\/div>/); if (sm) data.summary = decodeHtml(sm[1]).slice(0, 200); }
      }
    } catch (e) { /* 全兜底失败 */ }
  }
  if (!data.games.length && !data.summary && !(data.comments || []).length) throw new Error('all steam sources failed');
  return data;
}

export async function onRequestGet({ request, env }) {
  try {
    return await cachedJson(request, 'steam', () => fetchSteam(env));
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
