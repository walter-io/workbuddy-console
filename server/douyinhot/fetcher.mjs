/**
 * 抖音热点抓取。
 *
 * 数据源：抖音网页自己的公开接口（由浏览器渲染页面时发出）：
 * - /aweme/v1/web/hot/search/list/  热点榜（话题 + 热度值 + 播放/讨论数）
 * - /aweme/v1/web/channel/hotspot   热点视频流（作者、发布时间、点赞/评论/分享/收藏）
 *
 * 为什么不用 douyin-open-cli：该 CLI 1.0.12 只有 auth / video(list,text,parse) /
 * user favorites，没有热点榜接口，scope 也只覆盖自己的作品与收藏。CLI 的登录状态
 * 仅在页面里作为「连接状态」展示，不参与热点数据的抓取。
 *
 * 复用全网签到的浏览器上下文管理：每个功能一把独立锁、独立 profile，互不阻塞。
 */

import { acquireContext, lockFor } from '../netcheckin/browser.mjs';
import { DEFAULT_CONFIG } from './store.mjs';

const HOT_URL = 'https://www.douyin.com/hot';
const LOCK_KEY = 'douyin-hot';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 把抖音原始字段收敛成前端要用的稳定结构，避免页面依赖上游字段名 */
function normalizeTopic(w, i) {
  const word = String(w?.word || '').trim();
  return {
    rank: i + 1,
    id: String(w?.sentence_id || ''),
    title: word,
    hotValue: num(w?.hot_value),
    viewCount: num(w?.view_count),
    discussCount: num(w?.discuss_video_count),
    label: num(w?.label),
    url: word ? `https://www.douyin.com/search/${encodeURIComponent(word)}` : '',
  };
}

function normalizeVideo(a) {
  const id = String(a?.aweme_id || '');
  const covers =
    a?.video?.cover?.url_list || a?.video?.dynamic_cover?.url_list || a?.video?.origin_cover?.url_list || [];
  return {
    id,
    title: String(a?.desc || '').trim(),
    author: String(a?.author?.nickname || ''),
    avatar: a?.author?.avatar_thumb?.url_list?.[0] || '',
    cover: covers[0] || '',
    createTime: num(a?.create_time) * 1000,
    duration: num(a?.duration),
    diggCount: num(a?.statistics?.digg_count),
    commentCount: num(a?.statistics?.comment_count),
    shareCount: num(a?.statistics?.share_count),
    collectCount: num(a?.statistics?.collect_count),
    url: id ? `https://www.douyin.com/video/${id}` : '',
  };
}

/**
 * 抓一轮热点。调用方需自行持有外部互斥（scheduler 的 busy 标记）；
 * 这里再加一把浏览器锁，防止手动刷新与定时任务同时开页面。
 */
export async function fetchHotSnapshot(config = DEFAULT_CONFIG) {
  const lock = lockFor(LOCK_KEY);
  if (!lock.tryAcquire()) throw new Error('热点抓取正在进行中，请稍后再试');

  let ctx = null;
  let page = null;
  const topicRaw = [];
  const videoRaw = [];
  const apiErrors = [];
  let detailRaw = null;

  try {
    ctx = await acquireContext(LOCK_KEY, { headless: true, proxy: 'direct' });
    page = await ctx.newPage();

    page.on('response', (r) => {
      const url = r.url();
      if (r.status() !== 200) return;
      if (url.includes('/aweme/v1/web/hot/search/list/')) {
        r.json()
          .then((j) => {
            if (Array.isArray(j?.data?.word_list)) topicRaw.push(...j.data.word_list);
            else if (j?.status_code && j.status_code !== 0) apiErrors.push(`热点榜接口返回 ${j.status_code}`);
          })
          .catch(() => apiErrors.push('热点榜响应解析失败'));
      } else if (url.includes('/aweme/v1/web/channel/hotspot')) {
        r.json()
          .then((j) => {
            if (Array.isArray(j?.aweme_list)) videoRaw.push(...j.aweme_list);
            else if (j?.status_code && j.status_code !== 0) apiErrors.push('热点视频接口返回 ' + j.status_code);
          })
          .catch(() => apiErrors.push('热点视频响应解析失败'));
      } else if (url.includes('/aweme/v1/web/aweme/detail/')) {
        r.json()
          .then((j) => {
            if (j?.aweme_detail) detailRaw = j.aweme_detail;
          })
          .catch(() => {});
      } else if (url.includes('/aweme/v1/web/aweme/related/')) {
        r.json()
          .then((j) => {
            if (Array.isArray(j?.aweme_list)) videoRaw.push(...j.aweme_list);
          })
          .catch(() => {});
      }
    });

    await page.goto(HOT_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    // 页面首屏先出视频、热搜榜稍后到；最多等 20 秒，拿不到就按错误处理，不返回空快照冒充成功
    for (let i = 0; i < 40 && !topicRaw.length; i++) {
      await page.waitForTimeout(500);
    }

    /**
     * 热点视频流（channel/hotspot）经常是几天前的缓存内容，单靠它拿不到「近两天」的视频。
     * 热点榜每个话题点进去会跳到一条对应的热点视频，详情接口给出的是最新内容，
     * 因此按榜单顺序取前 12 个话题，逐个读取其代表视频（顺带收下相关推荐）。
     */
    const links = await page
      .evaluate(() =>
        [...document.querySelectorAll('a[href^="/hot/"]')]
          .map((a) => a.getAttribute('href'))
          .filter((h) => !!h && /^\/hot\/\d+\//.test(h))
      )
      .catch(() => []);
    const since = Date.now() - Math.max(1, Number(config.lookbackHours) || 48) * 3600_000;
    let fresh = 0;
    for (const href of links.slice(0, 12)) {
      if (fresh >= 8) break;
      detailRaw = null;
      try {
        await page.goto(new URL(href, HOT_URL).toString(), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        for (let i = 0; i < 12 && !detailRaw; i++) await page.waitForTimeout(500);
        if (detailRaw) {
          videoRaw.push(detailRaw);
          if (num(detailRaw.create_time) * 1000 >= since) fresh++;
        }
        await page.waitForTimeout(600);
      } catch {
        /* 单个话题打不开就跳过，不影响整轮 */
      }
    }
  } finally {
    if (page) await page.close().catch(() => {});
    lock.release();
  }

  if (!topicRaw.length && !videoRaw.length) {
    throw new Error('没有拿到抖音热点数据：页面可能被风控拦截或接口结构已变化' + (apiErrors[0] ? `（${apiErrors[0]}）` : ''));
  }

  const lookbackMs = Math.max(1, Number(config.lookbackHours) || 48) * 3600_000;
  const since = Date.now() - lookbackMs;
  const seen = new Set();
  const videos = videoRaw
    .map(normalizeVideo)
    .filter((v) => v.id && !seen.has(v.id) && (seen.add(v.id), true))
    .filter((v) => v.createTime >= since)
    .sort((a, b) => b.diggCount - a.diggCount)
    .slice(0, Math.max(1, Number(config.maxVideos) || 30));

  // 话题接口在打开每个话题详情时都会重新返回整张榜单，必须按 id/标题去重
  const seenTopics = new Set();
  const topics = topicRaw
    .filter((w) => w && String(w.word || '').trim())
    .map(normalizeTopic)
    .filter((t) => {
      const key = t.id || t.title;
      if (seenTopics.has(key)) return false;
      seenTopics.add(key);
      return true;
    })
    .sort((a, b) => b.hotValue - a.hotValue)
    .map((t, i) => ({ ...t, rank: i + 1 }))
    .slice(0, Math.max(1, Number(config.maxTopics) || 50));

  return {
    fetchedAt: Date.now(),
    source: HOT_URL,
    lookbackHours: Number(config.lookbackHours) || 48,
    topics,
    videos,
    /* 页面上的总条数：过滤「近两天」之前有多少条，方便判断窗口是否过窄 */
    rawVideoCount: videoRaw.length,
    // 榜单在打开话题详情时会重复返回，个别响应解析失败不影响本轮结果；只在完全没拿到数据时报警
    error: !topics.length && !videos.length ? apiErrors.slice(0, 3).join('；') || '未拿到有效数据' : null,
  };
}
