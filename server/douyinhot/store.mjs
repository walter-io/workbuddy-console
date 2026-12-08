/**
 * 抖音热点追踪的数据落盘。
 *
 * 全部放在控制台自己的配置目录下（~/.free-token/douyin-hot/）：
 * - config.json   采集开关、周期、回看窗口
 * - latest.json   最近一次抓取的完整结果（前端首屏读它）
 * - history.jsonl 每次抓取的快照流水（一行一条，只追加，保留最近 60 次）
 *
 * 写盘走 store/config.mjs 的原子写：本机存在外部进程间歇锁文件的现象。
 */

import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, atomicWriteJson, atomicWriteJsonAsync } from '../store/config.mjs';

export const HOT_DIR = path.join(CONFIG_DIR, 'douyin-hot');
export const CONFIG_FILE = path.join(HOT_DIR, 'config.json');
export const LATEST_FILE = path.join(HOT_DIR, 'latest.json');
export const HISTORY_FILE = path.join(HOT_DIR, 'history.jsonl');

const HISTORY_KEEP = 60;

export const DEFAULT_CONFIG = {
  enabled: true, // 控制台常驻进程，默认开启定时采集
  intervalHours: 2, // 采集周期
  lookbackHours: 72, // 默认近 3 天：只保留这个时间窗内发布的热点视频
  maxTopics: 50,
  maxVideos: 30,
};

export function ensureDirs() {
  fs.mkdirSync(HOT_DIR, { recursive: true });
}

export function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      ...structuredClone(DEFAULT_CONFIG),
      ...raw,
      intervalHours: clampNumber(raw.intervalHours, 1, 24, DEFAULT_CONFIG.intervalHours),
      lookbackHours: clampNumber(raw.lookbackHours, 6, 168, DEFAULT_CONFIG.lookbackHours),
      maxTopics: clampNumber(raw.maxTopics, 10, 100, DEFAULT_CONFIG.maxTopics),
      maxVideos: clampNumber(raw.maxVideos, 10, 100, DEFAULT_CONFIG.maxVideos),
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function clampNumber(v, min, max, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

export function saveConfig(cfg) {
  ensureDirs();
  atomicWriteJson(CONFIG_FILE, cfg);
}

export async function saveConfigAsync(cfg) {
  ensureDirs();
  await atomicWriteJsonAsync(CONFIG_FILE, cfg);
}

export function readLatest() {
  try {
    return JSON.parse(fs.readFileSync(LATEST_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export async function saveSnapshotAsync(snapshot) {
  ensureDirs();
  await atomicWriteJsonAsync(LATEST_FILE, snapshot);
  // 流水是附加信息：写失败不应让整次成功抓取变成失败
  try {
    await fs.promises.appendFile(HISTORY_FILE, JSON.stringify(snapshot) + '\n', 'utf8');
    await pruneHistory();
  } catch {
    /* 忽略流水写入失败 */
  }
}

async function pruneHistory() {
  try {
    const lines = (await fs.promises.readFile(HISTORY_FILE, 'utf8')).split('\n').filter(Boolean);
    if (lines.length <= HISTORY_KEEP) return;
    await fs.promises.writeFile(HISTORY_FILE, lines.slice(-HISTORY_KEEP).join('\n') + '\n', 'utf8');
  } catch {
    /* 忽略 */
  }
}

/** 历史摘要（不含完整列表）：给前端做「往期抓取」列表 */
export function readHistory(limit = 20) {
  try {
    const lines = fs.readFileSync(HISTORY_FILE, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (const line of lines.slice(-limit).reverse()) {
      try {
        const s = JSON.parse(line);
        out.push({
          fetchedAt: s.fetchedAt,
          source: s.source,
          topicCount: s.topics?.length || 0,
          videoCount: s.videos?.length || 0,
          error: s.error || null,
        });
      } catch {
        /* 半行忽略 */
      }
    }
    return out;
  } catch {
    return [];
  }
}
