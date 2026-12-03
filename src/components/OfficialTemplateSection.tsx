/**
 * 「官方客户端请求模板」通用展示区块。
 *
 * 三个反代（WorkBuddy / ZCode / Loomy）各有自己的上游与官方客户端，模板内容完全不同，
 * 但结构一样：头清单 + 请求体骨架 + 附加校验信息 + 说明。server 端各自导出
 * OfficialTemplateDescriptor，这里只负责统一排版；页面上传 `controls` 放自己的开关。
 *
 * 不在这里做任何配置读写：WorkBuddy 的三个开关、Loomy 的总开关都由页面持有，
 * 这样"模板描述"始终是服务端的只读事实，不会被前端状态篡改。
 */
import type { ReactNode } from 'react';
import { Badge, Card, Hint, IconShield, PageSection } from './ui';
import type { OfficialTemplateDescriptor } from '../lib/types';

export function OfficialTemplateSection({
  template,
  desc,
  actions,
  controls,
  fallback,
}: {
  template: OfficialTemplateDescriptor | null;
  desc?: string;
  /** 右上角操作（如「复制模板 JSON」） */
  actions?: ReactNode;
  /** 页面上方的开关卡片（WorkBuddy 三档 / Loomy 总开关） */
  controls?: ReactNode;
  /** 还没读到模板时的占位文案 */
  fallback?: string;
}) {
  return (
    <PageSection
      icon={<IconShield />}
      title="官方客户端请求模板"
      count={template ? `v${template.clientVersion}` : undefined}
      desc={desc || '出站请求形状向官方客户端对齐；模板是服务端的只读事实'}
      actions={actions}
    >
      {!template ? (
        <Card className="p-4 text-sm text-zinc-400">{fallback || '正在读取模板…'}</Card>
      ) : (
        <div className="space-y-4">
          {controls}

          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge color="gray">{template.label}</Badge>
              <Badge color="gray">v{template.clientVersion}</Badge>
              <span className="text-[11px] text-zinc-400">头清单 {template.headers.length} 项</span>
            </div>
            <p className="text-xs leading-5 text-zinc-500">{template.summary}</p>
            {template.headerNote && <Hint>{template.headerNote}</Hint>}

            <details>
              <summary className="cursor-pointer select-none text-xs font-semibold text-zinc-800">
                请求头清单
                <span className="ml-1 font-normal text-zinc-400">
                  （{template.headers.length} 项
                  {template.headers.some((h) => h.transport)
                    ? ` · 含 ${template.headers.filter((h) => h.transport).length} 项传输层自动补`
                    : ''}
                  ）
                </span>
              </summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-zinc-100 text-left text-[11px] text-zinc-400">
                      <th className="px-2 py-1.5 font-medium">Header</th>
                      <th className="px-2 py-1.5 font-medium">值</th>
                      <th className="px-2 py-1.5 font-medium">说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {template.headers.map((h) => (
                      <tr key={h.name} className="border-b border-zinc-50">
                        <td className="whitespace-nowrap px-2 py-1.5 font-mono text-[11px] text-zinc-700">{h.name}</td>
                        <td className="px-2 py-1.5 font-mono text-[11px] text-indigo-600">{h.value}</td>
                        <td className="px-2 py-1.5 text-[11px] text-zinc-400">
                          {h.note}
                          {h.transport && <span className="ml-1 text-zinc-300">· HTTP 栈自动补</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </Card>

          <div className={`grid gap-4 ${template.extra ? 'lg:grid-cols-2' : ''}`}>
            <Card className="p-4">
              <div className="text-xs font-semibold text-zinc-800">{template.body.title || '请求体骨架'}</div>
              <div className="mt-2 space-y-1">
                {template.body.defaults.map((d) => (
                  <div key={d.key} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-zinc-50 py-1">
                    <code className="font-mono text-[11px] text-zinc-600">{d.key}</code>
                    <code className="max-w-full break-all text-right font-mono text-[11px] text-indigo-600">{d.value}</code>
                  </div>
                ))}
              </div>
              {template.body.tags?.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {template.body.tags.map((t) => (
                    <Badge key={t} color="gray">
                      {t}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {template.body.rules?.length ? (
                <ul className="mt-3 space-y-1 text-[11px] leading-4 text-zinc-400">
                  {template.body.rules.map((r) => (
                    <li key={r}>· {r}</li>
                  ))}
                </ul>
              ) : null}
              {template.body.note && <Hint className="mt-3">{template.body.note}</Hint>}
            </Card>

            {template.extra && (
              <Card className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-zinc-800">{template.extra.title}</span>
                  {template.extra.badges?.map((b) => (
                    <Badge key={b} color="gray">
                      {b}
                    </Badge>
                  ))}
                </div>
                {template.extra.rows?.length ? (
                  <div className="mt-2 space-y-1">
                    {template.extra.rows.map((r) => (
                      <div key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-zinc-50 py-1">
                        <code className="font-mono text-[11px] text-zinc-600">{r.key}</code>
                        <code className="max-w-full break-all text-right font-mono text-[11px] text-zinc-500">{r.value}</code>
                      </div>
                    ))}
                  </div>
                ) : null}
                {template.extra.chips?.length ? (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {template.extra.chips.map((c) => (
                      <span
                        key={c.label}
                        className="rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500"
                        title={c.detail}
                      >
                        {c.label}
                      </span>
                    ))}
                  </div>
                ) : null}
                {template.extra.note && <Hint className="mt-3">{template.extra.note}</Hint>}
              </Card>
            )}
          </div>

          {template.body.sample && (
            <Card className="p-4">
              <div className="text-xs font-semibold text-zinc-800">{template.body.sample.title}</div>
              <pre className="mt-2 overflow-x-auto rounded-xl bg-zinc-900 px-3.5 py-3 font-mono text-[11px] leading-relaxed text-zinc-100">
                {template.body.sample.text.replace(/\\n/g, '\n')}
              </pre>
            </Card>
          )}

          {template.notes?.length ? (
            <Card className="space-y-1.5 p-4">
              {template.notes.map((n) => (
                <p key={n} className="text-[11px] leading-5 text-zinc-500">
                  · {n}
                </p>
              ))}
            </Card>
          ) : null}
        </div>
      )}
    </PageSection>
  );
}
