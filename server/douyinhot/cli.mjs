/**
 * 抖音开放 CLI 的连接状态（只读，不发起授权、不续期）。
 *
 * CLI 当前版本没有热点榜接口，所以这里只用来在界面上说明「CLI 是否已连上」：
 * 热点数据来自抖音网页公开热榜，两者是独立的数据链路。
 */

import { execFile } from 'node:child_process';

const CACHE_MS = 5 * 60_000;
let cache = { at: 0, value: null };

const CAPABILITIES = ['查询自己的作品', '获取作品文本', '查询收藏作品'];

export function cliInfo() {
  return {
    supportedHotApi: false,
    capabilities: CAPABILITIES,
    note: 'CLI 当前版本没有热点榜接口；热点数据取自抖音网页公开热榜，无需 CLI 授权。',
  };
}

function friendly(status) {
  if (status === 'valid') return '已连接';
  if (status === 'expired') return '票据已过期，需在抖音 CLI 重新扫码授权';
  if (status === 'missing' || status === 'credentials_missing') return '未登录抖音 CLI';
  if (status === 'scope_insufficient') return '授权范围不足';
  return status || '状态未知';
}

/** 查询 CLI 登录状态；失败时返回结构化错误而不是抛出，避免拖垮状态接口 */
export async function getCliStatus({ force = false } = {}) {
  if (!force && cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  const exe = process.env.DOUYIN_OPEN_CLI_PATH || 'douyin-open-cli';
  const value = await new Promise((resolve) => {
    execFile(exe, ['auth', 'status'], { timeout: 12_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) {
        resolve({
          available: false,
          loggedIn: false,
          credentialStatus: 'unavailable',
          message: String(err.code || err.message || 'CLI 不可用').slice(0, 120),
          ...cliInfo(),
        });
        return;
      }
      try {
        const j = JSON.parse(stdout);
        const d = j?.data || {};
        resolve({
          available: true,
          loggedIn: !!d.logged_in,
          credentialStatus: d.credential_status || (d.logged_in ? 'valid' : 'unknown'),
          expiresAt: d.expires_at || null,
          reauthorizationRequired: !!d.reauthorization_required,
          missingScopes: Array.isArray(d.missing_scopes) ? d.missing_scopes : [],
          message: friendly(d.credential_status),
          ...cliInfo(),
        });
      } catch {
        resolve({
          available: false,
          loggedIn: false,
          credentialStatus: 'unparseable',
          message: 'CLI 返回的登录状态无法解析',
          ...cliInfo(),
        });
      }
    });
  });
  cache = { at: Date.now(), value };
  return value;
}
