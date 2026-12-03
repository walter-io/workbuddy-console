/**
 * Loomy 反代的「官方客户端请求模板」。
 *
 * 与本文件同级的 loomyProxy.mjs 是纯透传反代：body 原样转发，只补请求头。
 * 早先只带 `content-type` / `authorization` / `x-user-id`——能通，但上游看到的是一台
 * "没有归因信息的网关"。官方客户端（Loomy 0.9.39，opencode 内核 + @ai-sdk/openai-compatible）
 * 真正发出去的请求头是：
 *   Accept / Content-Type / Authorization / token（useSessionAuth 时双写）
 *   loomy-version（withLoomyVersionHeader）
 *   traceparent（W3C；实测缺失时 chat/completions 会挂死到超时）
 *   ChatId / MsgId / TurnId / InvokeOrigin / X-Loomy-Request-Purpose（归因族，服务端按轮次扣分）
 *
 * 依据（本机安装的客户端源码，非猜测）：
 *   electron/llm/llm-completion.js         → 头构造与 token 双写
 *   electron/utils/request-headers.js      → 归因头字段与取值规则
 *   electron/utils/app-version.js          → loomy-version
 *   electron/utils/request-purpose.js      → 用途枚举（chat.message 等 17 项）
 *   electron/opencode/stream-coordinator.js→ 主对话统一 purpose=chat.message、invokeOrigin=user
 *
 * 与 WorkBuddy 模板的差异：这里没有"可选档位"，但保留一个总开关（cfg.loomyProxy.official，
 * 默认开）——万一上游改版，可以退回最小头。ID 由消息内容派生（官方由渲染进程生成），
 * 保证同一会话/同一轮在多次重试中稳定，不会来回变。
 */
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

/** 探测不到版本时的兜底（本机实测 0.9.39） */
export const LOOMY_VERSION_FALLBACK = '0.9.39';

/** 官方对话主链路固定用途（request-purpose.js 的协议枚举值） */
export const LOOMY_CHAT_PURPOSE = 'chat.message';

const VERSION_TTL = 10 * 60 * 1000;
let versionCache = { at: 0, value: '' };

/**
 * 本机 Loomy 版本：读安装项的 DisplayVersion（对齐官方客户端发出去的 loomy-version）。
 * 读不到回落到 LOOMY_VERSION_FALLBACK。结果缓存 10 分钟；测试可注入版本绕开探测。
 */
export function loomyVersion() {
  const forced = String(process.env.LOOMY_VERSION || '').trim();
  if (forced) return Promise.resolve(forced);
  if (versionCache.value && Date.now() - versionCache.at < VERSION_TTL) return Promise.resolve(versionCache.value);
  if (process.platform !== 'win32') {
    versionCache = { at: Date.now(), value: LOOMY_VERSION_FALLBACK };
    return Promise.resolve(LOOMY_VERSION_FALLBACK);
  }
  const script =
    "$ErrorActionPreference='SilentlyContinue';" +
    "Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' |" +
    " Where-Object { $_.DisplayName -like 'Loomy*' } |" +
    ' Select-Object -First 1 -ExpandProperty DisplayVersion';
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 10_000, windowsHide: true },
      (err, stdout) => {
        const v = String(stdout || '').trim();
        const value = !err && /^\d+(\.\d+)+$/.test(v) ? v : LOOMY_VERSION_FALLBACK;
        versionCache = { at: Date.now(), value };
        resolve(value);
      }
    );
  });
}

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

/** 首条 user 消息 → ChatId（同一会话稳定；官方 ChatId 由渲染进程生成，这里是等价派生） */
export function deriveChatId(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const first = msgs.find((m) => m && m.role === 'user');
  if (!first) return 'chat-proxy-' + crypto.randomBytes(8).toString('hex');
  return 'chat-proxy-' + sha(JSON.stringify(first.content ?? '')).slice(0, 16);
}

/** 最后一条 user 消息 → MsgId（同一轮稳定；工具循环里最后一条 user 不变，所以 MsgId 也不会变） */
export function deriveMsgId(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  let last = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i] && msgs[i].role === 'user') {
      last = msgs[i];
      break;
    }
  }
  if (!last) return 'msg-proxy-' + crypto.randomBytes(8).toString('hex');
  return 'msg-proxy-' + sha(JSON.stringify(last.content ?? '')).slice(0, 16);
}

/**
 * 官方客户端对话请求头（顺序与字段对齐客户端）。
 * @param {object} o
 * @param {string} o.session  登录态 session（auth-session.json）
 * @param {string} [o.version] 已探测的 Loomy 版本，缺省用 LOOMY_VERSION_FALLBACK
 * @param {string} [o.chatId]  会话 ID，缺省随机
 * @param {string} [o.msgId]   本轮消息 ID，缺省随机
 */
export function buildLoomyHeaders({
  session,
  version = LOOMY_VERSION_FALLBACK,
  chatId,
  msgId,
  purpose = LOOMY_CHAT_PURPOSE,
  invokeOrigin = 'user',
} = {}) {
  const traceId = crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  const chat = String(chatId || '').trim() || 'chat-proxy-' + crypto.randomBytes(8).toString('hex');
  const msg = String(msgId || '').trim() || 'msg-proxy-' + crypto.randomBytes(8).toString('hex');
  const token = String(session || '');
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    // useSessionAuth 的 provider（imodel 就是）官方客户端会额外带 token 头
    token,
    'loomy-version': String(version || LOOMY_VERSION_FALLBACK),
    traceparent: `00-${traceId}-${spanId}-01`,
    ChatId: chat,
    MsgId: msg,
    TurnId: msg,
    InvokeOrigin: invokeOrigin === 'system' ? 'system' : 'user',
    'X-Loomy-Request-Purpose': purpose,
  };
}

/**
 * 页面用的模板描述。version 可注入（测试用），缺省现探测。
 */
export function loomyOfficialTemplate({ version } = {}) {
  const v = version || LOOMY_VERSION_FALLBACK;
  return {
    id: 'loomy',
    label: 'Loomy 官方客户端',
    clientVersion: v,
    summary:
      '出站请求头按 Loomy 客户端 0.9.39（opencode 内核）对齐：loomy-version / traceparent / ' +
      'ChatId·MsgId·TurnId 归因族 / token 双写；请求体保持纯透传，不做协议改写。',
    headers: [
      { name: 'Accept', value: 'application/json', note: '官方 llm-completion 链路显式带' },
      { name: 'Content-Type', value: 'application/json', note: '请求体类型' },
      { name: 'Authorization', value: 'Bearer <Loomy session>', note: '登录态 auth-session.json 的 session' },
      { name: 'token', value: '<同一 session>', note: 'useSessionAuth 时官方客户端额外带 token 头' },
      { name: 'loomy-version', value: v, note: 'withLoomyVersionHeader 注入（本机安装版本）' },
      {
        name: 'traceparent',
        value: '00-<32hex>-<16hex>-01',
        note: 'W3C 追踪；实测缺失时 chat/completions 会挂死到超时',
      },
      { name: 'ChatId', value: 'chat-proxy-<16hex>', note: '同会话稳定：首条 user 消息哈希' },
      { name: 'MsgId', value: 'msg-proxy-<16hex>', note: '同一轮稳定：最后一条 user 消息哈希' },
      { name: 'TurnId', value: '<同 MsgId>', note: '本轮扣分归属（官方与 MsgId 同值）' },
      { name: 'InvokeOrigin', value: 'user', note: 'user | system（后台 agent 用 system）' },
      { name: 'X-Loomy-Request-Purpose', value: LOOMY_CHAT_PURPOSE, note: '协议枚举值（共 17 种，主对话固定 chat.message）' },
    ],
    headerNote:
      '上游只强校验 Authorization；其余是官方客户端的追踪/归因头，补齐后统计与扣分挂到正确会话轮次。' +
      '关闭「对齐官方头」会退回只有 Authorization 的最小头（旧行为）。',
    body: {
      title: '请求体（纯透传）',
      defaults: [
        { key: 'stream', value: '恒 true', note: '上游非流式会长时间挂起（实测 40s 0 字节），本地再聚合' },
        { key: 'messages / tools / temperature / max_tokens', value: '原样透传', note: '不做协议转换，不改写字段' },
        { key: 'body 构造方', value: '客户端（opencode + @ai-sdk/openai-compatible）', note: '反代不参与' },
      ],
      rules: [
        '只对齐请求头：任何 body 改写都可能破坏 opencode 的 tool_call 结构',
        '流式原样转发 OpenAI SSE；非流式在本地聚合成完整 completion',
      ],
      note: '官方客户端 body 由 opencode 生成；反代保持同一套 OpenAI 兼容协议，不额外注入 system。',
    },
    extra: {
      title: '归因 ID 派生（官方由渲染进程生成，反代按消息内容派生）',
      badges: ['loomy-version 探测', '归因头族', '纯透传'],
      rows: [
        { key: 'ChatId', value: '首条 user 消息 → chat-proxy-<sha256 前 16 位>' },
        { key: 'MsgId / TurnId', value: '最后一条 user 消息 → msg-proxy-<sha256 前 16 位>（同一轮稳定）' },
        { key: 'traceparent', value: '每请求随机 00-<32hex>-<16hex>-01' },
        { key: 'X-Loomy-Request-Purpose', value: LOOMY_CHAT_PURPOSE },
        { key: 'X-Loomy-Source', value: 'glasses（仅眼镜端；反代不发）' },
      ],
      note: 'ID 派生是确定性的：同一会话/同一轮的多次重试、工具循环里都不会变，避免上游把一次任务记成多个轮次。',
    },
    notes: [
      'Loomy 上游是 loomyad.xunfei.cn（讯飞），与 WorkBuddy / ZCode 是完全不同的产品，模板各管各的。',
      '版本探测读的是安装项 DisplayVersion；探测不到时用兜底 0.9.39，不会阻塞请求。',
    ],
  };
}
