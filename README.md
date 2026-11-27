# 圣光猫猫的个人博客 · sgmm.top

个人博客，已部署在 Cloudflare Pages（免费）：**https://sgmm.top**

## 目录结构

```
├── blog/            网站源码（本地开发版）
│   ├── index.html       外壳：常驻导航 + iframe 内容区 + 跨页播放器
│   ├── home.html        首页（头像律动环 / 关于我 / 最新文章 / B站 / Steam）
│   ├── articles.html    文章列表      article.html   文章详情
│   ├── moments.html     碎碎念（✎ 快捷添加）
│   ├── projects.html    项目列表      project.html   项目详情（含下载链接区）
│   ├── bilibili.html    B站投稿
│   ├── music.html       歌单页
│   ├── admin.html       管理后台（管理员模式）
│   ├── assets/
│   │   ├── style.css    全站样式（粉白玻璃卡设计系统）
│   │   ├── common.js    播放引擎 / 留言板 / 弹窗 / 花瓣等公共逻辑
│   │   ├── shell.js     外壳控制（跨页不断播 + postMessage 协议）
│   │   ├── content.js   静态兜底内容数据
│   │   └── music/       歌曲文件（不进 git，见 .gitignore）
│   ├── server.js        本地开发服务器（Node，零依赖）
│   └── data/            运行时数据 + 密钥（不进 git，见 .gitignore）
│
└── blog-cf/         Cloudflare Pages 部署包
    ├── public/          静态文件（blog/ 的同步副本）+ _headers + robots + sitemap
    ├── functions/api/   边缘函数（留言/内容/登录/B站/Steam/歌单）
    ├── wrangler.toml    部署配置（含密钥，不进 git，见 .gitignore）
    └── deploy.mjs       一键部署脚本（CF_TOKEN=xxx node deploy.mjs）
```

## 本地开发

```bash
cd blog
node server.js     # http://localhost:3000
```

## 部署到线上

```bash
cd blog-cf
CF_TOKEN=你的Cloudflare令牌 node deploy.mjs
```

## 架构要点

- **外壳 SPA**：index.html 常驻（导航 + 播放器 + iframe 内容区），切页不重载 → 音乐跨页不断播
- **频谱律动**：`captureStream()` 音频副本 + 独立 AnalyserNode，不碰播放路径
- **防爆破**：管理密码连错 5 次锁 15 分钟（本地内存 / 线上 KV）；留言每 IP 3 分钟 1 条
- **Steam**：官方 API + 边缘直连主页抓签名和留言板（10 分钟缓存）
- **B站**：RSSHub 拉列表，播放量由访客浏览器 JSONP 实时补全

---
MADE WITH KOYUN ✿
