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
