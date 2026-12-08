/* 页脚小插件：今日访客计数 + 页脚气泡卡白线兜底
   不进 _headers 长缓存列表 → 每次部署即时生效，配合「不升版本号」的更新 */
(function(){
  /* ① 统一卡片格式：页脚气泡卡去白线（style.css 已同步删掉边框；
     这里兜底的是浏览器里还没过期的老 style.css 缓存，等下次版本号升级后这段可删） */
  try{
    const st=document.createElement('style');
    st.textContent='.foot-inner{border:none!important}';
    document.head.appendChild(st);
  }catch(e){}

  /* ③ 管理登录过期自愈：任何 /api/* 返回 401/403 时，说明本地存的
     登录凭证已过期（服务端只发 7 天），清掉它并广播事件，
     让界面从「站长模式」回到普通状态，而不是反复报错。
     登录接口本身（/api/admin/login）除外——输错密码不该清已有会话。 */
  if(!window.__sgAuthPatch){
    window.__sgAuthPatch=true;
    const of=window.fetch;
    window.fetch=function(){
      return of.apply(this,arguments).then(r=>{
        try{
          const u=typeof r.url==='string'?r.url:'';
          if((r.status===401||r.status===403)
             &&u.indexOf('/api/')>-1&&u.indexOf('/api/admin/login')<0
             &&window.localStorage.getItem('sg_token')){
            window.localStorage.removeItem('sg_token');
            window.dispatchEvent(new CustomEvent('sg-auth-change'));
          }
        }catch(e){}
        return r;
      });
    };
  }

  /* ② 今日访客：拉不到数据就不显示，绝不打扰页脚 */
  if(window.__sgVisitDone)return;
  window.__sgVisitDone=true;
  const foot=document.querySelector('.foot-inner');
  if(!foot)return;
  fetch('api/visit',{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(d=>{
      if(!d||typeof d.today!=='number')return;
      const note=foot.querySelector('.foot-note');
      if(note){
        if(!/今日访客/.test(note.textContent))
          note.textContent+=' · 🐾 今日访客 '+d.today;
      }else{
        const s=document.createElement('span');
        s.className='foot-note';
        s.textContent='🐾 今日访客 '+d.today;
        foot.appendChild(s);
      }
    })
    .catch(()=>{});
})();
