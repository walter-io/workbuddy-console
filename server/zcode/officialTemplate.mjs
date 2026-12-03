/**
 * ZCode 反代的「官方客户端请求模板」说明（只读）。
 *
 * ZCode 反代与 WorkBuddy 反代不同：它的对齐不是"可选优化"，而是**硬性前置条件**——
 * 上游 zcode.z.ai 的 Start Plan 风控按字节校验 body（三段 cached system）与客户端指纹头，
 * 少一段/多一段、头缺一项都会 405/3012。所以：
 *   - 真正的实现在 gift.mjs（giftHeaders / dressBody）与 zcode_prompt_bytes.mjs（官方 prompt 字节）；
 *   - 本模块**只描述**它，给页面展示与排障用，不参与请求构造，也不提供"关闭对齐"的开关。
 *
 * 头清单里的占位值（<...>）是运行期由 giftHeaders() 填入的真实值。
 */
import os from 'node:os';
import { zcodeAppVersion, ZCODE_GIFT_ORIGIN } from './gift.mjs';
import { PROMPT_SHA256 } from './zcode_prompt_bytes.mjs';

/** 官方客户端 prompt 字节的校验值（SHA-256 前 16 位；改 PROMPT 必须同步这里） */
export function promptHashRows() {
  return [
    { key: 'cliPrefix', value: PROMPT_SHA256.cliPrefix },
    { key: 'stableSections[0]', value: PROMPT_SHA256.stableSection0 },
    { key: 'stableSections[1]', value: PROMPT_SHA256.stableSection1 },
    { key: 'dynamicBehavior', value: PROMPT_SHA256.dynamicBehavior },
    { key: 'sessionGuidance', value: PROMPT_SHA256.sessionGuidance },
    { key: 'contextManagement', value: PROMPT_SHA256.contextManagement },
  ];
}

/**
 * 模板描述（页面直接渲染）。`version` 可注入，便于测试不走本机探测。
 */
export function zcodeOfficialTemplate({ version } = {}) {
  const appVersion = version || zcodeAppVersion();
  return {
    id: 'zcode',
    label: 'ZCode 官方客户端',
    clientVersion: appVersion,
    summary:
      '出站 body 由 dressBody() 改写成 ZCode 客户端形态（恰好三段 cached system），请求头为客户端指纹全套；' +
      '上游按字节校验，缺一段/少一头即 405/3012，因此这里只展示、不提供关闭开关。',
    headers: [
      { name: 'content-type', value: 'application/json', note: '请求体类型' },
      { name: 'Authorization', value: 'Bearer <zcodejwttoken>', note: '本机登录态，零配置' },
      { name: 'anthropic-version', value: '2023-06-01', note: 'Anthropic Messages 协议版本' },
      { name: 'HTTP-Referer', value: ZCODE_GIFT_ORIGIN, note: '官网域来源标记' },
      { name: 'User-Agent', value: `ZCode/${appVersion} ai-sdk/anthropic/3.0.81`, note: '客户端 + SDK 版本' },
      { name: 'X-ZCode-App-Version', value: appVersion, note: '必须 ≥ 3.17.2，低于按旧客户端拒绝' },
      { name: 'X-Title', value: 'Z Code@electron', note: '桌面端标记' },
      { name: 'X-Release-Channel', value: 'production', note: '发布通道' },
      { name: 'X-Client-Language', value: 'zh-CN', note: '界面语言' },
      { name: 'X-Client-Timezone', value: 'Asia/Shanghai', note: '时区' },
      { name: 'X-ZCode-Agent', value: 'glm', note: 'agent 形态' },
      { name: 'X-Platform', value: `${process.platform}-${process.arch}`, note: '平台-架构' },
      {
        name: 'X-Os-Category',
        value: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
        note: '系统大类',
      },
      { name: 'X-Os-Version', value: os.release(), note: '系统内核版本' },
      { name: 'x-request-id', value: '<uuid>', note: '每请求新铸' },
      { name: 'x-zcode-session-type', value: 'main', note: '主会话（子代理另有取值）' },
      { name: 'x-zcode-trace-id', value: '<uuid>', note: '追踪 ID' },
      { name: 'x-zcode-query-source', value: 'main_turn', note: '主轮次来源' },
      { name: 'X-Device-Mid', value: '<本机派生设备 ID>', note: '设备指纹（网关一致性校验用）' },
      { name: 'x-session-id', value: '<会话 ID>', note: '客户端显式传或按首条 user 消息派生' },
    ],
    headerNote: '头族由 giftHeaders() 统一产出；Authorization 里的 jwt 来自本机 ZCode 登录态，绝不写日志。',
    body: {
      title: 'dress 后的请求体骨架',
      defaults: [
        { key: 'system', value: '恰好 3 段文本块，均带 cache_control: {type:"ephemeral"}', note: '多一段就会被 405/3012' },
        { key: 'system[0]', value: 'cliPrefix', note: '官方前缀「You are ZCode, an interactive agent」' },
        { key: 'system[1]', value: 'stableSections（两段合并）', note: '与客户端字节一致' },
        { key: 'system[2]', value: 'dynamicBehavior + sessionGuidance + 环境段 + poweredBy + contextManagement + 调用方 system', note: '调用方自己的 system 并入尾部，不丢弃' },
        { key: 'messages', value: '前插一条 user 的 <system-reminder> 当前日期', note: '与客户端首轮一致' },
        { key: 'metadata.user_id', value: '{ device_id, account_uuid:"", session_id }', note: '设备与会话命名' },
        { key: 'cache_control', value: '只保留最后一条消息的最后一个 block；tools 上全删', note: '缓存标记位置是校验点之一' },
      ],
      rules: [
        'dress 只在协议入口之后、出站之前做一次，四条链路共用同一份 gift.mjs',
        '调用方 system 并进第 3 段尾部，所以别在入口处丢掉 system',
        'prompt 字节常量改动必须同步更新 zcode_prompt_bytes.mjs 顶部的 SHA-256',
      ],
      note: 'dress 规则来自 ZCode 3.17.2/3.18.2 客户端源码；改任何一段都会直接 405/3012，改前先跑回归。',
    },
    extra: {
      title: '官方 prompt 字节校验（SHA-256 前 16 位）',
      badges: ['3 段 cached system', '字节级校验'],
      rows: promptHashRows(),
      note: '这 6 段文本与客户端逐字节一致；启动回归会重算哈希，不一致就说明有人改了常量。',
    },
    notes: [
      'ZCode 上游是 zcode.z.ai（不是 WorkBuddy），头与 body 都只按 ZCode 官方客户端对齐。',
      '并发槽位（每账号 2 / 全局 3）也是官方 Start Plan 的硬限制，超限回 3008，见 gift.mjs。',
    ],
  };
}
