import { CONTRIBUTORS } from '../lib/contributors';

/**
 * 侧栏常驻的「开发者感谢」小块。
 *
 * 按界面截图标注放在左侧栏下方空白、紧挨状态信息上方（不是右下角悬浮）。
 * 侧栏本身是白底，因此这里不再套悬浮卡片／阴影／描边，只是两行紧凑列表，
 * 融进侧栏；所有页面常驻可见。按界面要求只保留「小头像（无头像用首字母）+ 名称」，
 * 去掉大卡片、域名与说明文字；区块名称仍叫「开发者感谢」，通过 aria-label / title
 * 提供，不额外占用视觉空间。名单加人只改 src/lib/contributors.ts。
 */
export default function ThanksDock() {
  return (
    <div
      role="group"
      aria-label="开发者感谢"
      title="开发者感谢 · 点击头像或姓名访问主页"
      className="flex flex-col gap-0.5"
    >
      <div className="px-1.5 pb-0.5 text-[11px] font-medium tracking-wide text-zinc-400">
        特别特别感谢
      </div>
      {CONTRIBUTORS.map((c) => (
        <a
          key={c.name}
          href={c.homepage}
          target="_blank"
          rel="noreferrer noopener"
          title={`访问 ${c.name} 的主页：${c.homepage}`}
          className="group flex items-center gap-1.5 rounded-xl px-1.5 py-1 transition-colors hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          {c.avatar ? (
            <img
              src={c.avatar}
              alt=""
              width={24}
              height={24}
              loading="lazy"
              decoding="async"
              className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-zinc-200"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-semibold text-indigo-600 ring-1 ring-indigo-200"
            >
              {c.initial}
            </span>
          )}
          <span className="whitespace-nowrap text-[11px] leading-none text-zinc-600 transition-colors group-hover:text-indigo-700">
            {c.name}
          </span>
        </a>
      ))}
    </div>
  );
}
