import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  IconClock,
  IconExternalLink,
  IconRefresh,
  IconTrendUp,
  IconWarning,
  PageSection,
  Switch,
  useToast,
} from '../components/ui';
import { get, post, put, TIMEOUT } from '../lib/api';
import { fmtDateTime, fmtRelative } from '../lib/format';
import type { DouyinHotConfig, DouyinHotState } from '../lib/types';

/** 中文习惯的 compact 数字：1.2万 / 3.4亿 */
function compact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
  return String(Math.round(n));
}

function videoDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.round(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function DouyinHotPage() {
  const toast = useToast();
  const [state, setState] = useState<DouyinHotState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    get<DouyinHotState>('/api/douyin-hot/state', { timeoutMs: TIMEOUT.hot })
      .then(setState)
      .catch((e) => toast('err', e.message || '读取热点状态失败'));
  }, [toast]);

  useEffect(() => {
    load();
    // 定时任务在服务端跑；页面定时重取，打开着也能看到新一轮结果
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await post<{ ok: boolean; latest: DouyinHotState['latest'] }>(
        '/api/douyin-hot/refresh',
        {},
        { timeoutMs: TIMEOUT.hot }
      );
      setState((p) => (p ? { ...p, latest: r.latest } : p));
      toast('ok', `抓取完成：${r.latest?.topics.length ?? 0} 个话题、${r.latest?.videos.length ?? 0} 条视频`);
    } catch (e: any) {
      toast('err', e?.message || '抓取失败');
    } finally {
      setRefreshing(false);
    }
  };

  const saveConfig = async (patch: Partial<DouyinHotConfig>) => {
    if (!state) return;
    const prev = state.config;
    const next = { ...prev, ...patch };
    setState({ ...state, config: next });
    setSaving(true);
    try {
      const r = await put<{ ok: boolean; config: DouyinHotConfig }>('/api/douyin-hot/config', patch, {
        timeoutMs: TIMEOUT.write,
      });
      setState((p) => (p ? { ...p, config: r.config } : p));
      toast('ok', '采集设置已保存');
    } catch (e: any) {
      setState({ ...state, config: prev });
      toast('err', e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const latest = state?.latest;
  const cli = state?.cli;
  const busy = refreshing || !!state?.busy;

  return (
    <div className="space-y-6 max-w-6xl">
      <PageSection
        icon={<IconTrendUp />}
        title="抖音热点追踪"
        desc="定时把热点话题与近三天的高热度视频拉到本机，可随时点开查看"
      >
        <Card className="p-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge color={latest ? 'green' : 'gray'}>
              {latest ? `最近更新 ${fmtRelative(latest.fetchedAt)}` : '还没有抓取记录'}
            </Badge>
            {latest && (
              <>
                <Badge color="gray">{latest.topics.length} 个话题</Badge>
                <Badge color="gray">{latest.videos.length} 条视频</Badge>
                <span className="text-xs text-zinc-400">抓取于 {fmtDateTime(latest.fetchedAt)}</span>
              </>
            )}
            <div className="ml-auto">
              <Button variant="primary" loading={busy} onClick={() => void refresh()}>
                {!busy && <IconRefresh className="w-3.5 h-3.5" />}
                {busy ? '抓取中…' : '立即抓取'}
              </Button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-zinc-100 pt-4">
            <div className="flex items-center gap-2">
              <Switch
                checked={!!state?.config.enabled}
                onChange={(v) => void saveConfig({ enabled: v })}
                onText="定时开启"
                offText="定时关闭"
                title="关闭后不再自动抓取，仍可手动抓取"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-500">
              采集周期
              <select
                value={state?.config.intervalHours ?? 2}
                disabled={saving}
                onChange={(e) => void saveConfig({ intervalHours: Number(e.target.value) })}
                className="h-8 rounded-xl border border-zinc-200 bg-white px-2 text-xs text-zinc-700 outline-none focus:border-indigo-400"
              >
                {[1, 2, 4, 6, 12, 24].map((h) => (
                  <option key={h} value={h}>{h} 小时</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-500">
              视频回看
              <select
                value={state?.config.lookbackHours ?? 48}
                disabled={saving}
                onChange={(e) => void saveConfig({ lookbackHours: Number(e.target.value) })}
                className="h-8 rounded-xl border border-zinc-200 bg-white px-2 text-xs text-zinc-700 outline-none focus:border-indigo-400"
              >
                {[6, 12, 24, 48, 72, 168].map((h) => (
                  <option key={h} value={h}>近 {h >= 24 ? `${h / 24} 天` : `${h} 小时`}</option>
                ))}
              </select>
            </label>
            {latest && (
              <span className="text-xs text-zinc-400">
                本轮视频池 {latest.rawVideoCount} 条，按回看窗口筛出 {latest.videos.length} 条
              </span>
            )}
          </div>

          {cli && (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2.5 text-xs text-zinc-500">
              <Badge color={cli.loggedIn ? 'green' : cli.credentialStatus === 'expired' ? 'amber' : 'gray'}>
                抖音 CLI {cli.loggedIn ? '已连接' : '未连接'}
              </Badge>
              <span>{cli.message}</span>
              <span className="text-zinc-400">{cli.note}</span>
            </div>
          )}

          {latest?.error && (
            <div className="mt-3 flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              <IconWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>本轮部分接口异常：{latest.error}</span>
            </div>
          )}
        </Card>
      </PageSection>

      <PageSection
        icon={<IconTrendUp />}
        title="热点话题"
        desc={latest ? `按热度值排序，共 ${latest.topics.length} 个 · 点击去抖音搜索` : '等待首次抓取'}
      >
        {latest?.topics.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {latest.topics.map((t) => (
              <a
                key={t.id || t.title}
                href={t.url}
                target="_blank"
                rel="noreferrer noopener"
                title={`在抖音搜索：${t.title}`}
                className="group flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white px-4 py-3 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                    t.rank <= 3 ? 'bg-indigo-600 text-white' : 'bg-zinc-100 text-zinc-500'
                  }`}
                >
                  {t.rank}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-800 group-hover:text-indigo-700">{t.title}</span>
                  <span className="mt-0.5 block text-[11px] text-zinc-400">
                    热度 {compact(t.hotValue)} · 播放 {compact(t.viewCount)} · 讨论 {compact(t.discussCount)}
                  </span>
                </span>
                <IconExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-300 group-hover:text-indigo-500" />
              </a>
            ))}
          </div>
        ) : (
          <Card className="p-6 text-sm text-zinc-400">还没有话题数据，点上方「立即抓取」开始。</Card>
        )}
      </PageSection>

      <PageSection
        icon={<IconClock />}
        title="高热度视频"
        desc={
          latest
            ? `近 ${latest.lookbackHours >= 24 ? `${latest.lookbackHours / 24} 天` : `${latest.lookbackHours} 小时`}发布，按点赞数排序`
            : '等待首次抓取'
        }
      >
        {latest?.videos.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {latest.videos.map((v) => (
              <a
                key={v.id}
                href={v.url}
                target="_blank"
                rel="noreferrer noopener"
                title={v.title}
                className="group overflow-hidden rounded-2xl border border-zinc-200/80 bg-white transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
              >
                <div className="relative aspect-video overflow-hidden bg-zinc-100">
                  {v.cover ? (
                    <img
                      src={v.cover}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-400">暂无封面</div>
                  )}
                  {videoDuration(v.duration) && (
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                      {videoDuration(v.duration)}
                    </span>
                  )}
                </div>
                <div className="p-3">
                  <div className="line-clamp-2 min-h-[2.5rem] text-xs leading-5 text-zinc-800 group-hover:text-indigo-700">
                    {v.title || '（无标题）'}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                    {v.avatar ? (
                      <img src={v.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-4 w-4 rounded-full object-cover" />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">@{v.author || '未知'}</span>
                    <span>{fmtRelative(v.createTime)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-zinc-500">
                    <span>赞 {compact(v.diggCount)}</span>
                    <span>评 {compact(v.commentCount)}</span>
                    <span>藏 {compact(v.collectCount)}</span>
                    <span>转 {compact(v.shareCount)}</span>
                  </div>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <Card className="p-6 text-sm text-zinc-400">还没有视频数据，点上方「立即抓取」开始。</Card>
        )}
      </PageSection>

      {!!state?.history.length && (
        <PageSection icon={<IconClock />} title="往期抓取" desc="最近 20 轮记录，仅保留统计，完整快照在本机目录">
          <Card className="p-5">
            <ul className="divide-y divide-zinc-100">
              {state.history.map((h, i) => (
                <li key={`${h.fetchedAt}-${i}`} className="flex flex-wrap items-center gap-2 py-2 text-xs text-zinc-500">
                  <span className="tabular-nums text-zinc-700">{fmtDateTime(h.fetchedAt)}</span>
                  <Badge color="gray">{h.topicCount} 话题</Badge>
                  <Badge color="gray">{h.videoCount} 视频</Badge>
                  <span className="text-zinc-400">{h.source}</span>
                  {h.error && <span className="text-amber-600">{h.error}</span>}
                </li>
              ))}
            </ul>
          </Card>
        </PageSection>
      )}
    </div>
  );
}
