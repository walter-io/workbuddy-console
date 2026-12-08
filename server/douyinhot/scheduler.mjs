/**
 * 热点追踪的进程内定时器：控制台本身是常驻进程，不需要系统计划任务。
 * 每 5 分钟看一次表，距上次成功抓取超过 intervalHours 就跑一轮。
 * 启动 20 秒后先抓一次，让用户打开页面就有内容。
 */

import { fetchHotSnapshot } from './fetcher.mjs';
import { loadConfig, readLatest, saveSnapshotAsync } from './store.mjs';

const TICK_MS = 5 * 60_000;
const STARTUP_DELAY_MS = 20_000;

const sched = { timer: null, busy: false, running: null };

/** 手动/自动共用：同一时刻只允许一轮，重复请求复用正在跑的那轮 */
export async function refreshHot({ source = 'manual' } = {}) {
  if (sched.running) return sched.running;
  const cfg = loadConfig();
  const task = (async () => {
    sched.busy = true;
    try {
      const snapshot = await fetchHotSnapshot(cfg);
      snapshot.source = source === 'auto' || source === 'startup' ? snapshot.source : `${snapshot.source} · 手动`;
      await saveSnapshotAsync(snapshot);
      return snapshot;
    } finally {
      sched.busy = false;
      sched.running = null;
    }
  })();
  sched.running = task;
  return task;
}

export function hotBusy() {
  return sched.busy;
}

function tick() {
  if (sched.busy) return;
  const cfg = loadConfig();
  if (!cfg.enabled) return;
  const latest = readLatest();
  const lastAt = num(latest?.fetchedAt);
  if (lastAt && Date.now() - lastAt < Math.max(1, cfg.intervalHours) * 3600_000) return;
  refreshHot({ source: 'auto' }).catch(() => {
    /* 抓取失败不写空快照；下一轮自动重试 */
  });
}

export function startDouyinHotScheduler() {
  if (process.env.NO_DOUYIN_HOT === '1') return;
  if (sched.timer) clearInterval(sched.timer);
  setTimeout(() => {
    if (loadConfig().enabled) refreshHot({ source: 'startup' }).catch(() => {});
  }, STARTUP_DELAY_MS);
  sched.timer = setInterval(tick, TICK_MS);
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
