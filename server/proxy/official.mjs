/**
 * WorkBuddy 官方客户端「出站请求模板」（基于 5.12.1 实测抓包汇总）。
 *
 * 这份模板解决的是「反代请求与官方客户端不像」的问题：上游网关的风控不只看内容
 * （11128，见 sanitize.mjs），也看**请求形状**——头族、请求体顶层参数、用户消息
 * 的包装方式。官方客户端 5.12.1 的一次真实请求长这样：
 *   - 33 个请求头（含 x-stainless-* 这组 OpenAI SDK 指纹头、x-agent-* 运行时标记、
 *     b3 / traceparent 追踪族），其中 host / connection / content-length 由 HTTP 栈自动补；
 *   - 请求体顶层固定带 stream / stream_options.include_usage / tools /
 *     reasoning_effort=high / enable_thinking=true / max_tokens=32768；
 *   - user 消息是 `<system-reminder data-role="additional-data"><current_time>…` +
 *     `<user_query>正文</user_query>` 的包装；
 *   - system 消息 49,687 字符、35 个 `<xxx>` 段落（记忆 / 自动化 / 企微路由等）。
 *
 * 集成策略（重要，别越界）：
 * - 本模块只**描述模板并生成出站形状**，不伪造官方 system 正文。文档只给了段落名与
 *   长度，没有那 49,687 字符的原文；凭空生成段落内容会污染模型语义，也比不发更假。
 *   system 模板只用于 UI 展示与 `auditSystemText()` 诊断。
 * - 三个开关（见 store/config.mjs 的 DEFAULT_OFFICIAL）：
 *     headers: 'merge' | 'strict' | 'off'   —— 头族对齐强度
 *     body:    boolean                     —— 是否补官方请求体默认值
 *     userTemplate: boolean                —— 是否包装用户消息
 *   默认 merge / true / true；任意一项都能在「反向代理 → 官方客户端请求模板」里关掉。
 * - **永远不覆盖调用方显式给了的值**：客户端自己带的 max_tokens / reasoning_effort
 *   原样保留（否则会把「思考关掉」的请求强行改成 high，白烧积分）。
 */
import crypto from 'node:crypto';
import { loadConfig, DEFAULT_OFFICIAL } from '../store/config.mjs';

/* ------------------------------------------------------------------ *
 * 一、版本与常量（全部来自 5.12.1 抓包，改之前先有新的实测样本）
 * ------------------------------------------------------------------ */

export const OFFICIAL_CLIENT = {
  /** 官方桌面端版本：抓包时是 5.12.1；实际出站优先对齐本机安装版本（见 wb.mjs） */
  version: '5.12.1',
  /** 内置 CLI 版本（User-Agent 第三段） */
  cliVersion: '2.181.0',
  /** OpenAI SDK（stainless）版本，官方客户端出站带在 x-stainless-package-version */
  stainlessPackageVersion: '7.39.0',
  /** SDK 上报的 Node 运行时版本（官方客户端内嵌 Electron 的 Node） */
  stainlessRuntimeVersion: 'v22.21.1',
};

/**
 * 官方客户端的 max_tokens 取值表（实测 17 条真实请求）：
 * - 主对话 32768（7 次全部一致）
 * - 压缩 26214（= 32768 × 0.8）
 * - 拆分压缩 16384
 * - 连通性探测 5、续接探测 1
 * 反代只用到 main（默认值）与 compact（buildCompactBody，供未来的「会话压缩」功能）。
 */
export const TOKEN_BUDGET = {
  main: 32768,
  compact: 26214,
  splitCompact: 16384,
  connectivityProbe: 5,
  continuationProbe: 1,
};

/**
 * 官方 system 提示词的段落骨架（顺序即抓包里的出现顺序，35 段）。
 * 只用于展示与诊断——**运行时不注入**（见文件头「集成策略」）。
 */
export const SYSTEM_SECTIONS = [
  'user_query',
  'content_policy',
  'personal_files_safety',
  'regional_conventions',
  'working_modes',
  'agent_loop',
  'result_presentation',
  'final_answer_instructions',
  'automations',
  'tool_use',
  'file_id',
  'doc_url',
  'search_routing',
  'agent_mail',
  'instructions_for_visualizer',
  'visualizer_theme_contract',
  'visualizer_examples',
  'task_management',
  'asking_questions',
  'tool_usage_policy',
  'agent_skills',
  'library_routing',
  'app_development_routing',
  'office_skill_routing',
  'browser_and_computer_use',
  'plugin_management',
  'wecom_routing',
  'expert_management',
  'mcp_configuration',
  'html_validation',
  'response_language',
  'memory_system',
  'memory',
  'thought',
  'system_reminder',
];

/** 抓包样本里最大的几段（字符数）；其余段未单独统计 */
export const SYSTEM_SECTION_CHARS = {
  memory: 9743,
  instructions_for_visualizer: 3036,
  automations: 3170,
  wecom_routing: 2886,
  final_answer_instructions: 2642,
  personal_files_safety: 2269,
};

/** 官方 system 消息总字符数（5.12.1 实测） */
export const SYSTEM_PROMPT_CHARS = 49687;

/** 官方 system 首行（模型名替换占位） */
export const SYSTEM_FIRST_LINE = 'This conversation is powered by {{ modelName }}';

/* ------------------------------------------------------------------ *
 * 二、请求头模板
 * ------------------------------------------------------------------ */

const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');

/** 32 位 hex（官方 x-request-id / x-b3-traceid 形状：UUID 去横线） */
export const newRequestId = () => hex(16);
/** 16 位 hex（x-b3-spanid） */
export const newSpanId = () => hex(8);

/** 运行平台标识：官方只观测到 windows，其它平台按其自身命名（macOS / linux） */
function platformName(platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  return 'linux';
}

function stainlessOs(platform) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'MacOS';
  return 'Linux';
}

/**
 * 生成官方模板的请求头（不含 host / connection / content-length —— 这三个由
 * undici/fetch 的 HTTP 栈按真实值自动补，手工设置反而会被规范忽略或写错）。
 *
 * 返回值是**完整可发送的头对象**（strict 模式直接用它；merge 模式再叠加控制台
 * 自己的网关头）。三个 ID 的派生关系按抓包复原：
 *   x-request-id = x-conversation-request-id = 32 位 hex
 *   x-b3-traceid = x-trace-id = 32 位 hex
 *   x-b3-spanid  = 16 位 hex
 *   b3           = <traceid>-<spanid>-1
 *   traceparent  = 00-<traceid>-<spanid>-01
 */
export function buildOfficialHeaders({
  userAgent,
  token = '',
  clientVersion = OFFICIAL_CLIENT.version,
  platform = process.platform,
  arch = process.arch,
  requestId = newRequestId(),
  traceId = newRequestId(),
  spanId = newSpanId(),
} = {}) {
  const h = {
    'User-Agent': userAgent || `WorkBuddy/${clientVersion} WorkBuddy/${clientVersion} CLI/${OFFICIAL_CLIENT.cliVersion}`,
    Accept: 'application/json',
    'X-Agent-Purpose': 'conversation',
    'X-Agent-Runtime': 'local-agent',
    'X-Agent-Type': 'main',
    'X-Client-Platform': platformName(platform),
    'X-Client-Product': 'WorkBuddy',
    'X-Client-Version': clientVersion,
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Version': clientVersion,
    'X-Product': 'SaaS',
    'X-Request-ID': requestId,
    'X-Conversation-Request-ID': requestId,
    'X-Stainless-Arch': arch === 'arm64' ? 'arm64' : 'x64',
    'X-Stainless-Lang': 'js',
    'X-Stainless-OS': stainlessOs(platform),
    'X-Stainless-Package-Version': OFFICIAL_CLIENT.stainlessPackageVersion,
    'X-Stainless-Retry-Count': '0',
    'X-Stainless-Runtime': 'node',
    'X-Stainless-Runtime-Version': OFFICIAL_CLIENT.stainlessRuntimeVersion,
    'X-B3-TraceId': traceId,
    'X-B3-SpanId': spanId,
    'X-B3-Sampled': '1',
    'X-Trace-ID': traceId,
    b3: `${traceId}-${spanId}-1`,
    traceparent: `00-${traceId}-${spanId}-01`,
    'Content-Type': 'application/json',
    'Accept-Language': '*',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/**
 * 控制台自己的「网关头」：官方 5.12.1 抓包里**没有**这些（新版走 SDK 直连），
 * 但 /v2/chat/completions 这条老网关链路一直靠它们过风控（见 wb.mjs 历史注释），
 * 所以 merge 模式保留、strict 模式才剔除。
 */
export const GATEWAY_HEADER_NAMES = [
  'Origin',
  'Referer',
  'X-CodeBuddy-Request',
  'X-Requested-With',
  'X-User-Id',
  'X-Machine-ID',
  'X-Session-ID',
  'X-Enterprise-Id',
  'X-Domain',
  'X-Root-Request-ID',
  'X-Conversation-Message-ID',
];

/**
 * UI 用的头清单：name + 示例值 + 说明。示例值里 <> 是运行期填充的占位。
 * transport: true 的三个在真实请求里由 HTTP 栈自动生成。
 */
export const HEADER_SPEC = [
  { name: 'User-Agent', value: `WorkBuddy/<本机版本> WorkBuddy/<本机版本> CLI/${OFFICIAL_CLIENT.cliVersion}`, note: '官方客户端 + CLI 双版本标记' },
  { name: 'accept', value: 'application/json', note: 'SDK 默认（流式也声明 json）' },
  { name: 'x-agent-purpose', value: 'conversation', note: '用量归因：对话' },
  { name: 'x-agent-runtime', value: 'local-agent', note: '本地 agent 运行时' },
  { name: 'x-agent-type', value: 'main', note: '主 agent（子 agent 另有取值）' },
  { name: 'x-client-platform', value: 'windows', note: '按本机平台推导' },
  { name: 'x-client-product', value: 'WorkBuddy', note: '产品线' },
  { name: 'x-client-version', value: '<本机版本>', note: '与本机安装版本对齐' },
  { name: 'x-ide-name', value: 'WorkBuddy', note: 'IDE 名' },
  { name: 'x-ide-type', value: 'WorkBuddy', note: 'IDE 类型' },
  { name: 'x-ide-version', value: '<本机版本>', note: 'IDE 版本' },
  { name: 'x-product', value: 'SaaS', note: '计费形态' },
  { name: 'x-request-id', value: '<32 位 hex>', note: '与 x-conversation-request-id 同值' },
  { name: 'x-conversation-request-id', value: '<同 x-request-id>', note: '一次对话请求的 ID' },
  { name: 'x-stainless-arch', value: '<x64|arm64>', note: 'SDK 运行时架构' },
  { name: 'x-stainless-lang', value: 'js', note: 'SDK 语言' },
  { name: 'x-stainless-os', value: 'Windows', note: 'SDK 操作系统' },
  { name: 'x-stainless-package-version', value: OFFICIAL_CLIENT.stainlessPackageVersion, note: 'SDK 版本' },
  { name: 'x-stainless-retry-count', value: '0', note: 'SDK 重试计数' },
  { name: 'x-stainless-runtime', value: 'node', note: 'SDK 运行时' },
  { name: 'x-stainless-runtime-version', value: OFFICIAL_CLIENT.stainlessRuntimeVersion, note: 'SDK 上报的 Node 版本' },
  { name: 'x-b3-traceid', value: '<32 位 hex>', note: '与 x-trace-id 同值' },
  { name: 'x-b3-spanid', value: '<16 位 hex>', note: 'span ID' },
  { name: 'x-b3-sampled', value: '1', note: '采样标记' },
  { name: 'x-trace-id', value: '<同 x-b3-traceid>', note: '追踪 ID' },
  { name: 'b3', value: '<traceid>-<spanid>-1', note: 'B3 单行格式' },
  { name: 'traceparent', value: '00-<traceid>-<spanid>-01', note: 'W3C Trace Context' },
  { name: 'content-type', value: 'application/json', note: '请求体类型' },
  { name: 'authorization', value: 'Bearer <账号 access_token>', note: '账号凭据' },
  { name: 'accept-language', value: '*', note: '官方固定为 *' },
  { name: 'host', value: '<上游 host>', note: 'HTTP 栈自动补', transport: true },
  { name: 'connection', value: 'keep-alive', note: 'HTTP 栈自动补（keep-alive 默认开启）', transport: true },
  { name: 'content-length', value: '<请求体字节数>', note: 'HTTP 栈自动补', transport: true },
];

/**
 * 模板描述（GET /api/proxy/official-template）。
 *
 * 与 ZCode / Loomy 的官方模板接口共用同一套字段（OfficialTemplateDescriptor），
 * 页面用同一个组件渲染，避免三个反代各画一套「官方客户端请求模板」。
 */
export function officialTemplateDescriptor() {
  return {
    id: 'workbuddy',
    label: 'WorkBuddy 官方客户端',
    clientVersion: OFFICIAL_CLIENT.version,
    summary: '出站请求头 / 请求体 / 用户消息包装按官方客户端 5.12.1 实测抓包对齐；开关保存后下一次出站立即生效。',
    headers: HEADER_SPEC.map(({ name, value, note, transport }) => ({ name, value, note, transport: !!transport })),
    headerNote:
      '33 项 = 显式 30 + 传输层 3（host / connection / content-length 由 HTTP 栈自动补，不手工设置）。' +
      '关键派生：x-request-id = x-conversation-request-id、x-b3-traceid = x-trace-id，b3 / traceparent 由后两者派生。',
    body: {
      title: '请求体默认值与档位',
      defaults: [
        { key: 'stream', value: 'true', note: '官方 chat 端点只接受流式' },
        { key: 'stream_options.include_usage', value: 'true', note: '官方靠它拿 usage 记账' },
        { key: 'reasoning_effort', value: 'high', note: '官方默认档位' },
        { key: 'enable_thinking', value: 'true', note: '官方默认开启思考' },
        { key: 'max_tokens', value: String(TOKEN_BUDGET.main), note: '官方主对话实测值' },
      ],
      tags: [
        `主对话 · ${TOKEN_BUDGET.main}`,
        `压缩 · ${TOKEN_BUDGET.compact}`,
        `拆分压缩 · ${TOKEN_BUDGET.splitCompact}`,
        `连通探测 · ${TOKEN_BUDGET.connectivityProbe}`,
        `续接探测 · ${TOKEN_BUDGET.continuationProbe}`,
      ],
      rules: [
        '只包装 role=user 且 content 是纯字符串的消息',
        '已经带 <user_query> / <system-reminder> 的消息不重复包装',
        'tool / assistant 消息一律不动（tool_call_id 配对不能被破坏）',
      ],
      note: '只在调用方没给对应字段时补默认值，显式值一律不覆盖；压缩请求模板的 messages 只有 1 条、tools 为空。',
      sample: {
        title: '用户消息包装',
        text:
          '<system-reminder data-role="additional-data">\\n<current_time>\\n<Thursday, December 3, 2026 at 02:17:10 GMT+8>\\n</current_time>\\n</system-reminder>\\n<user_query>正文</user_query>',
      },
    },
    extra: {
      title: 'system 段落骨架',
      badges: ['35 段', `${SYSTEM_PROMPT_CHARS.toLocaleString('en-US')} 字符`],
      chips: SYSTEM_SECTIONS.map((tag) => ({
        label: SYSTEM_SECTION_CHARS[tag] ? `${tag} · ${SYSTEM_SECTION_CHARS[tag]}` : tag,
        detail: SYSTEM_SECTION_CHARS[tag] ? `实测 ${SYSTEM_SECTION_CHARS[tag]} 字符` : '抓包未单独统计长度',
      })),
      note: '抓包只给了段落骨架与部分长度，正文未入库；运行时不注入伪造段落，只用于对照与排障。',
    },
    notes: [
      '头族、请求体、用户消息三项都只影响出站形状，不动 system 正文：生成假系统提示词会污染模型语义，也比不发更假。',
      '用户消息包装会按本次请求时间重写历史里的 user 消息（官方客户端是入库时包好、时间固定），长对话可能降低上游 prompt 缓存命中；介意延迟可单独关掉。',
      'headers=strict 会剔除老网关的 X-CodeBuddy-Request / X-User-Id，只有确认网关不校验时才用。',
    ],
  };
}

/* ------------------------------------------------------------------ *
 * 三、请求体模板
 * ------------------------------------------------------------------ */

/**
 * 补官方请求体默认值（就地返回新对象，不改入参）。
 *
 * 只有「调用方没给」才补：
 * - stream 恒 true（官方 chat 端点只接受流式；wb.mjs 原本就是这么发的）
 * - stream_options.include_usage 缺省补上（官方靠它拿 usage 记账）
 * - max_tokens 缺省补 32768（官方主对话实测值）
 * - 思考族（reasoning_effort / thinking / enable_thinking）一个都没给时，补
 *   reasoning_effort=high + enable_thinking=true（官方默认最优档）
 */
export function officialBodyDefaults(body = {}, { maxTokens = TOKEN_BUDGET.main } = {}) {
  const out = { ...body, stream: true };
  if (out.stream_options === undefined) out.stream_options = { include_usage: true };
  if (out.max_tokens === undefined && out.max_completion_tokens === undefined) out.max_tokens = maxTokens;
  const hasThinkingControl =
    out.reasoning_effort !== undefined || out.thinking !== undefined || out.enable_thinking !== undefined;
  if (!hasThinkingControl) {
    out.reasoning_effort = 'high';
    out.enable_thinking = true;
  }
  return out;
}

/**
 * 压缩请求模板（官方「压缩」链路）：messages 只有 1 条、tools 为空、max_tokens=26214。
 * 目前控制台还没有会话压缩功能，先按文档实现并导出，接入时直接复用。
 */
export function buildCompactBody({ model, conversation = '', systemPrompt = '<系统提示词>' } = {}) {
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `<conversation>\n${conversation}\n</conversation>\n\n${systemPrompt}` },
        ],
      },
    ],
    stream: true,
    tools: [],
    max_tokens: TOKEN_BUDGET.compact,
  };
}

/* ------------------------------------------------------------------ *
 * 四、用户消息包装
 * ------------------------------------------------------------------ */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * 官方 <current_time> 的格式（实测）：
 *   Thursday, December 3, 2026 at 02:17:10 GMT+8
 * 用本机时区偏移，不做时区换算（官方客户端也是直接报系统时间）。
 */
export function formatOfficialTime(date = new Date()) {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const tz = `GMT${sign}${Math.floor(abs / 60)}${abs % 60 ? `:${pad2(abs % 60)}` : ''}`;
  return (
    `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}` +
    ` at ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} ${tz}`
  );
}

/** 已经带官方包装痕迹的文本不再重复包（避免 <user_query> 套娃） */
const ALREADY_WRAPPED_RE = /^\s*<(user_query|system-reminder|system_reminder)\b/i;

/** 单条用户文本 → 官方包装（无换行版 <user_query>，与客户端 wrapUserQueryXml 一致） */
export function wrapUserContent(text, at = new Date()) {
  return (
    `<system-reminder data-role="additional-data">\n` +
    `<current_time>\n${formatOfficialTime(at)}\n</current_time>\n` +
    `</system-reminder>\n` +
    `<user_query>${text}</user_query>`
  );
}

/**
 * 就地包装 messages 里的用户消息（返回同一数组，便于适配器出口统一调用）。
 *
 * 只动 `role === 'user'` 的**纯字符串** content：
 * - 数组 content（图片 / 多模态块）原样保留，避免破坏块结构；
 * - tool / assistant / system 一律不动（tool_call_id 配对、系统净化各自有专门处理）；
 * - 已有 <user_query> / <system-reminder> 的文本跳过（Claude Code 等客户端自己会注入）。
 */
export function wrapOfficialUserMessages(messages, at = new Date()) {
  if (!Array.isArray(messages)) return messages;
  for (const m of messages) {
    if (!m || m.role !== 'user') continue;
    if (typeof m.content !== 'string' || !m.content.trim()) continue;
    if (ALREADY_WRAPPED_RE.test(m.content)) continue;
    m.content = wrapUserContent(m.content, at);
  }
  return messages;
}

/* ------------------------------------------------------------------ *
 * 五、system 模板骨架与诊断
 * ------------------------------------------------------------------ */

/**
 * 按官方段落顺序拼装 system 文本（给「将来拿到正文」或测试用）。
 * 只输出提供了正文的段落——不生成占位内容，避免把假段落喂给模型。
 */
export function buildOfficialSystemText({ model, sections = {} } = {}) {
  const lines = [`This conversation is powered by ${model || '{{ modelName }}'}`, ''];
  for (const tag of SYSTEM_SECTIONS) {
    const body = typeof sections[tag] === 'string' ? sections[tag].trim() : '';
    if (!body) continue;
    lines.push(`<${tag}>`, body, `</${tag}>`, '');
  }
  return lines.join('\n').trimEnd();
}

/**
 * 对照官方骨架做体检：当前 system 文本命中了哪些段落、总长度与首行是否合规。
 * 仅用于排障展示（不参与请求改造）。
 */
export function auditSystemText(text) {
  const s = String(text || '');
  const found = [];
  const missing = [];
  let firstLine = '';
  for (const line of s.split('\n')) {
    if (line.trim()) {
      firstLine = line.trim();
      break;
    }
  }
  for (const tag of SYSTEM_SECTIONS) {
    if (new RegExp(`<${tag}(\\s|>)`).test(s)) found.push(tag);
    else missing.push(tag);
  }
  return {
    chars: s.length,
    officialChars: SYSTEM_PROMPT_CHARS,
    firstLine,
    firstLineOk: /^This conversation is powered by\s+\S/i.test(firstLine),
    sectionsFound: found.length,
    sectionsTotal: SYSTEM_SECTIONS.length,
    found,
    missing,
  };
}

/* ------------------------------------------------------------------ *
 * 六、运行期开关
 * ------------------------------------------------------------------ */

/**
 * 解析生效的模板开关（容错：旧配置没有 official 字段、或用户手改了非法值）。
 * 传入 proxy 配置对象可避免重复读盘；不传则读当前配置。
 */
export function resolveOfficialOptions(proxyCfg) {
  const src = proxyCfg || loadConfig().proxy || {};
  const o = { ...DEFAULT_OFFICIAL, ...(src.official && typeof src.official === 'object' ? src.official : {}) };
  if (!['merge', 'strict', 'off'].includes(o.headers)) o.headers = DEFAULT_OFFICIAL.headers;
  o.body = o.body !== false;
  o.userTemplate = o.userTemplate !== false;
  return o;
}
