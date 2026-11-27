/* /api/bilibili —— B 站最新投稿（RSSHub 镜像矩阵 + 主页 HTML 兜底，10 分钟边缘缓存） */
import { json, fetchText, parseItem, decodeXml, cachedJson } from './_lib.js';

const BILI_MID = '92393577';
const RSS_MIRRORS = [
  `https://rsshub.rssforever.com/bilibili/user/video/${BILI_MID}`,
  `https://hub.slarker.me/bilibili/user/video/${BILI_MID}`,
  `https://rsshub.app/bilibili/user/video/${BILI_MID}`,
  `https://rsshub.ktachibana.party/bilibili/user/video/${BILI_MID}`,
];

/* 时间戳 → 2026-11-27；播放量 → 万格式 */
function biliDate(ts) {
  const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function biliPlay(v) {
  if (v == null) return '';
  if (v >= 10000) return (Math.round(v / 1000) / 10) + '万';
  return String(v);
}
/* 备用播放量来源：空间页 HTML 内嵌 vlist（每项自带 play 字段） */
async function fetchPlayMap() {
  try {
    const html = await fetchText(`https://space.bilibili.com/${BILI_MID}/video`, 10000, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
      'Referer': 'https://www.bilibili.com/',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    });
    const m = html.match(/"vlist":\[([\s\S]*?)\]}/);
    if (!m) return {};
    const vlist = JSON.parse('[' + m[1] + ']');
    const map = {};
    vlist.forEach((v) => { if (v.bvid && v.play != null) map[v.bvid] = v.play; });
    return map;
  } catch (e) { return {}; }
}

/* RSS 只有标题/日期/封面，逐个补精确日期 + 播放量（view 接口 → 空间页 vlist 兜底） */
async function enrich(items) {
  const playMap = await fetchPlayMap();
  return Promise.all(items.map(async (it) => {
    const bvid = (it.link.match(/BV[0-9A-Za-z]+/) || [])[0];
    if (bvid && playMap[bvid] != null && !it.play) it = Object.assign({}, it, { play: biliPlay(playMap[bvid]) });
    try {
      if (!bvid) return it;
      const raw = await fetchText('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid, 8000, {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
        'Referer': 'https://www.bilibili.com/',
      });
      const d = JSON.parse(raw);
      if (d.code !== 0 || !d.data) return it;
      return Object.assign({}, it, { date: biliDate(d.data.pubdate), play: biliPlay(d.data.stat && d.data.stat.view) });
    } catch (e) { return it; }
  }));
}

async function fetchBilibili() {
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
      if (items.length) return { source: 'rsshub', name, videos: await enrich(items) };
    } catch (e) { /* 换下一个镜像 */ }
  }
  // 通道2：B 站主页 HTML 内嵌 JSON（Cloudflare 边缘在境外，直连 B 站没问题）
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

export async function onRequestGet({ request }) {
  try {
    return await cachedJson(request, 'bili', fetchBilibili);
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
}
