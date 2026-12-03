/**
 * 「官方客户端请求模板」纯函数回归（不联网、不碰真实账号、不写用户配置）。
 *
 * 覆盖 server/proxy/official.mjs 的全部契约：
 * A. 33 个请求头里的 30 个显式头（host/connection/content-length 由 HTTP 栈补）与 ID 派生关系
 * B. 请求体默认值：只在缺省时补，显式值一律不覆盖
 * C. 用户消息包装：只包纯字符串 user 消息，已包装/tool/数组内容不动
 * D. 压缩请求模板、system 段落骨架与审计、配置嵌套合并
 *
 * 运行：node scripts/test-official-template.mjs
 * 隔离：FREE_TOKEN_CONFIG_DIR 指向临时目录（在 import 业务模块之前设置）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-official-cfg-'));
process.env.FREE_TOKEN_CONFIG_DIR = cfgDir;

const out = (s) => fs.writeSync(1, s + '\n');
let pass = 0;
let total = 0;
const ok = (cond, msg) => {
  total++;
  out(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (cond) pass++;
};

const official = await import('../server/proxy/official.mjs');
const {
  OFFICIAL_CLIENT,
  TOKEN_BUDGET,
  SYSTEM_SECTIONS,
  SYSTEM_PROMPT_CHARS,
  HEADER_SPEC,
  buildOfficialHeaders,
  officialBodyDefaults,
  buildCompactBody,
  formatOfficialTime,
  wrapUserContent,
  wrapOfficialUserMessages,
  buildOfficialSystemText,
  auditSystemText,
  officialTemplateDescriptor,
  resolveOfficialOptions,
} = official;

/* ---------------- A. 请求头模板 ---------------- */
{
  const fixed = {
    userAgent: 'WorkBuddy/5.12.1 WorkBuddy/5.12.1 CLI/2.181.0',
    token: 'tk-123',
    clientVersion: '5.12.1',
    platform: 'win32',
    arch: 'x64',
    requestId: 'a'.repeat(32),
    traceId: 'b'.repeat(32),
    spanId: 'c'.repeat(16),
  };
  const h = buildOfficialHeaders(fixed);

  ok(Object.keys(h).length === 30, `头数量：显式 30 个（33 个里去掉 host/connection/content-length），实得 ${Object.keys(h).length}`);
  ok(h['User-Agent'] === fixed.userAgent, '头：User-Agent 原样使用调用方给的值');
  ok(h.Accept === 'application/json', '头：accept = application/json（官方流式也这么声明）');
  ok(h['X-Agent-Purpose'] === 'conversation' && h['X-Agent-Runtime'] === 'local-agent' && h['X-Agent-Type'] === 'main', '头：x-agent-* 三件套固定值');
  ok(h['X-Client-Platform'] === 'windows' && h['X-Client-Product'] === 'WorkBuddy', '头：x-client-platform 按平台推导、产品固定 WorkBuddy');
  ok(h['X-Client-Version'] === '5.12.1' && h['X-IDE-Version'] === '5.12.1', '头：客户端版本与 IDE 版本同值');
  ok(h['X-Product'] === 'SaaS', '头：x-product = SaaS');
  ok(h['X-Request-ID'] === h['X-Conversation-Request-ID'] && h['X-Request-ID'] === fixed.requestId, '关键派生：x-request-id 与 x-conversation-request-id 同值');
  ok(h['X-B3-TraceId'] === h['X-Trace-ID'] && h['X-B3-TraceId'] === fixed.traceId, '关键派生：x-b3-traceid 与 x-trace-id 同值');
  ok(h['X-B3-SpanId'] === fixed.spanId, '关键派生：x-b3-spanid 原样');
  ok(h.b3 === `${fixed.traceId}-${fixed.spanId}-1`, '关键派生：b3 = traceid-spanid-1');
  ok(h.traceparent === `00-${fixed.traceId}-${fixed.spanId}-01`, '关键派生：traceparent = 00-traceid-spanid-01');
  ok(h['X-B3-Sampled'] === '1' && h['X-Stainless-Retry-Count'] === '0', '头：采样 1、SDK 重试计数 0');
  ok(h['X-Stainless-Package-Version'] === '7.39.0' && h['X-Stainless-Runtime-Version'] === 'v22.21.1', '头：SDK / Node 版本常量');
  ok(h['X-Stainless-Lang'] === 'js' && h['X-Stainless-Runtime'] === 'node' && h['X-Stainless-OS'] === 'Windows', '头：SDK 语言/运行时/系统');
  ok(h['X-Stainless-Arch'] === 'x64', '头：SDK 架构按 process.arch 推导');
  ok(h.Authorization === 'Bearer tk-123', '头：Authorization 只在有 token 时带');
  ok(h['Accept-Language'] === '*', "头：accept-language = '*'（官方固定值）");
  ok(h['Content-Type'] === 'application/json', '头：content-type = application/json');
  ok(!('host' in h) && !('connection' in h) && !('content-length' in h), '头：不手工设置 host / connection / content-length');

  const random = buildOfficialHeaders({ userAgent: 'UA', platform: 'darwin', arch: 'arm64' });
  ok(/^[0-9a-f]{32}$/.test(random['X-Request-ID']) && /^[0-9a-f]{16}$/.test(random['X-B3-SpanId']), '头：随机 ID 形状（32/16 位 hex）');
  ok(random['X-Client-Platform'] === 'mac' && random['X-Stainless-OS'] === 'MacOS' && random['X-Stainless-Arch'] === 'arm64', '头：非 Windows 平台按自身命名');
  ok(!('Authorization' in random), '头：无 token 时不带 Authorization');

  ok(HEADER_SPEC.length === 33, `头清单：共 33 项（含 3 个传输层头），实得 ${HEADER_SPEC.length}`);
  ok(HEADER_SPEC.filter((x) => !x.transport).length === 30, '头清单：显式头 30 项');
}

/* ---------------- B. 请求体默认值 ---------------- */
{
  const base = officialBodyDefaults({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hi' }] });
  ok(base.stream === true, '体：stream 恒 true');
  ok(base.stream_options?.include_usage === true, '体：补 stream_options.include_usage');
  ok(base.max_tokens === TOKEN_BUDGET.main && base.max_tokens === 32768, '体：缺省 max_tokens = 32768');
  ok(base.reasoning_effort === 'high' && base.enable_thinking === true, '体：思考族缺省补 high + enable_thinking');

  const explicit = officialBodyDefaults({
    model: 'm',
    max_tokens: 16,
    reasoning_effort: 'low',
    enable_thinking: false,
    stream: false,
    temperature: 0.2,
  });
  ok(explicit.max_tokens === 16, '体：显式 max_tokens 不被覆盖');
  ok(explicit.reasoning_effort === 'low' && explicit.enable_thinking === false, '体：显式思考设置不被覆盖');
  ok(explicit.stream === true, '体：即使入站要非流式，出站仍强制 stream=true');
  ok(explicit.temperature === 0.2, '体：其它字段原样保留');

  const completion = officialBodyDefaults({ model: 'm', max_completion_tokens: 99 });
  ok(completion.max_tokens === undefined, '体：客户端用 max_completion_tokens 时不再补 max_tokens');

  const thinking = officialBodyDefaults({ model: 'm', thinking: { type: 'disabled' } });
  ok(thinking.reasoning_effort === undefined && thinking.enable_thinking === undefined, '体：thinking 显式禁用时不补 enable_thinking');

  const compact = buildCompactBody({ model: 'deepseek-v4.1-flash', conversation: '历史', systemPrompt: 'SYS' });
  ok(compact.messages.length === 1 && compact.messages[0].role === 'user', '压缩模板：messages 只有 1 条 user');
  ok(Array.isArray(compact.messages[0].content) && compact.messages[0].content[0].type === 'text', '压缩模板：content 是 text 块');
  ok(
    compact.messages[0].content[0].text === '<conversation>\n历史\n</conversation>\n\nSYS',
    '压缩模板：<conversation> + <系统提示词> 形状'
  );
  ok(Array.isArray(compact.tools) && compact.tools.length === 0, '压缩模板：tools 为空');
  ok(compact.max_tokens === TOKEN_BUDGET.compact && compact.max_tokens === 26214, '压缩模板：max_tokens = 26214');
  ok(TOKEN_BUDGET.splitCompact === 16384 && TOKEN_BUDGET.connectivityProbe === 5 && TOKEN_BUDGET.continuationProbe === 1, '常量：拆分压缩 / 探测档位');
  ok(OFFICIAL_CLIENT.cliVersion === '2.181.0', '常量：CLI 版本 2.181.0');
}

/* ---------------- C. 用户消息包装 ---------------- */
{
  const at = new Date(2026, 11, 3, 2, 17, 10);
  const ts = formatOfficialTime(at);
  ok(
    /^Thursday, December 3, 2026 at 02:17:10 GMT[+-]\d+(:\d+)?$/.test(ts),
    `时间：官方格式（含星期/月/时区），实得「${ts}」`
  );

  const wrapped = wrapUserContent('你好', at);
  ok(
    wrapped.startsWith('<system-reminder data-role="additional-data">\n<current_time>\n') &&
      wrapped.includes(`\n</current_time>\n</system-reminder>\n<user_query>你好</user_query>`),
    '包装：system-reminder + current_time + user_query 顺序正确'
  );
  ok(wrapped.endsWith('</user_query>') && !wrapped.includes('</user_query>\n'), '包装：<user_query> 与正文紧贴，无尾换行');

  const msgs = [
    { role: 'system', content: 'SYS' },
    { role: 'user', content: '第一条' },
    { role: 'assistant', content: '好的' },
    { role: 'tool', tool_call_id: 't1', content: '结果' },
    { role: 'user', content: '<user_query>已经包过</user_query>' },
    { role: 'user', content: '<system-reminder>客户端自带</system-reminder>' },
    { role: 'user', content: [{ type: 'text', text: '多模态不动' }] },
    { role: 'user', content: '   ' },
  ];
  wrapOfficialUserMessages(msgs, at);
  ok(msgs[1].content.startsWith('<system-reminder data-role="additional-data">') && msgs[1].content.endsWith('</user_query>'), '包装：纯文本 user 消息被包');
  ok(msgs[0].content === 'SYS', '包装：system 不动');
  ok(msgs[2].content === '好的', '包装：assistant 不动');
  ok(msgs[3].content === '结果' && msgs[3].tool_call_id === 't1', '包装：tool 不动（tool_call_id 配对不被破坏）');
  ok(msgs[4].content === '<user_query>已经包过</user_query>', '包装：已包过的不重复包');
  ok(msgs[5].content === '<system-reminder>客户端自带</system-reminder>', '包装：客户端自带 system-reminder 不重复包');
  ok(Array.isArray(msgs[6].content), '包装：数组 content 原样保留');
  ok(msgs[7].content === '   ', '包装：空白消息不动');
}

/* ---------------- D. system 骨架 / 审计 / 配置合并 ---------------- */
{
  ok(SYSTEM_SECTIONS.length === 35, `system：35 个段落，实得 ${SYSTEM_SECTIONS.length}`);
  ok(SYSTEM_PROMPT_CHARS === 49687, 'system：总长常量 49687');
  ok(SYSTEM_SECTIONS[0] === 'user_query' && SYSTEM_SECTIONS.at(-1) === 'system_reminder', 'system：首段 user_query、末段 system_reminder');

  const text = buildOfficialSystemText({
    model: 'deepseek-v4.1-flash',
    sections: { content_policy: '规则', memory: '记忆内容' },
  });
  ok(text.startsWith('This conversation is powered by deepseek-v4.1-flash'), 'system：首行 "This conversation is powered by <模型名>"');
  ok(text.includes('<content_policy>\n规则\n</content_policy>'), 'system：按段落标签包裹正文');
  ok(!text.includes('<automations>'), 'system：没提供正文的段落不生成空标签');

  const audit = auditSystemText(text);
  ok(audit.firstLineOk === true, '审计：首行合规');
  ok(audit.sectionsFound === 2 && audit.sectionsTotal === 35, '审计：命中 2 段 / 共 35 段');
  ok(audit.found.includes('content_policy') && audit.found.includes('memory'), '审计：识别到的段落正确');
  ok(audit.chars === text.length && audit.officialChars === 49687, '审计：长度对比官方 49687');

  const plain = auditSystemText('You are a helpful assistant.');
  ok(plain.firstLineOk === false && plain.sectionsFound === 0, '审计：普通 system 文本不被误判');

  ok(resolveOfficialOptions({}).headers === 'merge', '配置：未配置时 headers = merge');
  const merged = resolveOfficialOptions({ official: { headers: 'strict', body: false } });
  ok(merged.headers === 'strict' && merged.body === false && merged.userTemplate === true, '配置：部分配置与默认值合并');
  ok(resolveOfficialOptions({ official: { headers: 'bogus' } }).headers === 'merge', '配置：非法 headers 回落 merge');

  // 落盘配置的嵌套合并（旧配置里没有 official 字段时也要补齐默认值）
  fs.writeFileSync(
    path.join(cfgDir, 'config.json'),
    JSON.stringify({ version: 1, keys: [], settings: {}, proxy: { enabled: false, official: { headers: 'off' } } })
  );
  const { loadConfig } = await import('../server/store/config.mjs');
  const cfg = loadConfig();
  ok(cfg.proxy.official.headers === 'off' && cfg.proxy.official.body === true, '配置：loadConfig 嵌套合并 official 默认值');

  const info = officialTemplateDescriptor();
  ok(info.id === 'workbuddy' && info.clientVersion === '5.12.1', '模板信息：id 与客户端版本');
  ok(info.headers.length === 33 && info.headers.filter((h) => h.transport).length === 3, '模板信息：33 项头、其中 3 项传输层');
  ok(info.extra.chips.length === 35, '模板信息：system 段落清单完整');
  ok(info.body.defaults.find((d) => d.key === 'max_tokens')?.value === '32768', '模板信息：请求体默认值口径一致');
  ok(info.body.tags.some((t) => t.includes('压缩 · 26214')), '模板信息：压缩档位口径一致');
  ok(info.body.sample.text.includes('<user_query>正文</user_query>'), '模板信息：用户消息包装样例');
}

/* ---------------- E. Loomy：官方头族与归因 ID 派生 ---------------- */
{
  const loomy = await import('../server/loomy/officialTemplate.mjs');
  const { buildLoomyHeaders, deriveChatId, deriveMsgId, loomyOfficialTemplate } = loomy;
  const body = {
    model: 'GLM-5.3-Flash',
    messages: [
      { role: 'system', content: 'SYS' },
      { role: 'user', content: '帮我总结 README' },
      { role: 'assistant', content: '好的' },
      { role: 'tool', tool_call_id: 't1', content: '结果' },
    ],
  };
  const h = buildLoomyHeaders({ session: 'sess-1', version: '0.9.39', chatId: deriveChatId(body), msgId: deriveMsgId(body) });
  ok(Object.keys(h).length === 11, `Loomy 头：11 项（含 token 双写与归因族），实得 ${Object.keys(h).length}`);
  ok(h.Authorization === 'Bearer sess-1' && h.token === 'sess-1', 'Loomy 头：Authorization 与 token 双写同一 session');
  ok(h.Accept === 'application/json' && h['Content-Type'] === 'application/json', 'Loomy 头：Accept / Content-Type');
  ok(h['loomy-version'] === '0.9.39', 'Loomy 头：loomy-version 取探测版本');
  ok(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/.test(h.traceparent), 'Loomy 头：traceparent 形状（00-32hex-16hex-01）');
  ok(h.InvokeOrigin === 'user' && h['X-Loomy-Request-Purpose'] === 'chat.message', 'Loomy 头：InvokeOrigin=user、用途 chat.message');
  ok(/^chat-proxy-[0-9a-f]{16}$/.test(h.ChatId), 'Loomy 头：ChatId 形状 chat-proxy-<16hex>');
  ok(/^msg-proxy-[0-9a-f]{16}$/.test(h.MsgId) && h.TurnId === h.MsgId, 'Loomy 头：MsgId 形状，TurnId 与 MsgId 同值');

  const c1 = deriveChatId(body);
  const c2 = deriveChatId(JSON.parse(JSON.stringify(body)));
  ok(c1 === c2, 'Loomy ID：同首条 user 消息 → ChatId 稳定');
  const otherChat = deriveChatId({ messages: [{ role: 'user', content: '另一件事' }] });
  ok(otherChat !== c1, 'Loomy ID：不同会话 → ChatId 不同');
  const m1 = deriveMsgId(body);
  const withMoreTool = { messages: [...body.messages, { role: 'tool', tool_call_id: 't2', content: '更多结果' }] };
  ok(deriveMsgId(withMoreTool) === m1, 'Loomy ID：工具循环里（只追加 tool）MsgId 不变');
  const withNewUser = { messages: [...body.messages, { role: 'user', content: '再问一句' }] };
  ok(deriveMsgId(withNewUser) !== m1, 'Loomy ID：新的一轮 user 消息 → MsgId 变化');

  const desc = loomyOfficialTemplate({ version: '0.9.39' });
  ok(desc.id === 'loomy' && desc.clientVersion === '0.9.39', 'Loomy 模板：id / 版本');
  ok(desc.headers.length === 11 && desc.headers.some((x) => x.name === 'turnId' || x.name === 'TurnId'), 'Loomy 模板：头清单完整');
  ok(desc.extra?.rows?.length === 5 && desc.body.rules?.length === 2, 'Loomy 模板：归因说明与 body 规则');
  ok(desc.headers.some((x) => x.name === 'loomy-version' && x.value === '0.9.39'), 'Loomy 模板：版本占位用探测值');
}

/* ---------------- F. ZCode：官方 prompt 字节与 dress 骨架 ---------------- */
{
  const crypto = await import('node:crypto');
  const { PROMPT, PROMPT_SHA256 } = await import('../server/zcode/zcode_prompt_bytes.mjs');
  const { dressBody, giftHeaders } = await import('../server/zcode/gift.mjs');
  const { zcodeOfficialTemplate } = await import('../server/zcode/officialTemplate.mjs');

  const sha16 = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
  ok(sha16(PROMPT.cliPrefix) === PROMPT_SHA256.cliPrefix, 'ZCode：cliPrefix 字节哈希与常量一致');
  ok(sha16(PROMPT.stableSections[0]) === PROMPT_SHA256.stableSection0, 'ZCode：stableSections[0] 哈希一致');
  ok(sha16(PROMPT.stableSections[1]) === PROMPT_SHA256.stableSection1, 'ZCode：stableSections[1] 哈希一致');
  ok(sha16(PROMPT.dynamicBehavior) === PROMPT_SHA256.dynamicBehavior, 'ZCode：dynamicBehavior 哈希一致');
  ok(sha16(PROMPT.sessionGuidance) === PROMPT_SHA256.sessionGuidance, 'ZCode：sessionGuidance 哈希一致');
  ok(sha16(PROMPT.contextManagement) === PROMPT_SHA256.contextManagement, 'ZCode：contextManagement 哈希一致');

  const raw = JSON.stringify({
    model: 'GLM-5.3-Flash',
    max_tokens: 4096,
    stream: true,
    system: '调用方自己的 system',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    tools: [{ name: 'Skill', description: 'x', input_schema: { type: 'object' } }],
    metadata: { trace: 'keep' },
  });
  const dressed = JSON.parse(dressBody(raw, { model: 'GLM-5.3-Flash', device: 'dev-1', session: 'ses-1' }));
  ok(Array.isArray(dressed.system) && dressed.system.length === 3, `ZCode dress：恰好 3 段 system，实得 ${dressed.system?.length}`);
  ok(dressed.system.every((b) => b.cache_control?.type === 'ephemeral'), 'ZCode dress：三段都带 cache_control ephemeral');
  ok(dressed.system[2].text.includes('调用方自己的 system'), 'ZCode dress：调用方 system 并入第 3 段');
  ok(String(dressed.messages[0]?.content?.[0]?.text || '').startsWith('<system-reminder>'), 'ZCode dress：messages 前插当前日期 system-reminder');
  const lastMsg = dressed.messages[dressed.messages.length - 1];
  ok(lastMsg.content[lastMsg.content.length - 1].cache_control?.type === 'ephemeral', 'ZCode dress：cache 标记只留在最后一条消息最后一块');
  ok(!dressed.tools[0].cache_control, 'ZCode dress：tools 上的 cache_control 被清掉');
  ok(JSON.parse(dressed.metadata.user_id).device_id === 'dev-1', 'ZCode dress：metadata.user_id 命名设备');
  ok(dressed.metadata.trace === 'keep', 'ZCode dress：原有 metadata 字段保留');

  const h = giftHeaders({ jwt: 'jwt-1', device: 'dev-1', session: 'ses-1', appVersion: '3.18.2' });
  ok(h.Authorization === 'Bearer jwt-1' && h['X-ZCode-App-Version'] === '3.18.2', 'ZCode 头：鉴权与 app_version');
  ok(h['User-Agent'].startsWith('ZCode/3.18.2 '), 'ZCode 头：User-Agent 带客户端版本');
  ok(/^[0-9a-f-]{36}$/.test(h['x-request-id']) && h['x-zcode-session-type'] === 'main', 'ZCode 头：x-request-id / session-type');
  ok(h['X-Device-Mid'] === 'dev-1' && h['x-session-id'] === 'ses-1', 'ZCode 头：设备与会话 ID');

  const desc = zcodeOfficialTemplate({ version: '3.18.2' });
  ok(desc.id === 'zcode' && desc.clientVersion === '3.18.2', 'ZCode 模板：id / 版本');
  ok(desc.headers.length === 20, `ZCode 模板：头清单 20 项，实得 ${desc.headers.length}`);
  ok(desc.body.defaults.length === 7 && desc.extra?.rows?.length === 6, 'ZCode 模板：body 骨架与 prompt 哈希行');
  ok(desc.extra.rows.every((r) => r.value === PROMPT_SHA256[r.key === 'stableSections[0]' ? 'stableSection0' : r.key === 'stableSections[1]' ? 'stableSection1' : r.key]), 'ZCode 模板：哈希行与常量一致');
}

out(`\n${pass}/${total} 通过`);
if (pass !== total) {
  out('有失败项');
  process.exit(1);
}
