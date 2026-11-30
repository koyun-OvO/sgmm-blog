/* /api/music/search —— 网易云音乐搜索（公开接口 + 外链播放）
   GET ?kw=关键词 → 最多 20 首试听；外链 outer/url 对无版权限制的歌曲可用
   结果边缘缓存 10 分钟 */
import { json, cachedJson, fetchText } from '../_lib.js';

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const kw = (u.searchParams.get('kw') || '').trim().slice(0, 60);
  if (!kw) return json({ error: 'no keyword' }, 400);
  return cachedJson(request, 'musicsearch:' + encodeURIComponent(kw), async () => {
    const api = 'https://music.163.com/api/search/get/web?s=' + encodeURIComponent(kw) + '&type=1&limit=20';
    const txt = await fetchText(api, 12000, {
      'Referer': 'https://music.163.com',
      'Cookie': 'appver=2.9.7',
      'X-Real-IP': '116.25.146.177',
    });
    if (u.searchParams.get('debug') === '1') return { debug: txt.slice(0, 600) };
    let d;
    try { d = JSON.parse(txt); } catch (e) { throw new Error('bad upstream'); }
    const songs = (d.result && d.result.songs) || [];
    return {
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
  });
}
