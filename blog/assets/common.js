/* 公共脚本：花瓣背景 / toast / 播放器 / 返回顶部 / 内容加载 */
/* 全站版本号：页脚自动显示（每次推送末位+1，只改这一处即可） */
window.SG_VERSION='0.7.9';
/* 内容加载器：部署在服务器上时优先读线上数据（管理后台保存的），本地打开时读 assets/content.js */
window.loadContent=async function(){
  try{
    const r=await fetch('api/content',{cache:'no-store'});
    if(r.ok){
      const d=await r.json();
      if(d&&Array.isArray(d.articles))return d;
    }
  }catch(e){/* 本地 file:// 或纯静态托管：走下面的静态数据 */}
  return window.BLOG_CONTENT;
};
/* 是否被外壳（index.html）用 iframe 承载：是则音频交给外壳，本页只做代理 */
window.__IN_FRAME__ = (window.top !== window.self);
(function(){
  const IN_FRAME = window.__IN_FRAME__;

  /* ---- iframe 内适配：隐藏本页导航/播放器/背景，改由外壳统一提供 ---- */
  if(IN_FRAME){
    document.documentElement.classList.add('in-frame');
    /* 站内链接继续在 iframe 内跳转（外壳不重载 → 音乐不断）；
       指向外壳自身的 index.html 改成内容页 home.html，避免套娃 */
    document.querySelectorAll('a[href]').forEach(a=>{
      const h=a.getAttribute('href');
      if(!h)return;
      if(h==='index.html'||h==='./index.html'||h==='/'||h==='./')a.setAttribute('href','home.html');
    });
    /* 告诉外壳当前页，用于导航高亮 */
    try{
      window.parent.postMessage({
        sg:'page',
        page:document.body.dataset.page||'',
        url:(location.pathname.split('/').pop()||'home.html')
      },'*');
    }catch(e){}
  }

  /* 花瓣 */
  const petalBox=document.getElementById('petals');
  if(petalBox){
    const colors=['#f9c3d6','#f48fb8','#cbbcf0','#a9e5da','#ffd9e6'];
    for(let i=0;i<12;i++){
      const p=document.createElement('div');
      p.className='petal';
      p.style.left=(Math.random()*100)+'%';
      p.style.background=colors[Math.floor(Math.random()*colors.length)];
      p.style.animationDuration=(14+Math.random()*16)+'s';
      p.style.animationDelay=(-Math.random()*24)+'s';
      p.style.width=p.style.height=(6+Math.random()*7)+'px';
      p.style.opacity=.25+Math.random()*.3;
      petalBox.appendChild(p);
    }
  }

  /* 侧边「页内位置」导航：标记 [data-snav] 的区块，滚动时自动高亮当前位置 */
  const secs=[...document.querySelectorAll('[data-snav]')];
  if(secs.length>=1){   /* 单区块页也显示一个点 */
    const sideNav=document.createElement('div');
    sideNav.className='side-nav';
    sideNav.innerHTML=secs.map((el,i)=>
      `<a href="javascript:void(0)" data-i="${i}"><span class="s-dot"></span><span class="s-txt">${el.getAttribute('data-snav')}</span></a>`).join('');
    document.body.appendChild(sideNav);
    const links=[...sideNav.querySelectorAll('a')];
    links.forEach((a,i)=>a.addEventListener('click',()=>{
      secs[i].scrollIntoView({behavior:'smooth',block:'start'});
    }));
    let curIdx=0;
    const spy=new IntersectionObserver(es=>{
      es.forEach(e=>{
        if(e.isIntersecting){
          curIdx=secs.indexOf(e.target);
          links.forEach((l,k)=>l.classList.toggle('on',k===curIdx));
        }
      });
    },{rootMargin:'-25% 0px -65% 0px'});
    secs.forEach(el=>spy.observe(el));
    window.addEventListener('scroll',()=>{ /* 兜底：滚到顶部时高亮第一项 */
      if(scrollY<120)links.forEach((l,k)=>l.classList.toggle('on',k===0));
    },{passive:true});
  }

  /* toast */
  const toastEl=document.getElementById('toast');
  let toastTimer;
  window.toast=function(msg){
    if(!toastEl)return;
    toastEl.textContent=msg;toastEl.classList.add('show');
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>toastEl.classList.remove('show'),2600);
  };

  /* 音乐播放器：本地音源（assets/music/ 目录，服务端自动扫描）
     把 mp3/m4a/flac 等音频文件放进 blog/assets/music/ 即自动出现，
     播放时头像律动环跟着真实频谱跳动。 */
  /* 音乐播放器：本地音源（assets/music/ 目录，服务端自动扫描）
     把 mp3/m4a/flac 等音频文件放进 blog/assets/music/ 即自动出现。
     可靠性优先：单个 audio 元素复用，默认直出；频谱分析器只在
     用户手势下、且 AudioContext 确实处于 running 时才接入，
     避免「音频被路由进挂起的上下文 → 时间在走但没声音」。 */
  const disc=document.getElementById('disc');

  /* ============================================================
     iframe 内：播放器代理。真正的 audio 元素和 UI 都在外壳里，
     这里只把调用转成 postMessage，因此切任何子界面音乐都不会断。
     ============================================================ */
  if(IN_FRAME){
    let cache={i:-1,playing:false,plist:[],volume:.7};
    const cbs=[];
    let reqId=0;
    const pending=new Map();
    function send(cmd,args){
      return new Promise(res=>{
        const id=++reqId;
        pending.set(id,res);
        try{ window.parent.postMessage({sg:'music',id:id,cmd:cmd,args:args||null},'*'); }
        catch(e){ pending.delete(id); res(null); return; }
        setTimeout(()=>{ if(pending.has(id)){pending.delete(id);res(null)} },6000);
      });
    }
    /* 假频谱分析器：外壳把 captureStream 的分析数据每 90ms 推过来，
       本页律动环照常调 getByteFrequencyData，拿到的就是真实频谱 */
    const beatFreq=new Uint8Array(64);
    window.__musicAnalyser={
      getByteFrequencyData(arr){
        for(let i=0;i<arr.length;i++)arr[i]=i<beatFreq.length?beatFreq[i]:0;
      }
    };
    window.addEventListener('message',e=>{
      const d=e.data;
      if(!d||d.sg!=='music')return;
      if(d.type==='res'){
        const r=pending.get(d.id);
        if(r){pending.delete(d.id);r(d.value)}
        return;
      }
      if(d.type==='beat'){
        const f=d.freq||[];
        for(let i=0;i<beatFreq.length;i++)beatFreq[i]=f[i]||0;
        return;
      }
      if(d.type==='state'){
        cache={
          i:(typeof d.i==='number'?d.i:-1),
          playing:!!d.playing,
          plist:Array.isArray(d.plist)?d.plist:[],
          volume:(typeof d.volume==='number'?d.volume:.7)
        };
        /* 让本页的头像律动环知道「现在在放歌」（真实频谱在外壳里，这里用模拟节拍） */
        window.__musicPlaying=cache.playing;
        window.__musicAnalyser=null;
        cbs.forEach(cb=>{try{cb({index:cache.i,playing:cache.playing,plist:cache.plist})}catch(err){}});
      }
    });
    window.__musicAPI={
      async       loadPlaylist(){
        const v=await send('loadPlaylist');
        if(Array.isArray(v))cache.plist=v;
        return cache.plist;
      },
      playSong:(i)=>send('playSong',[i||0]),
      playNow:(t)=>send('playNow',[t||{}]),
      playList:(arr,i)=>send('playList',[arr||[],i||0]),
      toggle:()=>send('toggle'),
      pause:()=>send('pause'),
      resume:()=>send('resume'),
      next:()=>send('next'),
      getIndex:()=>cache.i,
      isPlaying:()=>cache.playing,
      getPlaylist:()=>cache.plist,
      getCurrent:()=>send('getCurrent'),
      hasAudio:()=>cache.i>=0,
      setVolume:(v)=>send('setVolume',[v]),
      getVolume:()=>cache.volume,
      setMode:(m)=>send('setMode',[m]),
      getMode:()=>send('getMode'),
      getRecent:()=>send('getRecent'),
      getProgress:()=>send('getProgress'),
      seek:(s)=>send('seek',[s]),
      onUpdate:(cb)=>{if(typeof cb==='function')cbs.push(cb)}
    };
  }

  if(disc && !IN_FRAME){
    const STATE_KEY='sg_music_state';
    let playing=false,plist=null,pIdx=-1,loadingSong=false;
    let el=null,actx=null,graphTried=false;
    let volume=parseFloat(localStorage.getItem('sg_vol')||'0.7');
    if(!(volume>=0&&volume<=1))volume=.7;
    /* 播放模式：list 列表循环 / order 顺序播放 / single 单曲循环 / shuffle 随机 */
    let playMode=localStorage.getItem('sg_play_mode')||'list';
    const RECENT_KEY='sg_recent';
    function pushRecent(s){
      try{
        const arr=JSON.parse(localStorage.getItem(RECENT_KEY)||'[]').filter(x=>x&&x.url!==s.url);
        arr.unshift({name:s.name,url:s.url,cover:s.cover||'',artist:s.artist||'',t:Date.now()});
        localStorage.setItem(RECENT_KEY,JSON.stringify(arr.slice(0,80)));
      }catch(e){}
    }
    function getRecent(){try{return JSON.parse(localStorage.getItem(RECENT_KEY)||'[]')}catch(e){return []}}
    const pBtn=document.getElementById('pBtn'),
          pTitle=document.getElementById('pTitle')||document.querySelector('.p-title'),
          pSub=document.getElementById('pSub'),
          pBar=document.getElementById('pBar');
    let stateCbs=[];
    function notify(){stateCbs.forEach(cb=>{try{cb({index:pIdx,playing,plist})}catch(e){}})}

    function loadSavedState(){try{return JSON.parse(localStorage.getItem(STATE_KEY)||'null')}catch(e){return null}}
    function saveState(){
      try{localStorage.setItem(STATE_KEY,JSON.stringify({
        i:pIdx,t:el?el.currentTime:0,playing,
        plist:plist?plist.map(x=>({name:x.name,url:x.url,cover:x.cover||'',artist:x.artist||''})):[]
      }))}catch(e){}
    }

    /* 单一 audio 元素：切歌改 src，不重建元素 */
    function audioEl(){
      if(el)return el;
      el=new Audio();
      /* 手机流量友好：只预载时长元数据，真正播放时才流式拉音频（服务端支持 206 分段） */
      el.preload='metadata';
      el.volume=volume;
      let lastSave=0,recover=0;
      const fmtT=sec=>{if(!isFinite(sec)||sec<0)return '0:00';const m=Math.floor(sec/60),s=Math.floor(sec%60);return m+':'+String(s).padStart(2,'0')};
      el.addEventListener('timeupdate',()=>{
        if(el.duration){
          if(pBar)pBar.style.width=(el.currentTime/el.duration*100)+'%';
          /* 实时时间：能一眼看出「是在正常走」还是「卡住了 / 没声」 */
          if(playing&&pSub)pSub.textContent=fmtT(el.currentTime)+'/'+fmtT(el.duration)+' · 第'+(pIdx+1)+'首';
          const now=Date.now();
          if(now-lastSave>1000){lastSave=now;saveState()}
        }
      });
      el.addEventListener('ended',()=>{
        if(playMode==='single'){playSong(pIdx,0);return}
        if(playMode==='order'&&pIdx>=plist.length-1){stopUI();if(pSub)pSub.textContent='列表播放完毕';return}
        if(playMode==='shuffle'&&plist.length>1){
          let n=pIdx;
          while(n===pIdx)n=Math.floor(Math.random()*plist.length);
          playSong(n);return;
        }
        playSong(pIdx+1);
      });
      el.addEventListener('error',()=>{
        if(!el.getAttribute('src'))return;
        stopUI();
        if(pSub)pSub.textContent='音频加载失败';
        toast('这首歌加载失败，检查文件是否存在/完整');
      });
      /* 播放意外中断自愈：浏览器偶发把播放掐断（缓冲/切 tab/系统打断）时，
         只要「逻辑上还在播」就自己拉回来一次，避免「响一下就停」。 */
      el.addEventListener('pause',()=>{
        if(!playing||el.ended)return;
        if(recover>=2)return;
        setTimeout(()=>{
          if(playing&&el.paused&&!el.ended&&el.getAttribute('src')){
            recover++;
            el.play().catch(()=>{});
          }
        },260);
      });
      el.addEventListener('playing',()=>{recover=0});
      /* 卡顿信号 → 立即中止下一首预缓冲，把带宽全部让给当前歌 */
      el.addEventListener('waiting',()=>{if(window.__sgStopPreBuf)window.__sgStopPreBuf()});
      el.addEventListener('stalled',()=>{if(window.__sgStopPreBuf)window.__sgStopPreBuf()});
      /* 缓冲有进展时尝试预缓冲下一首（内部有余量门槛，余量不足自动跳过） */
      el.addEventListener('progress',()=>{if(window.__sgPreBufNext)window.__sgPreBufNext()});
      return el;
    }

    /* ---- 下一首预缓冲（自适应安全策略）----
       原则：绝不抢正在播的歌的带宽。
       1) 仅当当前歌缓冲余量 ≥20 秒、或整首已缓冲完时才预拉下一首；
       2) 当前歌出现 waiting/stalled（网络紧张）→ 立即中止预拉；
       3) 切歌时中止预拉，让新歌独占带宽。
       /api/audio 带 Cache-Control: max-age=3600，预拉的数据会进浏览器
       HTTP 缓存，正式切到该 URL 时直接命中缓存，起播几乎零等待。 */
    let preEl=null,preUrl='';
    function bufAhead(){
      try{
        if(!el)return 0;
        for(let i=0;i<el.buffered.length;i++){
          if(el.buffered.start(i)<=el.currentTime&&el.currentTime<=el.buffered.end(i))
            return el.buffered.end(i)-el.currentTime;
        }
      }catch(e){}
      return 0;
    }
    function stopPreBuf(){
      if(preEl&&preUrl){
        preUrl='';
        try{preEl.pause();preEl.removeAttribute('src');preEl.load()}catch(e){}
      }
    }
    function preBufNext(){
      try{
        if(!el||!playing||!plist||plist.length<2)return;
        const nxt=plist[(pIdx+1)%plist.length];
        if(!nxt||!nxt.url)return;
        const u=proxAudio(nxt.url);
        if(preUrl===u)return;               /* 已经在预拉这首 */
        if(preUrl)stopPreBuf();
        const d=el.duration;
        let full=false;
        try{full=!!(d&&isFinite(d)&&el.buffered.length&&el.buffered.end(el.buffered.length-1)>=d-1.5)}catch(e){}
        if(!full&&bufAhead()<20)return;     /* 余量不足：网络紧张，不预缓冲 */
        if(!preEl){preEl=new Audio();preEl.preload='auto';preEl.muted=true;preEl.volume=0}
        preUrl=u;preEl.src=u;preEl.load();
      }catch(e){}
    }
    window.__sgStopPreBuf=stopPreBuf;
    window.__sgPreBufNext=preBufNext;

    /* 频谱接入已彻底移除：audio 一旦接进 Web Audio 的 AnalyserNode，
       只要 AudioContext 处于 suspended（无手势 / 切 tab / 切页面后），
       音频就会被路由进挂起的上下文 → 时间在走但完全没声音。
       为了保证「一定能听到」，播放链路只走最直接的 el.play()；
       头像律动环在没有真实频谱时自动使用模拟节拍，视觉差异很小。 */
    function tryGraph(){ /* 故意留空：不再改动音频输出路径 */ }
    function kickCtx(){ /* 无需唤醒音频上下文 */ }

    /* ---- 律动环真实频谱（安全方案） ----
       不把 audio 接进 Web Audio（那会改写输出路径，导致无声）。
       而是 captureStream() 复制一份音频流，只做分析、不接输出，
       元素本身照常直出声音；失败则环自动退回模拟节拍。 */
    let beatAna=null,beatBuf=null,beatTimer=null,beatFailed=false;
    function setupBeat(a){
      try{
        if(!a.captureStream)return null;
        const AC=window.AudioContext||window.webkitAudioContext;
        if(!AC)return null;
        const ac=new AC();
        const src=ac.createMediaStreamSource(a.captureStream());
        const ana=ac.createAnalyser();
        ana.fftSize=128;
        ana.smoothingTimeConstant=.72;
        src.connect(ana);            /* 关键：不连 destination，纯分析副本 */
        beatAna=ana;
        beatBuf=new Uint8Array(ana.frequencyBinCount);
        return ana;
      }catch(e){ beatAna=null; return null; }
    }
    function stopBeatLoop(){ if(beatTimer){clearInterval(beatTimer);beatTimer=null} }
    function startBeatLoop(){
      stopBeatLoop();
      if(!beatAna)return;
      const stage=document.getElementById('stage');
      if(!stage)return;              /* 非 iframe 模式（直接访问子页）：ana 已挂在 window 上 */
      beatTimer=setInterval(()=>{
        if(!el||el.paused)return;
        beatAna.getByteFrequencyData(beatBuf);
        try{stage.contentWindow.postMessage({sg:'music',type:'beat',freq:Array.from(beatBuf)},'*')}catch(e){}
      },55);
    }

    function stopUI(){
      playing=false;window.__musicPlaying=false;
      disc.classList.remove('playing');if(pBtn)pBtn.textContent='▶';
      notify();
    }

    /* 唱片位：有封面就贴封面图，否则保持 CSS 唱片样式 */
    function paintDisc(s){
      if(!disc)return;
      const src=s&&(s.cover||s.pic)||'';
      if(src){
        if(disc.dataset.src!==src){
          disc.dataset.src=src;
          disc.classList.add('has-cover');
          disc.innerHTML='<img src="'+src+'" alt="" onerror="this.parentNode.classList.remove(\'has-cover\');this.parentNode.removeAttribute(\'data-src\');this.remove()">';
        }
      }else if(disc.dataset.src){
        disc.dataset.src='';disc.classList.remove('has-cover');disc.innerHTML='';
      }
    }

    async function loadPlaylist(){
      try{
        const r=await fetch('api/music/list',{cache:'no-store'});
        if(r.ok){
          const d=await r.json();
          const t=(d.tracks||[]).map(x=>({name:x.name,url:x.url,cover:x.cover||x.pic||'',artist:x.artist||''}));
          if(t.length){plist=t;return}
        }
      }catch(e){/* 没开服务：走 content.js 兜底清单 */}
      const fb=((window.BLOG_CONTENT&&window.BLOG_CONTENT.music)||[])
        .map(x=>({name:x.name||'未命名',url:x.url,cover:x.cover||x.pic||'',artist:x.artist||''}));
      if(fb.length){plist=fb;return}
      const saved=loadSavedState();
      if(saved&&saved.plist&&saved.plist.length){plist=saved.plist;return}
      throw new Error('empty');
    }

    /* 网易等外链可能 302 到 http:// CDN，https 页面上会被混合内容拦截（手机端尤其）。
       统一升级 https（localhost 本地开发除外）。 */
    const httpsUp=u=>{try{return (typeof u==='string'&&/^http:\/\/(?!localhost)/.test(u))?u.replace(/^http:\/\//,'https://'):u}catch(e){return u}};
    /* httpsUp 只救第一个请求，302 落地的 http 音频在手机浏览器照样被拦（桌面 Chrome 会自动升级）
       → 远端音频走同源代理 /api/audio，由服务端跟随 302 取流；localhost 本地无 CF Functions，保持直连 */
    const RAW_AUDIO=/^https?:\/\/([^/]*\.)?(music\.163\.com|music\.126\.net|injahow\.cn|i-meto\.com|qq\.com|kugou\.com|kugou\.net)\//i;
    const proxAudio=u=>{
      try{
        if(typeof u!=='string'||!u)return u;
        if(u.charAt(0)==='/')return u;
        if(/^https?:\/\/(localhost|127\.)/.test(u))return u;
        if(!RAW_AUDIO.test(u))return httpsUp(u);
        if(/^https?:\/\/(localhost|127\.)/.test(location.href))return httpsUp(u);
        return '/api/audio?u='+encodeURIComponent(u);
      }catch(e){return u}
    };

    function startAudio(s,seekTo){
      const a=audioEl();
      stopPreBuf();           /* 切歌：中止预缓冲，让新歌独占带宽 */
      playing=false;          /* 切歌期间关掉「中断自愈」，避免把上一首拉回来 */
      a.pause();
      a.muted=false;
      a.src=proxAudio(s.url);
      if(pBar)pBar.style.width='0%';
      const setPos=()=>{try{if(seekTo>0)a.currentTime=seekTo}catch(e){}};
      if(seekTo>0){
        if(a.readyState>=1)setPos();
        else a.addEventListener('loadedmetadata',setPos,{once:true});
      }
      const startUI=()=>{
        playing=true;window.__musicPlaying=true;
        disc.classList.add('playing');if(pBtn)pBtn.textContent='❚❚';
        if(pSub)pSub.textContent='正在播放 · '+(pIdx+1)+'/'+plist.length+' · 进度条可拖';
        /* 频谱：首次播放时建立分析副本（安全，不碰输出路径） */
        if(!beatAna&&!beatFailed){
          const ana=setupBeat(a);
          if(!ana)beatFailed=true;
          else if(!IN_FRAME)window.__musicAnalyser=ana;
        }
        if(IN_FRAME&&beatAna)startBeatLoop();
        saveState();notify();
      };
      return a.play().then(startUI).catch(()=>{
        /* 自动播放被拦：静音先把画面跑起来（不显示「点击任意处」提示），
           armGesture 会在用户首次点击任意位置时自动开声 */
        a.muted=true;
        return a.play().then(()=>{startUI();armGesture();});
      });
    }

    /* ---- 自动播放支持 ----
       浏览器规则：没有用户手势不允许出声。所以策略是
       「打开就尝试自动播 → 被拦则挂一次性手势监听 → 用户点页面任何地方立刻续上」。 */
    let pendingResume=null,gestureArmed=false,lastGestureAt=0;
    function armGesture(){
      if(gestureArmed)return;
      gestureArmed=true;
      const go=()=>{
        document.removeEventListener('pointerdown',go,true);
        document.removeEventListener('touchstart',go,true);
        document.removeEventListener('keydown',go,true);
        gestureArmed=false;
        try{if(el)el.muted=false}catch(e){}   /* 静音自动播的，这次点击把声音放开 */
        if(playing&&!el.muted)return;
        lastGestureAt=Date.now();
        window.__musicAPI.resume();
      };
      document.addEventListener('pointerdown',go,true);
      document.addEventListener('touchstart',go,true);
      document.addEventListener('keydown',go,true);
    }

    async function playSong(i,seekTo){
      if(loadingSong||!plist||!plist.length)return;
      loadingSong=true;
      let s=null;
      try{
        pIdx=((i%plist.length)+plist.length)%plist.length;
        s=plist[pIdx];
        if(pTitle){pTitle.textContent=s.name;if(window.__sgMarquee)window.__sgMarquee(pTitle)}
        paintDisc(s);
        if(pSub)pSub.textContent=seekTo>0?'接续播放中…':'加载中…';
        await startAudio(s,seekTo||0);
        pushRecent(s);
      }catch(e){
        stopUI();
        /* 自动播放被拦截：保留进度，等第一次点击自动续播 */
        pendingResume={i:pIdx,t:(el?el.currentTime:0)||seekTo||0};
        if(pSub)pSub.textContent='即将开始播放…';   /* 短文案，避免播放器气泡被撑高 */
        armGesture();
        saveState();
      }finally{
        loadingSong=false;
      }
    }

    window.__musicAPI={
      loadPlaylist,
      playSong:(i)=>playSong(i),
      pause:()=>{if(el)el.pause();stopUI();saveState()},
      resume:async()=>{
        if(!el||!el.getAttribute('src')){
          await playSong(pIdx<0?0:pIdx,pendingResume?pendingResume.t:0);
          return;
        }
        try{
          try{el.muted=false}catch(e){}
          await el.play();
          playing=true;window.__musicPlaying=true;
          disc.classList.add('playing');if(pBtn)pBtn.textContent='❚❚';
          if(pSub)pSub.textContent='正在播放 · '+(pIdx+1)+'/'+plist.length+' · 进度条可拖';
          saveState();notify();
        }catch(e){
          stopUI();
          if(pSub)pSub.textContent='点 ▶ 继续播放';
        }
      },
      toggle:async()=>{
        /* 刚被「手势续播」拉起来时，同一次点击不要再把它暂停掉 */
        if(Date.now()-lastGestureAt<420)return;
        if(!plist){
          try{await loadPlaylist()}catch(e){toast('assets/music/ 里还没有音频文件～');return}
        }
        if(playing){window.__musicAPI.pause();return}
        if(el&&el.getAttribute('src'))window.__musicAPI.resume();
        else playSong(pIdx<0?0:pIdx);
      },
      next:()=>{if(plist)playSong((pIdx<0?-1:pIdx)+1)},
      /* 立即插播：把曲目插到当前歌后面并马上播（搜歌页用） */
      playNow:async(t)=>{
        if(!t||!t.url)return false;
        const item={name:t.name||'未命名',url:t.url,cover:t.cover||'',artist:t.artist||''};
        if(!plist||!plist.length){plist=[item];pIdx=-1}
        else plist.splice(Math.min(pIdx+1,plist.length),0,item);
        await playSong(pIdx+1);
        return true;
      },
      getIndex:()=>pIdx,
      isPlaying:()=>playing,
      getPlaylist:()=>plist,
      getCurrent:()=>{
        const t=(plist&&pIdx>=0)?plist[pIdx]:null;
        return t?{name:t.name,url:t.url,cover:t.cover||'',artist:t.artist||''}:null;
      },
      hasAudio:()=>!!(el&&el.getAttribute('src')),
      /* 整列表播放：把当前队列替换成传入列表，从第 i 首开始 */
      playList:(arr,i)=>{
        if(!Array.isArray(arr)||!arr.length)return false;
        plist=arr.map(x=>({name:x.name||'未命名',url:x.url||'',cover:x.cover||'',artist:x.artist||''})).filter(x=>x.url);
        if(!plist.length)return false;
        saveState();notify();
        return playSong(Math.max(0,i||0));
      },
      setMode:(m)=>{playMode=['list','order','single','shuffle'].includes(m)?m:'list';localStorage.setItem('sg_play_mode',playMode);notify()},
      getMode:()=>playMode,
      getRecent:()=>getRecent(),
      getProgress:()=>({t:el?el.currentTime||0:0,d:el&&isFinite(el.duration)?el.duration:0,paused:!playing}),
      seek:(sec)=>{if(el&&isFinite(el.duration)){try{el.currentTime=Math.max(0,Math.min(el.duration,sec))}catch(e){}}},
      setVolume:(v)=>{volume=Math.max(0,Math.min(1,v));localStorage.setItem('sg_vol',String(volume));if(el)el.volume=volume;notify()},
      getVolume:()=>volume,
      onUpdate:(cb)=>{if(typeof cb==='function')stateCbs.push(cb)},
    };

    pBtn.addEventListener('click',()=>window.__musicAPI.toggle());
    /* 点唱片/封面：不再切歌，改为弹出「当前播放曲目」详情弹窗 */
    disc.addEventListener('click',()=>{if(window.sgPlayerDetail)window.sgPlayerDetail.open()});
    /* 播放键左右加迷你上一首/下一首（不改变气泡尺寸，只收紧间距） */
    if(!document.getElementById('pPrev')){
      const mk=(id,txt,label)=>{
        const b=document.createElement('button');
        b.className='p-btn p-mini';b.id=id;b.textContent=txt;b.setAttribute('aria-label',label);
        return b;
      };
      const prev=mk('pPrev','⏮','上一首'),next=mk('pNext','⏭','下一首');
      prev.addEventListener('click',()=>{const a=window.__musicAPI,i=a.getIndex();a.playSong(Math.max(0,i<0?0:i-1))});
      next.addEventListener('click',()=>window.__musicAPI.next());
      pBtn.parentNode.insertBefore(prev,pBtn);
      pBtn.parentNode.insertBefore(next,pBtn.nextSibling);
    }
    /* 歌名太长：省略号改成缓慢来回滚动 */
    window.__sgMarquee=function(el){
      if(!el)return;
      const txt=el.textContent;
      el.classList.remove('mq');
      if(el._mqSpan){el._mqSpan.remove();el._mqSpan=null}
      el.textContent=txt;
      if(el.scrollWidth>el.clientWidth+4){
        el.classList.add('mq');
        const sp=document.createElement('span');sp.className='mq-in';sp.textContent=txt+'　　';
        el.textContent='';el.appendChild(sp);el._mqSpan=sp;
        requestAnimationFrame(()=>{sp.style.setProperty('--mq-x',-(sp.scrollWidth-el.clientWidth)+'px')});
      }
    };

    /* 进度条：点击 / 拖动跳转 */
    const pBarBox=pBar?pBar.parentElement:null;
    if(pBarBox){
      const doSeek=e=>{
        if(!el||!isFinite(el.duration)||!el.duration)return;
        const r=pBarBox.getBoundingClientRect();
        const frac=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));
        try{el.currentTime=frac*el.duration}catch(err){}
        if(pBar)pBar.style.width=(frac*100)+'%';
      };
      let drag=false;
      pBarBox.addEventListener('pointerdown',e=>{drag=true;doSeek(e)});
      window.addEventListener('pointermove',e=>{if(drag)doSeek(e)});
      window.addEventListener('pointerup',()=>{if(drag){drag=false;saveState()}});
    }
    window.addEventListener('pagehide',()=>{if(el)saveState()});

    /* 自动播放：进入就播（上次在播从原进度续；上次暂停的也重新放起来） */
    (async()=>{
      try{
        const st=loadSavedState();
        try{await loadPlaylist()}catch(e){
          if(st&&st.plist&&st.plist.length)plist=st.plist;else return;
        }
        if(!plist||!plist.length)return;
        const i0=(st&&st.i>=0&&st.i<plist.length)?st.i:0;
        if(pTitle&&plist[i0]){pTitle.textContent=plist[i0].name;if(window.__sgMarquee)window.__sgMarquee(pTitle)}
        paintDisc(plist[i0]);
        const t0=(st&&st.playing)?(st.t||0):0;
        if(pSub)pSub.textContent=t0>0?'接续播放中…':'自动播放中…';
        await playSong(i0,t0);
      }catch(e){}
    })();

    /* 音量调节：动态塞进播放器气泡 */
    const playerEl=document.getElementById('player');
    if(playerEl&&!playerEl.querySelector('.p-vol')){
      const vw=document.createElement('div');
      vw.className='p-vol';
      vw.innerHTML='<span class="p-vol-ico">🔊</span><input class="p-vol-range" type="range" min="0" max="100" step="1" aria-label="音量">';
      playerEl.appendChild(vw);
      const vr=vw.querySelector('.p-vol-range');
      vr.value=Math.round(volume*100);
      vr.addEventListener('input',()=>{window.__musicAPI.setVolume(vr.value/100)});
    }
  }

  /* 返回顶部 */
  const toTop=document.getElementById('toTop');
  if(toTop){
    window.addEventListener('scroll',()=>{
      toTop.classList.toggle('show',scrollY>420);
    },{passive:true});
    toTop.addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));
  }

  /* 滚动入场（含动态生成的卡片：MutationObserver 自动补观察） */
  const io=new IntersectionObserver(es=>es.forEach(e=>{
    if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}
  }),{threshold:.1});
  document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
  const mo=new MutationObserver(()=>{
    document.querySelectorAll('.reveal:not(.in)').forEach(el=>io.observe(el));
  });
  mo.observe(document.body,{childList:true,subtree:true});
})();

/* ============================================================
   留言评论组件：页面里放 <div class="comments" data-comments-page="xxx"></div>
   会自动渲染成留言板。服务端开着走 /api/comments（全网留痕），
   没开服务时兜底存 localStorage（只在本机浏览器留痕）。
   头像：按昵称随机分配可爱 emoji + 粉紫渐变色。
   ============================================================ */
(function(){
  /* 可爱符号头像池：花花 / 星星 / 甜品系（不要动物 emoji） */
  const CMT_EMOJI=['✿','🌸','🌷','💮','⭐','🌟','✨','🌙','☁️','🍓','🎀','🍡','🍬','🧸','💖','🫧'];
  /* 留言默认昵称池：留空时随机分配一个可爱的动物名字 */
  const CMT_NAMES=['软fufu的猫','奶盖兔','小汤圆','布丁狗','棉花糖','糯米团子','小海盐','芝士奶盖','草莓大福','云朵绵绵','瞌睡喵','豆乳盒子','焦糖布丁','月亮邮递员','星星贩卖机','奶茶三分甜','糯米糍','雪绒兔','小铃铛','橘子汽水'];
  const CMT_BG=['linear-gradient(135deg,#ffd9e6,#f9b8d0)','linear-gradient(135deg,#e4dbff,#c7b8f2)','linear-gradient(135deg,#d5f4ec,#a9e5da)','linear-gradient(135deg,#ffeecf,#f7d9a0)','linear-gradient(135deg,#ffe0d9,#f9c0b5)'];
  function cmtHash(s){let h=0;for(let i=0;i<s.length;i++){h=(h*31+s.charCodeAt(i))>>>0}return h}
  function cmtAvatar(name){
    const h=cmtHash(name||'');
    return {emoji:CMT_EMOJI[h%CMT_EMOJI.length],bg:CMT_BG[h%CMT_BG.length]};
  }
  function cmtTime(ts){
    const d=new Date(ts),p=n=>String(n).padStart(2,'0');
    return d.getFullYear()+'.'+p(d.getMonth()+1)+'.'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes());
  }
  const LS_PREFIX='sg_comments_';
  function lsKey(page){return LS_PREFIX+page}
  function lsRead(page){try{return JSON.parse(localStorage.getItem(lsKey(page))||'[]')}catch(e){return[]}}
  function lsWrite(page,list){try{localStorage.setItem(lsKey(page),JSON.stringify(list.slice(0,300)))}catch(e){}}

  window.Comments={
    async load(page){
      try{
        const r=await fetch('api/comments?page='+encodeURIComponent(page),{cache:'no-store'});
        if(r.ok){const d=await r.json();if(d&&Array.isArray(d.list))return d.list}
      }catch(e){/* 没开服务 */}
      return lsRead(page).slice().sort((a,b)=>b.ts-a.ts);
    },
    async add(page,name,text){
      const item={id:'l'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),
        name:(name||'').trim().slice(0,16)||CMT_NAMES[Math.floor(Math.random()*CMT_NAMES.length)],
        text:(text||'').trim().slice(0,500),ts:Date.now()};
      try{
        const r=await fetch('api/comments',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({page,name:item.name,text:item.text})});
        if(r.status===429){
          let retry=180;
          try{const d=await r.json();if(d&&d.retry)retry=d.retry}catch(e){}
          return {ok:false,rate:true,retry};
        }
        if(r.ok) return {ok:true,item};
      }catch(e){/* 没开服务 */}
      /* 服务不可用：兜底存本机浏览器 */
      const list=lsRead(page);list.push(item);lsWrite(page,list);
      return {ok:true,item};
    },
    async del(page,id){
      try{
        const token=localStorage.getItem('sg_token')||'';
        const r=await fetch('api/comments',{method:'DELETE',
          headers:{'Content-Type':'application/json','x-admin-token':token},
          body:JSON.stringify({page,id})});
        if(r.ok)return true;
      }catch(e){}
      return false;
    }
  };

  function fmtEsc(s){const d=document.createElement('div');d.textContent=s==null?'':String(s);return d.innerHTML}

  /* ---------- 轻量弹窗：替代 confirm/prompt ----------
     iframe/沙盒环境会静默拦截浏览器原生弹窗，所以全部用页面内自绘 */
  function uiModal(opts){
    return new Promise(resolve=>{
      const mask=document.createElement('div');
      mask.className='ui-mask';
      mask.innerHTML=`<div class="ui-pop glass">
        <div class="ui-title">${opts.title||''}</div>
        <div class="ui-msg">${opts.message||''}</div>
        ${opts.password?'<input class="ui-input" type="password" placeholder="输入密码…">':''}
        <div class="ui-foot">
          <button class="ui-btn ui-no">取消</button>
          <button class="ui-btn ui-yes">${opts.okText||'确定'}</button>
        </div>
      </div>`;
      document.body.appendChild(mask);
      const input=mask.querySelector('.ui-input');
      const done=v=>{mask.remove();resolve(v)};
      mask.querySelector('.ui-yes').addEventListener('click',()=>done(opts.password?(input.value||''):true));
      mask.querySelector('.ui-no').addEventListener('click',()=>done(opts.password?null:false));
      mask.addEventListener('click',e=>{if(e.target===mask)done(opts.password?null:false)});
      mask.addEventListener('keydown',e=>{
        if(e.key==='Enter'){done(opts.password?(input.value||''):true)}
        if(e.key==='Escape'){done(opts.password?null:false)}
      });
      if(input)setTimeout(()=>input.focus(),100);
    });
  }
  window.uiConfirm=(message,okText)=>uiModal({message,okText:okText||'确定'});
  window.uiAskPassword=(title,okText)=>uiModal({title,password:true,okText:okText||'验证'});

  async function initComments(box){
    const page=box.getAttribute('data-comments-page');
    const isAdmin=()=>!!localStorage.getItem('sg_token');
    box.innerHTML=`
      <div class="cmt-box glass">
        <div class="cmt-head">
          <span class="cmt-title">💬 留言板</span>
          <span class="cmt-count" id="cmtCount">…</span>
          <button class="cmt-admin" id="cmtAdmin" title="站长登录后可以删除留言">${localStorage.getItem('sg_token')?'站长模式 ✦':'站长'}</button>
        </div>
        <div class="cmt-list" id="cmtList"><div class="cmt-empty">留言加载中…</div></div>
        <div class="cmt-form">
          <input class="cmt-name" id="cmtName" maxlength="16" placeholder="怎么称呼你呀？留空就随机送你一个可爱名字">
          <div class="cmt-mid"><button type="button" class="emoji-btn cmt-emoji" id="cmtEmoji" title="插入表情">😊</button></div>
          <textarea class="cmt-text" id="cmtText" maxlength="500" placeholder="说点什么吧～悄悄话也欢迎"></textarea>
          <div class="cmt-form-foot">
            <span class="cmt-hint">头像会跟着昵称随机变</span>
            <button class="cmt-send" id="cmtSend">喵一声 ✿</button>
          </div>
        </div>
      </div>`;
    const listEl=box.querySelector('#cmtList'),countEl=box.querySelector('#cmtCount'),
          nameEl=box.querySelector('#cmtName'),textEl=box.querySelector('#cmtText'),
          sendEl=box.querySelector('#cmtSend'),
          adminBtn=box.querySelector('#cmtAdmin');
    nameEl.value=localStorage.getItem('sg_cmt_name')||'';
    /* 表情键：与碎碎念共用选择器（脚本顺序靠后，点击时才取，带兜底） */
    const cmtEmojiBtn=box.querySelector('#cmtEmoji');
    cmtEmojiBtn.addEventListener('click',e=>{
      e.stopPropagation();
      if(window.sgEmoji)window.sgEmoji.open(e.currentTarget,textEl);
    });

    /* 站长入口：输入管理密码（与服务端后台同一个），登录成功后留言可删 */
    adminBtn.addEventListener('click',async()=>{
      if(isAdmin()){
        if(await window.uiConfirm('已进入站长模式，要退出登录吗？','退出')){
          localStorage.removeItem('sg_token');
          window.dispatchEvent(new CustomEvent('sg-auth-change'));   /* 通知同页其他组件（如碎碎念删除按钮） */
          adminBtn.textContent='站长';
          render(await window.Comments.load(page));
        }
        return;
      }
      const pwd=await window.uiAskPassword('站长密码','验证进入');
      if(pwd===null)return;
      if(!pwd){toast('密码不能为空哦');return}
      try{
        const r=await fetch('api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pwd})});
        if(r.ok){
          const d=await r.json();
          localStorage.setItem('sg_token',d.token);
          window.dispatchEvent(new CustomEvent('sg-auth-change'));   /* 通知同页其他组件 */
          adminBtn.textContent='站长模式 ✦';
          toast('✅ 站长模式已开启，留言旁边会出现删除按钮');
          render(await window.Comments.load(page));
        }else{
          toast('❌ 密码不对哦');
        }
      }catch(e){ toast('本地打开（file://）时无法登录，请用 localhost:3000 访问'); }
    });

    function render(list){
      const am=isAdmin();
      countEl.textContent=list.length+' 条';
      listEl.innerHTML=list.length?list.map(c=>{
        const av=cmtAvatar(c.name);
        return `<div class="cmt-item${am?' has-del':''}">
          <div class="cmt-ava" style="background:${av.bg}">${av.emoji}</div>
          <div class="cmt-main">
            <div class="cmt-row"><span class="cmt-name-s">${fmtEsc(c.name)}</span><span class="cmt-time">${cmtTime(c.ts)}</span>
              ${am?`<button class="cmt-del" data-id="${c.id}" title="删除这条留言">✕</button>`:''}
            </div>
            <div class="cmt-text-s">${fmtEsc(c.text)}</div>
          </div>
        </div>`}).join(''):'<div class="cmt-empty">还没有留言，来做第一个吧～</div>';
      listEl.querySelectorAll('.cmt-del').forEach(b=>b.addEventListener('click',async()=>{
        if(!(await window.uiConfirm('确定删除这条留言吗？','删除')))return;
        const ok=await window.Comments.del(page,b.dataset.id);
        if(!ok)toast('删除失败：可能登录过期，重新点右上角「站长模式」');
        refresh();
      }));
    }
    async function refresh(){render(await window.Comments.load(page))}
    sendEl.addEventListener('click',async()=>{
      const text=textEl.value.trim();
      if(!text)return;
      sendEl.disabled=true;sendEl.textContent='发送中…';
      localStorage.setItem('sg_cmt_name',nameEl.value.trim());
      const res=await window.Comments.add(page,nameEl.value,text);
      sendEl.disabled=false;sendEl.textContent='喵一声 ✿';
      if(res&&res.rate){
        const s=res.retry||180;
        const wait=s>=60?(Math.floor(s/60)+' 分 '+(s%60)+' 秒'):s+' 秒';
        textEl.value=text; /* 留住没发出去的话 */
        toast('休息一下～还要等 '+wait+' 才能再发 🍵');
        return;
      }
      textEl.value='';
      await refresh();
      const first=listEl.querySelector('.cmt-item');
      if(first){first.style.animation='none';void first.offsetHeight;first.style.animation=''}
    });
    await refresh();
  }

  function boot(){document.querySelectorAll('.comments[data-comments-page]').forEach(el=>{
    if(!el.getAttribute('data-comments-page'))return; /* page 还没填好（动态挂载）先跳过 */
    if(!el.dataset.cmtInit){el.dataset.cmtInit='1';initComments(el)}
  })}
  if(window.Comments)window.Comments._boot=boot;
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);
  else boot();
})();

/* ---------- 表情选择器（碎碎念/留言板/编辑器共用）：分类+分页+跟随滚动 ---------- */
(function(){
  const RECENT_KEY='sg_emoji_recent';
  const RECENT_SEED=['🫠','🥺','✿','😊','🌸','❤️','⭐','✨','🎀','👍','🥰','😭','😴','🎉','🐱','🍓','🤔','🌙'];
  const PAGE_SIZE=32;   /* 网格 8 列 × 4 行 */
  const CATS=[
    {name:'常用',recent:true},
    {name:'心情',icons:['🥺','🫠','😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','😚','😙','🥲','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤫','🤔','🤨','😐','😑','😶','😏','😒','🙄','😬','🤥','😌','😔','😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','🤯','🤠','🥳','🥸','😎','🤓','🧐','😕','😟','🙁','😮','😯','😲','😳','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩','😫','🥱','😤','😡','🤬','😈','👿','💀','💩','🤡','👻','👽','🤖']},
    {name:'猫猫动物',icons:['🐱','🐈','🐈‍⬛','🐶','🐕','🐩','🐺','🦊','🦝','🐷','🐖','🐗','🐮','🐄','🐂','🐃','🐑','🐐','🦙','🦌','🐎','🫎','🦓','🦒','🐪','🐫','🐭','🐹','🐰','🐇','🐿️','🦫','🦔','🦇','🐻','🐻‍❄️','🐨','🐼','🦥','🦘','🐘','🦏','🦛','🐒','🦍','🙈','🙉','🙊','🦎','🐊','🐢','🐍','🐲','🐉','🦕','🦖','🐸','🐧','🐤','🐣','🐥','🐦','🦆','🦢','🦜','🦅','🦉','🕊️','🦩','🦚','🦃','🐓','🐔','🦋','🐛','🐜','🐝','🐞','🦗','🕷️','🦂','🦟','🐌','🐚','🐙','🦑','🦐','🦞','🦀','🐠','🐟','🐡','🐬','🐳','🐋','🦈','🦭','🐾']},
    {name:'食物',icons:['🍓','🍒','🍑','🥭','🍍','🥥','🥝','🍅','🍆','🥑','🥦','🥬','🥒','🌶️','🌽','🥕','🧄','🧅','🥔','🍠','🍄','🥜','🌰','🍞','🥐','🥖','🥨','🥯','🥞','🧇','🧈','🍳','🥓','🍔','🍟','🍕','🌭','🥪','🌮','🌯','🥙','🍜','🍝','🍣','🍱','🍛','🍚','🍙','🍘','🍥','🥟','🥠','🥡','🍢','🍡','🍧','🍨','🍦','🥧','🧁','🍰','🎂','🍮','🍭','🍬','🍫','🍿','🍩','🍪','☕','🍵','🧋','🧃','🥤','🍺','🍻','🥂','🍷','🥃','🍸','🍹','🥛','🍯','🧂','🍎','🍏','🍐','🍊','🍋','🍌','🍉','🍇','🫐','🍈']},
    {name:'花与自然',icons:['🌸','💮','🏵️','🌹','🥀','🌺','🌻','🌼','🌷','🪷','💐','🌾','🌿','☘️','🍀','🍁','🍂','🍃','🌱','🌲','🌳','🌴','🌵','🎍','🪴','🎋','🌊','💧','💦','☔','☂️','🌈','☀️','🌤️','⛅','🌥️','☁️','🌧️','⛈️','🌩️','🌨️','❄️','☃️','⛄','🌬️','💨','🌪️','🌫️','🔥','⭐','🌟','✨','⚡','☄️','💫','🌙','🌚','🌝','🌞','🌛','🌜','🌕','🌖','🌗','🌘','🌑','🌒','🌓','🌔','🌍','🪨','🏔️','⛰️','🏕️','🏖️','🏜️','🌋','🗺️','🧭']},
    {name:'手势',icons:['👋','🤚','🖐️','✋','🖖','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','👍','👎','✊','👊','🤛','🤜','👏','🙌','👐','🤲','🤝','🙏','✍️','💅','🤳','💪','🦾','🫶','🦵','🦶','👂','👃','🧠','👀','👁️','👄','👅','👣','🤰','🤱','💁','🙅','🙆','🙋','🤦','🤷','🙎','🙍','🙇']},
    {name:'装饰',icons:['✿','❀','✾','✽','❁','✦','✧','★','☆','✩','✪','☾','☽','❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💯','💥','💬','💭','🎀','🎁','🎈','🎉','🎊','🪄','🔮','🧿','🎵','🎶','🎼','🎹','🎤','🎧','🎸','🥁','🎺','🎻','📜','✉️','💌','📌','📍','📎','✂️','🔒','🔑','🗝️','🔨','🛠️','⚙️','🧲','💡','🕯️','🧸','🪆','🎮','🕹️','🎲','🧩','🎯','🎨','🏆','🥇','🎖️','👑','💍','💎','⏳','⏰','🔔','📣','❗','❓','❔','〰️','➕','➖','✅','❌','⭕','🔴','🟠','🟡','🟢','🔵','🟣','⚫','⚪','🟤','🔺','🔻','💠','♻️','🆗','🉑']}
  ];
  let panel=null,curTab=0,curPage=0,ta=null,curAnchor=null;
  const pageMem={};   /* 每个分类记住翻到第几页 */

  function recent(){try{return JSON.parse(localStorage.getItem(RECENT_KEY))||RECENT_SEED.slice()}catch(e){return RECENT_SEED.slice()}}
  function pushRecent(em){
    try{
      let r=recent().filter(x=>x!==em);r.unshift(em);r=r.slice(0,32);
      localStorage.setItem(RECENT_KEY,JSON.stringify(r));
    }catch(e){}
  }
  function iconsOf(i){const c=CATS[i];return c.recent?recent():c.icons}
  function pageCount(i){return Math.max(1,Math.ceil(iconsOf(i).length/PAGE_SIZE))}

  /* 跟随锚点重新定位（滚动/窗口变化时调用，capture 捕获内部容器滚动） */
  function reposition(){
    if(!curAnchor||!document.contains(curAnchor))return;
    const r=curAnchor.getBoundingClientRect();
    const pw=panel.offsetWidth,ph=panel.offsetHeight;
    let x=r.right-pw,y=r.bottom+8;
    if(x<10)x=10;
    if(x+pw>innerWidth-10)x=Math.max(10,innerWidth-10-pw);
    if(y+ph>innerHeight-10)y=Math.max(10,r.top-ph-8);
    panel.style.left=x+'px';panel.style.top=y+'px';
  }

  function build(){
    panel=document.createElement('div');
    panel.className='emoji-panel glass';
    panel.style.display='none';
    document.body.appendChild(panel);
    panel.addEventListener('click',e=>{
      e.stopPropagation();
      const tab=e.target.closest('.emoji-tab');
      if(tab){pageMem[curTab]=curPage;curTab=+tab.dataset.i;curPage=pageMem[curTab]||0;renderTabs();renderGrid();return}
      const pg=e.target.closest('.emoji-pg');
      if(pg){
        const n=pageCount(curTab);
        curPage=pg.dataset.d==='p'?(curPage-1+n)%n:(curPage+1)%n;
        pageMem[curTab]=curPage;renderGrid();return;
      }
      const cell=e.target.closest('.emoji-cell');
      if(cell&&ta){
        const em=cell.textContent;
        const sIdx=ta.selectionStart??ta.value.length,eIdx=ta.selectionEnd??sIdx;
        ta.focus();ta.setSelectionRange(sIdx,eIdx);
        let ok=false;
        try{ok=document.execCommand('insertText',false,em)}catch(err){}
        if(!ok){ta.setRangeText(em,sIdx,eIdx,'end');ta.dispatchEvent(new Event('input',{bubbles:true}))}
        pushRecent(em);
        if(CATS[curTab].recent)renderGrid();   /* 常用页：插入后重排最近使用 */
      }
    });
    document.addEventListener('click',e=>{
      if(panel.style.display!=='none'&&!panel.contains(e.target)&&!(ta&&ta.contains(e.target))&&!e.target.closest('.emoji-btn'))panel.style.display='none';
    });
    window.addEventListener('scroll',()=>{if(panel.style.display!=='none')reposition()},{capture:true,passive:true});
    window.addEventListener('resize',()=>{if(panel.style.display!=='none')reposition()});
    renderTabs();renderGrid();
  }
  function renderTabs(){
    panel.querySelectorAll('.emoji-tab').forEach(t=>t.remove());
    CATS.forEach((c,i)=>{
      const b=document.createElement('button');
      b.type='button';b.className='emoji-tab'+(i===curTab?' on':'');b.dataset.i=i;b.textContent=c.name;
      panel.insertBefore(b,panel.querySelector('.emoji-grid'));
    });
  }
  function renderGrid(){
    let g=panel.querySelector('.emoji-grid');
    if(!g){g=document.createElement('div');g.className='emoji-grid';panel.appendChild(g)}
    let pgr=panel.querySelector('.emoji-pager');
    if(!pgr){pgr=document.createElement('div');pgr.className='emoji-pager';panel.appendChild(pgr)}
    const icons=iconsOf(curTab),n=pageCount(curTab);
    if(curPage>=n)curPage=0;
    g.innerHTML=icons.slice(curPage*PAGE_SIZE,(curPage+1)*PAGE_SIZE).map(x=>'<button type="button" class="emoji-cell">'+x+'</button>').join('');
    pgr.style.display=n>1?'':'none';
    pgr.innerHTML='<button type="button" class="emoji-pg" data-d="p">‹ 上一页</button><span class="emoji-pg-no">'+(curPage+1)+' / '+n+'</span><button type="button" class="emoji-pg" data-d="n">下一页 ›</button>';
  }
  function open(anchor,textarea){
    if(!panel)build();
    ta=textarea;curAnchor=anchor;
    if(panel.style.display!=='none'){panel.style.display='none';return}
    curPage=pageMem[curTab]||0;
    renderTabs();renderGrid();
    panel.style.visibility='hidden';panel.style.display='';
    reposition();
    panel.style.visibility='';
  }
  window.sgEmoji={open};
})();

/* ============================================================
   全局歌曲详情弹窗：所有页面共用（气泡点封面 / 音乐页点歌都弹它）
   永远显示「当前正在播放」的曲目，避免封面/歌名与进度错位。
   带打开/退场动画。读的是 window.__musicAPI，外壳真实、iframe 代理通用。
   ============================================================ */
(function(){
  window.sgPlayerDetail=(function(){
    const MODES=[['list','列表循环','≡'],['order','顺序播放','⇢'],['single','单曲循环','↻'],['shuffle','随机播放','⤨']];
    const fmt=s=>{if(!isFinite(s)||s<=0)return '0:00';const m=Math.floor(s/60),ss=Math.floor(s%60);return m+':'+String(ss).padStart(2,'0')};
    let mask=null,timer=null,seeking=false,lastSig='';

    function build(){
      if(mask)return;
      const st=document.createElement('style');
      st.textContent=`
      .sgd-mask{position:fixed;inset:0;z-index:260;display:flex;align-items:center;justify-content:center;background:rgba(70,63,77,.46);backdrop-filter:blur(6px);opacity:0;pointer-events:none;transition:opacity .28s}
      .sgd-mask.show{opacity:1;pointer-events:auto}
      .sgd-card{width:min(360px,88vw);border-radius:28px;padding:26px;background:rgba(255,250,252,.99);box-shadow:0 26px 64px rgba(70,63,77,.38);text-align:center;position:relative;transform:translateY(24px) scale(.92);opacity:0;transition:transform .32s cubic-bezier(.2,.9,.3,1.2),opacity .28s}
      .sgd-mask.show .sgd-card{transform:none;opacity:1}
      .sgd-x{position:absolute;right:14px;top:12px;border:none;background:transparent;font-size:22px;cursor:pointer;color:var(--ink-soft);transition:transform .2s}
      .sgd-x:hover{transform:rotate(90deg)}
      .sgd-cover{width:156px;height:156px;border-radius:24px;margin:2px auto 16px;display:flex;align-items:center;justify-content:center;font-size:56px;color:#fff;background:linear-gradient(135deg,#f9c3d6,#c9b8f0);box-shadow:0 14px 30px rgba(196,150,180,.34);overflow:hidden}
      .sgd-cover img{width:100%;height:100%;object-fit:cover}
      .sgd-name{font-size:17px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .sgd-artist{font-family:var(--round);font-size:11.5px;color:var(--ink-soft);margin-top:5px;letter-spacing:1px}
      .sgd-seek{width:100%;margin:18px 0 2px;accent-color:var(--pink);cursor:pointer}
      .sgd-times{display:flex;justify-content:space-between;font-family:var(--round);font-size:10.5px;color:var(--ink-soft);font-variant-numeric:tabular-nums}
      .sgd-ctrl{display:flex;justify-content:center;align-items:center;gap:22px;margin:14px 0}
      .sgd-ctrl button{border:none;cursor:pointer;background:transparent;font-size:20px;color:var(--pink-deep);transition:transform .15s}
      .sgd-ctrl button:hover{transform:scale(1.14)}
      .sgd-ctrl #sgdPlay{width:52px;height:52px;border-radius:50%;color:#fff;font-size:16px;background:linear-gradient(135deg,var(--pink),#f7a9bd);box-shadow:0 8px 20px rgba(244,143,184,.42)}
      .sgd-modes{display:flex;gap:7px;justify-content:center;flex-wrap:wrap;margin-bottom:12px}
      .sgd-mode{border:none;cursor:pointer;font-family:var(--round);font-size:10.5px;font-weight:700;padding:5px 11px;border-radius:999px;color:var(--ink-soft);background:rgba(255,255,255,.7);box-shadow:inset 0 0 0 1px rgba(244,143,184,.28)}
      .sgd-mode.on{color:#fff;background:linear-gradient(135deg,var(--pink),#f7a9bd)}
      .sgd-vol{display:flex;align-items:center;justify-content:center;gap:8px;font-size:13px}
      .sgd-vol input{width:46%;accent-color:var(--pink);cursor:pointer}`;
      document.head.appendChild(st);
      mask=document.createElement('div');
      mask.className='sgd-mask';
      mask.innerHTML=`<div class="sgd-card" role="dialog" aria-label="歌曲详情">
        <button class="sgd-x" id="sgdX" aria-label="关闭">×</button>
        <div class="sgd-cover" id="sgdCover">♪</div>
        <div class="sgd-name" id="sgdName"></div>
        <div class="sgd-artist" id="sgdArtist"></div>
        <input type="range" class="sgd-seek" id="sgdSeek" min="0" max="1000" value="0">
        <div class="sgd-times"><span id="sgdCur">0:00</span><span id="sgdDur">0:00</span></div>
        <div class="sgd-ctrl">
          <button id="sgdPrev" aria-label="上一首">⏮</button>
          <button id="sgdPlay" aria-label="播放">▶</button>
          <button id="sgdNext" aria-label="下一首">⏭</button>
        </div>
        <div class="sgd-modes" id="sgdModes"></div>
        <div class="sgd-vol">🔊 <input type="range" id="sgdVol" min="0" max="100" value="70"></div>
      </div>`;
      document.body.appendChild(mask);
      const $=id=>document.getElementById(id);
      $('sgdX').addEventListener('click',close);
      mask.addEventListener('click',e=>{if(e.target===mask)close()});
      document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mask.classList.contains('show'))close()});
      $('sgdPlay').addEventListener('click',async()=>{const a=window.__musicAPI;if(a)a.toggle();setTimeout(refresh,120)});
      $('sgdNext').addEventListener('click',async()=>{const a=window.__musicAPI;if(a)a.next();setTimeout(refresh,180)});
      $('sgdPrev').addEventListener('click',async()=>{const a=window.__musicAPI;if(a&&a.getIndex){const i=a.getIndex();a.playSong(i<1?0:i-1)}setTimeout(refresh,180)});
      $('sgdSeek').addEventListener('input',()=>{seeking=true});
      $('sgdSeek').addEventListener('change',async()=>{const a=window.__musicAPI;if(a){const p=await Promise.resolve(a.getProgress?a.getProgress():{d:0});if(a.seek)a.seek((p.d||0)*(+$('sgdSeek').value/1000))}seeking=false;refresh()});
      $('sgdModes').addEventListener('click',async e=>{const b=e.target.closest('[data-mode]');if(!b)return;const a=window.__musicAPI;if(a&&a.setMode)a.setMode(b.dataset.mode);lastSig='';refresh()});
      $('sgdVol').addEventListener('input',()=>{const a=window.__musicAPI;if(a&&a.setVolume)a.setVolume(+$('sgdVol').value/100)});
    }

    function modesHtml(mode){return MODES.map(([k,label,ico])=>`<button class="sgd-mode${k===mode?' on':''}" data-mode="${k}" title="${label}">${ico} ${label}</button>`).join('')}

    async function refresh(){
      if(!mask||!mask.classList.contains('show'))return;
      const a=window.__musicAPI;if(!a)return;
      try{
        const [cur,p,mode,vol]=await Promise.all([
          Promise.resolve(a.getCurrent?a.getCurrent():null),
          Promise.resolve(a.getProgress?a.getProgress():{t:0,d:0,paused:true}),
          Promise.resolve(a.getMode?a.getMode():'list'),
          Promise.resolve(a.getVolume?a.getVolume():.7)
        ]);
        const $=id=>document.getElementById(id);
        if(cur){
          const cover=$('sgdCover');
          if(cur.cover){if(cover.dataset.src!==cur.cover){cover.dataset.src=cur.cover;cover.innerHTML='<img src="'+cur.cover+'" alt="" onerror="this.parentNode.textContent=\'♪\'">';}}
          else if(cover.dataset.src){cover.dataset.src='';cover.textContent='♪'}
          $('sgdName').textContent=cur.name||'未命名';
          $('sgdArtist').textContent=cur.artist||'未知歌手';
        }else{
          $('sgdName').textContent='未添加曲目';$('sgdArtist').textContent='';
        }
        if(p){
          if(!seeking)$('sgdSeek').value=p.d?Math.round(p.t/p.d*1000):0;
          $('sgdCur').textContent=fmt(p.t);$('sgdDur').textContent=fmt(p.d);
          $('sgdPlay').textContent=p.paused?'▶':'❚❚';
        }
        const sig=mode+'|'+(typeof vol==='number'?Math.round(vol*100):70);
        if(sig!==lastSig){lastSig=sig;$('sgdModes').innerHTML=modesHtml(mode);if(typeof vol==='number')$('sgdVol').value=Math.round(vol*100)}
      }catch(e){}
    }

    function open(){
      build();
      mask.classList.add('show');
      refresh();
      clearInterval(timer);
      timer=setInterval(refresh,400);
    }
    function close(){
      if(!mask)return;
      mask.classList.remove('show');
      clearInterval(timer);timer=null;
      setTimeout(()=>{if(!mask.classList.contains('show')){/* 保留 DOM 供下次复用，仅透明隐藏 */}},320);
    }
    return {open,close,toggle:()=>mask&&mask.classList.contains('show')?close():open()};
  })();
})();

/* ---------- 页脚版本号：所有带 .foot-note 的页面自动追加 v x.y.z ---------- */
(function(){
  const v=window.SG_VERSION||'';
  if(!v)return;
  document.querySelectorAll('.foot-note').forEach(f=>{
    if(!f.dataset.verDone){
      f.dataset.verDone='1';
      if(!/v\d/.test(f.textContent))f.textContent+=' · v'+v;
    }
  });
})();
