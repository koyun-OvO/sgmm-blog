# 圣光猫猫的个人博客 · sgmm.top

个人博客，已部署在 Cloudflare Pages（免费）：**https://sgmm.top**

## 目录结构

**站点源码唯一来源 = `blog-cf/public/`**（本地与线上同一份文件，不存在副本）

```
├── blog-cf/         Cloudflare Pages 部署包（线上真正生效的唯一来源）
│   ├── public/          静态文件 + _headers + robots + sitemap
│   │   ├── index.html       外壳：常驻导航 + iframe 内容区 + 跨页播放器
│   │   ├── home.html        首页（头像律动环 / 关于我 / 最新文章 / B站 / Steam）
│   │   ├── articles.html    文章列表      article.html   文章详情
│   │   ├── moments.html     碎碎念（✎ 快捷添加）
│   │   ├── projects.html    项目列表      project.html   项目详情（含下载链接区）
│   │   ├── bilibili.html    B站投稿
│   │   ├── music.html       歌单页
│   │   ├── editor.html      管理后台（不收录，站长密码登录）
│   │   ├── 404.html         走丢页提示
│   │   └── assets/          style.css / common.js / shell.js / visit.js / content.js / music/
│   ├── functions/api/   边缘函数（留言/内容/登录/B站/Steam/歌单/访客计数）
│   ├── wrangler.toml    部署配置（含密钥，不进 git，见 .gitignore）
│   └── deploy.mjs       一键部署脚本（CF_TOKEN=xxx node deploy.mjs）
│
├── blog/            本地开发目录（不含站点文件）
│   ├── server.js        本地开发服务器（Node，零依赖；静态根指向 ../blog-cf/public）
│   └── data/            运行时数据 + 密钥（不进 git，见 .gitignore）
│
└── backup/          每日自动备份（GitHub Actions 拉 /api/content 与留言存档）
```

## 本地开发

```bash
cd blog
node server.js     # http://localhost:3000（直接服务 blog-cf/public，改完刷新即生效）
```

## 部署到线上

git push 即自动部署（GitHub Actions → Cloudflare Pages）。

## 环境变量 / 绑定清单（只列名字，值一律不进仓库）

| 名称 | 用途 | 存放位置 |
|---|---|---|
| BLOG_KV | KV 绑定：留言/内容/登录 token/访客计数 | Cloudflare Pages 项目设置 |
| ADMIN_HASH | 管理密码哈希（本地凭据文件不入仓库，见 .gitignore） | CF deployment_configs / wrangler.toml |
| STEAM_API_KEY | Steam Web API 官方接口 | 同上 |

## 架构要点

- **外壳 SPA**：index.html 常驻（导航 + 播放器 + iframe 内容区），切页不重载 → 音乐跨页不断播
- **无后缀地址**：`/articles` 等 308 跳转为 Cloudflare Pages 平台内置行为（非项目配置），无需维护
- **频谱律动**：`captureStream()` 音频副本 + 独立 AnalyserNode，不碰播放路径
- **防爆破**：管理密码连错 5 次锁 15 分钟（本地内存 / 线上 KV）；留言每 IP 3 分钟 1 条
- **留言存储 v2**：一条一 key，迁移自旧整包格式（旧数据保留 7 天自动过期）
- **Steam**：官方 API + 边缘直连主页抓签名和留言板（10 分钟缓存）
- **B站**：RSSHub 拉列表，播放量由访客浏览器 JSONP 实时补全

---
MADE WITH KOYUN ✿
