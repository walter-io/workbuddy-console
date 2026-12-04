/**
 * 主题（深色 / 浅色 / 跟随系统）。
 *
 * 深色样式不是给每个组件加 dark: 前缀，而是在 body 上切一个 `.dark` class：
 * index.css 里的色阶映射会整体反相，所有既有 bg-/text-/border- 工具类自动适配。
 * 这里只负责「决定当前该不该加这个 class」，并在系统主题变化时重算。
 */
export type ThemeMode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'workbuddy-console-theme';

const media =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

let mode: ThemeMode = 'system';
let started = false;

function paint() {
  const dark = mode === 'dark' || (mode === 'system' && !!media?.matches);
  document.body.classList.toggle('dark', dark);
  document.body.style.colorScheme = dark ? 'dark' : 'light';
}

export function getTheme(): ThemeMode {
  return mode;
}

/** 立即生效；默认同时写入 localStorage，作为服务端设置到达前的启动态 */
export function setTheme(next: ThemeMode, persist = true) {
  mode = next;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* 隐私模式下 localStorage 不可用：本次会话内依然生效 */
    }
  }
  paint();
}

/** 应用启动时调用一次；重复调用不会重复注册监听器 */
export function initTheme() {
  if (started) return;
  started = true;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* 同上 */
  }
  mode = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  paint();
  media?.addEventListener?.('change', () => {
    // 手动指定深浅时不跟随系统；只有「跟随系统」才重算
    if (mode === 'system') paint();
  });
}
