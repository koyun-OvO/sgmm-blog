/* ============================================================
   外壳脚本：常驻导航 + 内容区 iframe + 播放器跨页通信
   音乐播放器跑在外壳里（永不重载），子页面通过 postMessage
   控制它，所以切换任何子界面音乐都不会断。
   ============================================================ */
(function(){
  const stage = document.getElementById('stage');
  const nav = document.querySelector('nav');
  const links = Array.prototype.slice.call(document.querySelectorAll('.nav-links a[data-go]'));
  const logoLink = document.querySelector('.logo[data-go]');

  /* 导航高度 → iframe 顶部偏移（移动端样式变化时也自动贴合） */
  function syncNavH(){
    if(!nav) return;
    document.documentElement.style.setProperty('--navh', nav.offsetHeight + 'px');
  }
  syncNavH();
  window.addEventListener('resize', syncNavH);
  window.addEventListener('orientationchange', () => setTimeout(syncNavH, 200));

  function normalize(url){
    if(!url) return 'home.html';
    const f = String(url).split('?')[0].split('/').pop();
    if(!f || f === 'index.html' || f === 'home.html') return 'home.html';
    return f;
  }

  /* iframe 内跳转时 src 属性不会变，所以要自己记当前页 */
  let curUrl = 'home.html';

  /* 地址栏用 #articles 这类 hash 记住当前页，刷新不会掉回首页 */
  function writeHash(url){
    try{
      const h = '#' + url.replace(/\.html$/, '');
      history.replaceState(null, '', h === '#home' ? location.pathname : h);
    }catch(e){}
  }

  (function restoreFromHash(){
    const h = (location.hash || '').replace(/^#/, '').trim();
    if(!h) return;
    const target = h.indexOf('.html') > 0 ? h : h + '.html';
    if(!/^[a-z0-9_-]+\.html$/i.test(target)) return;
    if(target === 'home.html') return;
    curUrl = target;
    stage.setAttribute('src', target);
  })();

  function go(url){
    const target = normalize(url);
    if(target === curUrl) return;
    curUrl = target;
    stage.setAttribute('src', target);
    writeHash(target);
  }

  function markActive(url){
    let f = normalize(url);
    if(f === 'article.html') f = 'articles.html';   /* 文章详情归属「文章」 */
    if(f === 'admin.html') return;
    links.forEach(a => a.classList.toggle('active', a.getAttribute('data-go') === f));
  }

  links.forEach(a => a.addEventListener('click', e => { e.preventDefault(); go(a.getAttribute('data-go')); }));
  if(logoLink) logoLink.addEventListener('click', e => { e.preventDefault(); go('home.html'); });

  /* ---------------- 子页面消息 ---------------- */
  function reply(source, id, value){
    try { source.postMessage({ sg:'music', type:'res', id:id, value:value }, '*'); } catch(e){}
  }

  function handleMusic(d, source){
    const api = window.__musicAPI;
    if(!api){ reply(source, d.id, null); return; }
    const a0 = d.args && d.args[0];
    switch(d.cmd){
      case 'loadPlaylist':
        api.loadPlaylist().then(() => { pushState(true); reply(source, d.id, api.getPlaylist() || []); })
                          .catch(() => reply(source, d.id, []));
        break;
      case 'playSong':  api.playSong(a0 || 0); reply(source, d.id, true); break;
      case 'playNow':   api.playNow(a0 || {}); reply(source, d.id, true); pushState(true); break;
      case 'playList':  api.playList(Array.isArray(a0) ? a0 : [], (d.args && d.args[1]) || 0); reply(source, d.id, true); pushState(true); break;
      case 'toggle':    api.toggle();          reply(source, d.id, true); break;
      case 'pause':     api.pause();           reply(source, d.id, true); break;
      case 'resume':    api.resume();          reply(source, d.id, true); break;
      case 'next':      api.next();            reply(source, d.id, true); break;
      case 'setVolume': api.setVolume(a0);     reply(source, d.id, true); break;
      case 'setMode':   api.setMode(a0);       reply(source, d.id, true); break;
      case 'seek':      api.seek(a0);          reply(source, d.id, true); break;
      case 'getMode':   reply(source, d.id, api.getMode()); break;
      case 'getRecent': reply(source, d.id, api.getRecent()); break;
      case 'getProgress': reply(source, d.id, api.getProgress()); break;
      case 'getIndex':  reply(source, d.id, api.getIndex()); break;
      case 'getCurrent':reply(source, d.id, api.getCurrent()); break;
      case 'isPlaying': reply(source, d.id, api.isPlaying()); break;
      case 'getPlaylist': reply(source, d.id, api.getPlaylist() || []); break;
      default: reply(source, d.id, null);
    }
  }

  window.addEventListener('message', e => {
    const d = e.data;
    if(!d || !d.sg) return;
    if(d.sg === 'page'){ curUrl = normalize(d.url); markActive(d.url); writeHash(curUrl); return; }
    if(d.sg === 'music'){ handleMusic(d, e.source); return; }
  });

  /* 把播放器状态推给子页面（歌单页高亮/音条依赖它） */
  let lastKey = '';
  function pushState(force){
    const api = window.__musicAPI;
    if(!api || !stage.contentWindow) return;
    const plist = api.getPlaylist() || [];
    const st = { sg:'music', type:'state', i:api.getIndex(), playing:api.isPlaying(), plist:plist, volume:api.getVolume() };
    const key = JSON.stringify([st.i, !!st.playing, plist.length]);
    if(!force && key === lastKey) return;
    lastKey = key;
    try { stage.contentWindow.postMessage(st, '*'); } catch(e){}
  }

  if(window.__musicAPI && window.__musicAPI.onUpdate){
    window.__musicAPI.onUpdate(() => pushState(false));
  }

  stage.addEventListener('load', () => {
    markActive(curUrl);
    setTimeout(() => pushState(true), 60);
  });

  /* 键盘 ←/→ 切歌（外壳层面统一接管） */
  document.addEventListener('keydown', e => {
    if(!window.__musicAPI) return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if(tag === 'input' || tag === 'textarea') return;
    if(e.key === 'ArrowRight') window.__musicAPI.next();
  });

  /* 首屏：确保 pushState 在播放器就绪后至少推一次 */
  setTimeout(() => pushState(true), 600);
  setTimeout(() => pushState(true), 1600);
})();
