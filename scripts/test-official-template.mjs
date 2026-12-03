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
  officialTemplateInfo,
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

  const info = officialTemplateInfo();
  ok(info.headerCount === 33 && info.explicitHeaderCount === 30, '模板信息：头数量口径一致');
  ok(info.transportHeaders.length === 3, '模板信息：3 个传输层头单独标注');
  ok(info.system.sections.length === 35, '模板信息：system 段落清单完整');
  ok(info.body.defaults.max_tokens === 32768, '模板信息：请求体默认值口径一致');
  ok(info.compact.maxTokens === 26214, '模板信息：压缩档位口径一致');
}

out(`\n${pass}/${total} 通过`);
if (pass !== total) {
  out('有失败项');
  process.exit(1);
}
