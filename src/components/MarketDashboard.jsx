import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Award,
  BarChart3,
  Building2,
  Calendar,
  ExternalLink,
  Layers,
  Percent,
  PieChart,
  Scale,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { fetchMarketDashboard, formatCompactMoney, formatDate, formatMoney } from "../lib/pccData.js";
import {
  CATEGORY_META,
  aggregateBuckets,
  buildMarketInsights,
  computeMonthlySeasonality,
  computeWeekdayStats,
  computeWindowSummary,
  enrichChartSeries,
  sliceDailyByWindow,
} from "../lib/dashboardStats.js";

const YEAR_COLORS = {
  2024: "#94A3B8",
  2025: "#D97706",
  2026: "#2B251A",
  2027: "#059669",
};

const NOTICE_META = [
  { key: "aw", label: "決標公告", color: "#059669" },
  { key: "sol", label: "招標公告", color: "#FFB010" },
  { key: "fail", label: "無法決標", color: "#E11D48" },
  { key: "other", label: "其他公告", color: "#D6D3D1" },
];

function formatAxisMoney(val) {
  if (!Number.isFinite(val) || val <= 0) return "0";
  if (val >= 100_000_000) {
    const yi = val / 100_000_000;
    return yi >= 100 ? `${Math.round(yi)}億` : `${yi.toFixed(yi >= 10 ? 0 : 1)}億`;
  }
  if (val >= 10_000) return `${Math.round(val / 10_000)}萬`;
  return String(Math.round(val));
}

function defaultGranularityForWindow(winKey) {
  if (winKey === "30d" || winKey === "90d") return "day";
  if (/^\d{4}$/.test(winKey)) return "week";
  return "month";
}

function StackedTrendChart({
  series,
  mode, // "amt" | "cnt" | "amt_pct" | "cnt_pct"
  granularity,
  onSelectDate,
}) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const width = 920;
  const height = 290;
  const pad = { top: 20, right: 16, bottom: 34, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const isPct = mode === "amt_pct" || mode === "cnt_pct";
  const isCnt = mode === "cnt" || mode === "cnt_pct";

  const maxVal = useMemo(() => {
    if (isPct) return 100;
    let max = 0;
    for (const s of series) {
      const v = isCnt ? s.aw : s.amt;
      const ma = isCnt ? s.maAw : s.maAmt;
      if (v > max) max = v;
      if (ma > max) max = ma;
    }
    return max > 0 ? max * 1.08 : 1;
  }, [series, isPct, isCnt]);

  if (!series.length) {
    return (
      <div className="rounded-xl bg-[#FFF9E8] p-10 text-center text-xs text-[#6B5B38]">
        此期間尚無可繪製資料
      </div>
    );
  }

  const slotW = plotW / series.length;
  const barW = Math.max(2, Math.min(28, slotW * 0.72));
  const yScale = (v) => pad.top + plotH - (Math.min(v, maxVal) / maxVal) * plotH;
  const yTicks = isPct ? [0, 25, 50, 75, 100] : [0, 0.25, 0.5, 0.75, 1].map((t) => maxVal * t);

  const labelStep = Math.max(1, Math.ceil(series.length / 10));
  const maPath = !isPct
    ? series
        .map((s, i) => {
          const x = pad.left + i * slotW + slotW / 2;
          const y = yScale(isCnt ? s.maAw : s.maAmt);
          return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ")
    : "";

  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return (
    <div className="relative">
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[270px] w-full min-w-[600px] select-none sm:h-[290px]"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tv, idx) => {
            const y = yScale(tv);
            return (
              <g key={idx}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#EFE1B8"
                  strokeDasharray={idx === 0 ? undefined : "3 3"}
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-[#6B5B38] font-mono text-[10px]"
                >
                  {isPct
                    ? `${tv}%`
                    : isCnt
                      ? Math.round(tv).toLocaleString("zh-TW")
                      : formatAxisMoney(tv)}
                </text>
              </g>
            );
          })}

          {/* Stacked bars */}
          {series.map((s, i) => {
            const cx = pad.left + i * slotW + slotW / 2;
            const x = cx - barW / 2;
            const isHovered = hoverIdx === i;
            let acc = 0;

            const parts = CATEGORY_META.map((cat) => {
              const rawVal = isPct
                ? isCnt
                  ? s.catCntPct[cat.key]
                  : s.catAmtPct[cat.key]
                : isCnt
                  ? s[cat.key][0]
                  : s[cat.key][1];
              const yBottom = yScale(acc);
              acc += rawVal;
              const yTop = yScale(acc);
              return {
                key: cat.key,
                color: cat.color,
                y: yTop,
                h: Math.max(0, yBottom - yTop),
              };
            });

            return (
              <g
                key={s.key}
                className={granularity === "day" && onSelectDate ? "cursor-pointer" : "cursor-crosshair"}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => {
                  if (granularity === "day" && onSelectDate && s.dateForJump) {
                    onSelectDate(s.dateForJump);
                  }
                }}
              >
                {isHovered && (
                  <rect
                    x={pad.left + i * slotW}
                    y={pad.top}
                    width={slotW}
                    height={plotH}
                    fill="#FFB010"
                    fillOpacity="0.14"
                  />
                )}
                {/* Invisible hit target */}
                <rect
                  x={pad.left + i * slotW}
                  y={pad.top}
                  width={slotW}
                  height={plotH}
                  fill="transparent"
                />
                {parts.map(
                  (p) =>
                    p.h > 0 && (
                      <rect
                        key={p.key}
                        x={x}
                        y={p.y}
                        width={barW}
                        height={p.h}
                        fill={p.color}
                        fillOpacity={isHovered ? 1 : 0.88}
                      />
                    ),
                )}
                {/* Spike marker for days >= 2x median */}
                {!isPct && !isCnt && s.isSpike && (
                  <circle cx={cx} cy={Math.max(pad.top + 4, yScale(s.amt) - 6)} r={3} fill="#DC2626" />
                )}
                {/* X axis labels */}
                {(i % labelStep === 0 || i === series.length - 1) && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    className="fill-[#6B5B38] font-mono text-[10px]"
                  >
                    {s.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Moving average line */}
          {!isPct && maPath && (
            <path
              d={maPath}
              fill="none"
              stroke="#2B251A"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              pointerEvents="none"
            />
          )}
        </svg>
      </div>

      {/* Live readout bar */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-2 text-xs">
        {hovered ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-[#2B251A]">{hovered.fullLabel}</span>
              <span className="rounded bg-[#2B251A] px-2 py-0.5 font-mono font-bold text-[#FFB010]">
                {formatCompactMoney(hovered.amt)}
              </span>
              <span className="font-mono text-[#5C5038]">
                決標 {hovered.aw.toLocaleString("zh-TW")} 件 · 無法決標 {hovered.fail.toLocaleString("zh-TW")} 件
              </span>
              {hovered.max_a > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#9A3412]">
                  最大單案 {formatCompactMoney(hovered.max_a)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              {CATEGORY_META.filter((c) => c.key !== "other" || hovered.other[0] > 0).map((cat) => (
                <span key={cat.key} className="inline-flex items-center gap-1 text-[#4A3F2B]">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: cat.color }} />
                  {cat.shortLabel} {hovered.catAmtPct[cat.key].toFixed(1)}% ({hovered[cat.key][0]}件)
                </span>
              ))}
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full text-[#6B5B38]">
            <span>
              滑鼠移至長條查看單期明細（含工程／財物／勞務金額與最大單案）；紅點標示 ≥ 2 倍中位數之異常尖峰。
            </span>
            {granularity === "day" && onSelectDate && (
              <span className="font-semibold text-[#9A3412]">點擊單日長條可直跳該日標案清單 →</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NoticeRatioChart({ series }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const width = 920;
  const height = 220;
  const pad = { top: 18, right: 44, bottom: 32, left: 46 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (!series.length) return null;

  const slotW = plotW / series.length;
  const barW = Math.max(2, Math.min(26, slotW * 0.72));
  const yScale = (pct) => pad.top + plotH - (Math.min(100, Math.max(0, pct)) / 100) * plotH;
  const labelStep = Math.max(1, Math.ceil(series.length / 10));

  const successPath = series
    .map((s, i) => {
      if (s.successRate == null) return "";
      const x = pad.left + i * slotW + slotW / 2;
      const y = yScale(s.successRate);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter(Boolean)
    .join(" ");

  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return (
    <div>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[210px] w-full min-w-[600px] select-none sm:h-[220px]"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {[0, 25, 50, 75, 100].map((tv) => {
            const y = yScale(tv);
            return (
              <g key={tv}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#EFE1B8"
                  strokeDasharray={tv === 0 ? undefined : "3 3"}
                />
                <text x={pad.left - 8} y={y + 4} textAnchor="end" className="fill-[#6B5B38] font-mono text-[10px]">
                  {tv}%
                </text>
              </g>
            );
          })}

          {series.map((s, i) => {
            const cx = pad.left + i * slotW + slotW / 2;
            const x = cx - barW / 2;
            const isHovered = hoverIdx === i;
            let acc = 0;

            return (
              <g key={s.key} className="cursor-crosshair" onMouseEnter={() => setHoverIdx(i)}>
                <rect x={pad.left + i * slotW} y={pad.top} width={slotW} height={plotH} fill="transparent" />
                {NOTICE_META.map((nm) => {
                  const pct = s.noticePct[nm.key] || 0;
                  const yBottom = yScale(acc);
                  acc += pct;
                  const yTop = yScale(acc);
                  const h = Math.max(0, yBottom - yTop);
                  return (
                    h > 0 && (
                      <rect
                        key={nm.key}
                        x={x}
                        y={yTop}
                        width={barW}
                        height={h}
                        fill={nm.color}
                        fillOpacity={isHovered ? 1 : 0.85}
                      />
                    )
                  );
                })}
                {(i % labelStep === 0 || i === series.length - 1) && (
                  <text x={cx} y={height - 10} textAnchor="middle" className="fill-[#6B5B38] font-mono text-[10px]">
                    {s.label}
                  </text>
                )}
              </g>
            );
          })}

          {successPath && (
            <path
              d={successPath}
              fill="none"
              stroke="#2B251A"
              strokeWidth="2"
              strokeDasharray="4 2"
              pointerEvents="none"
            />
          )}
        </svg>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-2 text-xs">
        {hovered ? (
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <strong className="text-[#2B251A]">{hovered.fullLabel}</strong>
            <span className="text-emerald-700">
              決標 {hovered.aw.toLocaleString("zh-TW")} ({hovered.noticePct.aw.toFixed(1)}%)
            </span>
            <span className="text-amber-700">
              招標 {hovered.sol.toLocaleString("zh-TW")} ({hovered.noticePct.sol.toFixed(1)}%)
            </span>
            <span className="text-rose-700">
              無法決標 {hovered.fail.toLocaleString("zh-TW")} ({hovered.noticePct.fail.toFixed(1)}%)
            </span>
            <span className="rounded bg-[#2B251A] px-2 py-0.5 font-bold text-[#FFB010]">
              決標成功率 {hovered.successRate != null ? `${hovered.successRate.toFixed(1)}%` : "-"}
            </span>
          </div>
        ) : (
          <span className="text-[#6B5B38]">
            深色虛線為「決標成功率 = 決標 ÷ (決標 + 無法決標)」，柱狀顯示每日各類政府採購公告比例。
          </span>
        )}
      </div>
    </div>
  );
}

function MonthlySeasonalityChart({ seasonality, metric }) {
  const [hoverMonth, setHoverMonth] = useState(null);
  const { years, months, byYearMonth } = seasonality;
  const width = 920;
  const height = 240;
  const pad = { top: 20, right: 16, bottom: 32, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVal = useMemo(() => {
    let max = 0;
    for (const y of years) {
      for (const m of months) {
        const cell = byYearMonth[`${y}-${m}`];
        const v = cell ? (metric === "cnt" ? cell.aw : cell.amt) : 0;
        if (v > max) max = v;
      }
    }
    return max > 0 ? max * 1.1 : 1;
  }, [years, months, byYearMonth, metric]);

  if (!years.length) return null;

  const groupW = plotW / 12;
  const barGap = 3;
  const innerW = Math.min(groupW * 0.78, years.length * 22);
  const singleBarW = Math.max(6, (innerW - barGap * (years.length - 1)) / years.length);
  const yScale = (v) => pad.top + plotH - (v / maxVal) * plotH;

  return (
    <div>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[225px] w-full min-w-[580px] select-none"
          onMouseLeave={() => setHoverMonth(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
            const val = maxVal * t;
            const y = yScale(val);
            return (
              <g key={idx}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#EFE1B8"
                  strokeDasharray={idx === 0 ? undefined : "3 3"}
                />
                <text x={pad.left - 8} y={y + 4} textAnchor="end" className="fill-[#6B5B38] font-mono text-[10px]">
                  {metric === "cnt" ? Math.round(val).toLocaleString("zh-TW") : formatAxisMoney(val)}
                </text>
              </g>
            );
          })}

          {months.map((m, mi) => {
            const gx = pad.left + mi * groupW;
            const startX = gx + (groupW - innerW) / 2;
            const isHovered = hoverMonth === m;

            return (
              <g key={m} className="cursor-crosshair" onMouseEnter={() => setHoverMonth(m)}>
                <rect
                  x={gx}
                  y={pad.top}
                  width={groupW}
                  height={plotH}
                  fill={isHovered ? "#FFB010" : "transparent"}
                  fillOpacity={isHovered ? 0.12 : 0}
                />
                {years.map((y, yi) => {
                  const cell = byYearMonth[`${y}-${m}`];
                  const val = cell ? (metric === "cnt" ? cell.aw : cell.amt) : 0;
                  const bx = startX + yi * (singleBarW + barGap);
                  const by = yScale(val);
                  const bh = Math.max(0, pad.top + plotH - by);
                  return (
                    <rect
                      key={y}
                      x={bx}
                      y={by}
                      width={singleBarW}
                      height={bh}
                      rx={2}
                      fill={YEAR_COLORS[y] || "#B45309"}
                      fillOpacity={isHovered ? 1 : 0.88}
                    />
                  );
                })}
                <text
                  x={gx + groupW / 2}
                  y={height - 10}
                  textAnchor="middle"
                  className="fill-[#4A3F2B] font-mono text-[11px] font-semibold"
                >
                  {m}月
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-2 text-xs">
        {hoverMonth ? (
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <strong className="text-[#2B251A]">{hoverMonth} 月各年度比較：</strong>
            {years.map((y) => {
              const cell = byYearMonth[`${y}-${hoverMonth}`];
              return (
                <span key={y} className="inline-flex items-center gap-1.5 text-[#4A3F2B]">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: YEAR_COLORS[y] || "#B45309" }}
                  />
                  {y} 年：
                  <strong className="text-[#2B251A]">
                    {cell
                      ? metric === "cnt"
                        ? `${cell.aw.toLocaleString("zh-TW")} 件`
                        : formatCompactMoney(cell.amt)
                      : "-"}
                  </strong>
                  {cell && (
                    <span className="text-[#6B5B38]">
                      ({metric === "cnt" ? formatCompactMoney(cell.amt) : `${cell.aw.toLocaleString("zh-TW")}件`})
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        ) : (
          <span className="text-[#6B5B38]">
            清楚呈現台灣政府標案季節性：農曆年前後（1–2 月）相對低谷、年底預算消化期（11–12 月）明顯放量。
          </span>
        )}
      </div>
    </div>
  );
}

export default function MarketDashboard({ onOpenDateTenders }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [windowKey, setWindowKey] = useState("30d");
  const [granularity, setGranularity] = useState("day");
  const [trendMode, setTrendMode] = useState("amt"); // amt | cnt | amt_pct | cnt_pct
  const [seasonMetric, setSeasonMetric] = useState("amt"); // amt | cnt

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchMarketDashboard()
      .then((payload) => {
        if (!cancelled) setData(payload || null);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "無法載入市場統計儀表板資料");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleWindowChange = (nextWin) => {
    setWindowKey(nextWin);
    setGranularity(defaultGranularityForWindow(nextWin));
  };

  const windowOptions = useMemo(() => {
    const years = Array.isArray(data?.years) ? data.years : [];
    return [
      { id: "30d", label: "近 30 日" },
      { id: "90d", label: "近 90 日" },
      ...years.map((y) => ({ id: String(y), label: `${y} 全年` })),
      { id: "all", label: "全部累積" },
    ];
  }, [data]);

  const dailySlice = useMemo(() => sliceDailyByWindow(data?.daily || [], windowKey), [data, windowKey]);
  const summary = useMemo(() => computeWindowSummary(dailySlice), [dailySlice]);
  const chartSeries = useMemo(() => {
    const buckets = aggregateBuckets(dailySlice, granularity);
    const maPeriod = granularity === "day" ? 7 : granularity === "week" ? 4 : 3;
    return enrichChartSeries(buckets, maPeriod);
  }, [dailySlice, granularity]);

  const weekdayStats = useMemo(() => computeWeekdayStats(dailySlice), [dailySlice]);
  const seasonality = useMemo(() => computeMonthlySeasonality(data?.daily || []), [data]);
  const activeBreakdown = data?.breakdowns?.[windowKey] || data?.breakdowns?.all || null;
  const insights = useMemo(
    () => buildMarketInsights(summary, weekdayStats, activeBreakdown),
    [summary, weekdayStats, activeBreakdown],
  );

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-12 text-center text-sm text-[#6B5B38]">
        正在載入台灣政府採購市場統計儀表板（橫跨 2024–2026 全量決標資料）...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
        {error || "目前無法載入市場統計資料，請稍後再試。"}
      </div>
    );
  }

  const maxWeekdayAmt = Math.max(1, ...weekdayStats.map((w) => w.avgAmount));
  const amountBuckets = activeBreakdown?.amount_buckets || [];
  const totalBucketCnt = Math.max(1, amountBuckets.reduce((a, b) => a + (b.count || 0), 0));
  const totalBucketAmt = Math.max(1, amountBuckets.reduce((a, b) => a + (b.amount || 0), 0));
  const awardMethods = activeBreakdown?.award_methods || [];
  const totalMethodAmt = Math.max(1, awardMethods.reduce((a, b) => a + (b.amount || 0), 0));
  const bidderBuckets = activeBreakdown?.bidder_buckets || [];
  const maxBidderCnt = Math.max(1, ...bidderBuckets.map((b) => b.count || 0));
  const topAgencies = activeBreakdown?.top_agencies || [];
  const topAwards = activeBreakdown?.top_awards || [];

  return (
    <div className="space-y-5">
      {/* Header + Window Controls */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[#2B251A]">
              <BarChart3 className="h-5 w-5 text-[#B45309]" />
              政府採購市場統計儀表板（每日起伏 · 類別佔比 · 深度結構分析）
            </h2>
            <p className="mt-0.5 text-xs text-[#6B5B38]">
              統計範圍 {formatDate(data.date_range?.from)} ~ {formatDate(data.date_range?.to)}（共{" "}
              {data.date_range?.total_dates?.toLocaleString("zh-TW")} 個公告日），即時剖析每日決標金額波動、工程／財物／勞務比例、決標成功率、競爭壓價效應與巨額標案來源。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Time window selector */}
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#DDC58B] bg-[#FFF9E8] p-1">
              {windowOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleWindowChange(opt.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    windowKey === opt.id
                      ? "bg-[#2B251A] text-[#FFB010] shadow-sm"
                      : "text-[#5C5038] hover:bg-[#FFF0CC]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Granularity selector */}
            <div className="inline-flex items-center rounded-xl border border-[#DDC58B] bg-[#FFF9E8] p-1 text-xs font-semibold">
              {[
                { id: "day", label: "按日" },
                { id: "week", label: "按週" },
                { id: "month", label: "按月" },
              ].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGranularity(g.id)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    granularity === g.id
                      ? "bg-[#FFB010] text-[#2B251A]"
                      : "text-[#5C5038] hover:text-[#2B251A]"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 5-Card Executive KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-[#FFB010]/60 bg-[#FFF0CC] px-3.5 py-3">
            <div className="text-xs font-semibold text-[#9A3412]">期間決標總額</div>
            <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#2B251A]">
              {formatCompactMoney(summary.totalAmount)}
            </div>
            <div className="mt-0.5 text-[11px] leading-snug text-[#7C2D12]">
              日均 <span className="whitespace-nowrap font-mono font-semibold">{formatCompactMoney(summary.avgDailyAmount)}</span> · 中位數{" "}
              <span className="whitespace-nowrap font-mono font-semibold">{formatCompactMoney(summary.medianDailyAmount)}</span>
            </div>
          </div>

          <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
            <div className="text-xs text-[#6B5B38]">決標件數與成功率</div>
            <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#2B251A]">
              {summary.totalAwards.toLocaleString("zh-TW")}
              <span className="ml-1 text-xs font-normal text-[#6B5B38]">件</span>
            </div>
            <div className="mt-0.5 text-[11px] leading-snug text-[#5C5038]">
              成功率{" "}
              <strong className="font-mono text-emerald-700">
                {summary.awardSuccessRate != null ? `${summary.awardSuccessRate.toFixed(1)}%` : "-"}
              </strong>{" "}
              · 無法決標 {summary.totalFailed.toLocaleString("zh-TW")} 件
            </div>
          </div>

          <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
            <div className="text-xs text-[#6B5B38]">三大類金額佔比</div>
            <div className="mt-1.5 flex h-2.5 w-full overflow-hidden rounded-full bg-[#EFE1B8]">
              {summary.categories.map((c) => (
                <div
                  key={c.key}
                  style={{ width: `${c.amountPct}%`, backgroundColor: c.color }}
                  title={`${c.label}: ${c.amountPct.toFixed(1)}%`}
                />
              ))}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#4A3F2B]">
              {summary.categories
                .filter((c) => c.key !== "other")
                .map((c) => (
                  <span key={c.key} className="whitespace-nowrap">
                    <span className="inline-block h-2 w-2 rounded-full mr-0.5" style={{ backgroundColor: c.color }} />
                    {c.shortLabel} {c.amountPct.toFixed(0)}%
                  </span>
                ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
            <div className="text-xs text-[#6B5B38]">單一投標率（獨家）</div>
            <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#2B251A]">
              {summary.singleBidRate != null ? `${summary.singleBidRate.toFixed(1)}%` : "-"}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6B5B38]">
              僅 1 家廠商投標即決標之比率
            </div>
          </div>

          <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 px-3.5 py-3">
            <div className="text-xs font-semibold text-emerald-900">平均底價落點</div>
            <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-emerald-800">
              {summary.avgFloorRatio != null ? `${summary.avgFloorRatio.toFixed(2)}%` : "-"}
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-800">
              有效樣本 {summary.floorSampleCount.toLocaleString("zh-TW")} 案
            </div>
          </div>
        </div>

        {/* Dynamic Key Insights Strip */}
        {insights.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {insights.map((ins, i) => (
              <div
                key={i}
                className="flex items-start gap-2.5 rounded-xl border border-[#E6D2A3] bg-[#FFFDF7] px-3.5 py-2.5 text-xs"
              >
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <div>
                  <span className="mr-1.5 rounded bg-[#FFF0CC] px-1.5 py-0.5 font-bold text-[#9A3412]">
                    {ins.tag}
                  </span>
                  <span className="leading-relaxed text-[#4A3F2B]">{ins.text}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Chart 1: Daily Award Volatility & Category Breakdown (工程/財物/勞務) */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#2B251A]">
              <TrendingUp className="h-4 w-4 text-[#B45309]" />
              決標金額起伏與三大類別（工程／財物／勞務）結構趨勢
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#5C5038]">
              {CATEGORY_META.map((c) => (
                <span key={c.key} className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: c.color }} />
                  {c.label}
                </span>
              ))}
              {!trendMode.endsWith("_pct") && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-0.5 w-4 bg-[#2B251A]" />
                  {granularity === "day" ? "7 日移動平均" : granularity === "week" ? "4 週均線" : "3 月均線"}
                </span>
              )}
              {trendMode === "amt" && (
                <span className="inline-flex items-center gap-1 text-rose-700">
                  <span className="h-2 w-2 rounded-full bg-rose-600" />
                  異常尖峰日（≥ 2× 中位數）
                </span>
              )}
            </div>
          </div>

          <div className="inline-flex flex-wrap items-center rounded-xl border border-[#DDC58B] bg-[#FFF9E8] p-0.5 text-xs font-semibold">
            {[
              { id: "amt", label: "金額起伏" },
              { id: "cnt", label: "件數起伏" },
              { id: "amt_pct", label: "類別金額比率%" },
              { id: "cnt_pct", label: "類別件數比率%" },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setTrendMode(m.id)}
                className={`rounded-lg px-2.5 py-1 transition ${
                  trendMode === m.id
                    ? "bg-[#2B251A] text-[#FFB010]"
                    : "text-[#5C5038] hover:text-[#2B251A]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <StackedTrendChart
          series={chartSeries}
          mode={trendMode}
          granularity={granularity}
          onSelectDate={onOpenDateTenders}
        />

        {/* Category Summary Cards */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {summary.categories
            .filter((c) => c.key !== "other")
            .map((cat) => (
              <div
                key={cat.key}
                className="rounded-xl border border-[#EFE1B8] bg-[#FFFDF7] p-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2B251A]">
                    <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: cat.color }} />
                    {cat.label}
                  </span>
                  <span className="rounded-full bg-[#FFF0CC] px-2 py-0.5 font-mono text-[11px] font-bold text-[#9A3412]">
                    金額 {cat.amountPct.toFixed(1)}% · 件數 {cat.countPct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="font-mono text-lg font-extrabold text-[#2B251A]">
                    {formatCompactMoney(cat.amount)}
                  </span>
                  <span className="font-mono text-xs text-[#5C5038]">
                    {cat.count.toLocaleString("zh-TW")} 件 · 均價 {formatCompactMoney(cat.avgPerTender)}
                  </span>
                </div>
              </div>
            ))}
        </div>
      </section>

      {/* Chart 2: Daily Notice Type Ratio (招標 vs 決標 vs 無法決標) + Success Rate */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#2B251A]">
              <PieChart className="h-4 w-4 text-[#B45309]" />
              每日公告結構比率（決標 vs 招標 vs 無法決標）與決標成功率
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#5C5038]">
              {NOTICE_META.map((nm) => (
                <span key={nm.key} className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: nm.color }} />
                  {nm.label}
                </span>
              ))}
              <span className="inline-flex items-center gap-1 font-semibold text-[#2B251A]">
                <span className="h-0.5 w-4 border-t-2 border-dashed border-[#2B251A]" />
                決標成功率％
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#5C5038]">
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-800">
              決標佔 {summary.awardNoticeShare.toFixed(1)}%
            </span>
            <span className="rounded-lg bg-[#FFF0CC] px-2.5 py-1 text-[#9A3412]">
              招標佔 {summary.solicitationNoticeShare.toFixed(1)}%
            </span>
            <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700">
              無法決標佔 {summary.failedNoticeShare.toFixed(1)}%
            </span>
          </div>
        </div>

        <NoticeRatioChart series={chartSeries} />
      </section>

      {/* Chart 3: Monthly Seasonality & YoY Comparison */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#2B251A]">
              <Calendar className="h-4 w-4 text-[#B45309]" />
              月度季節性與跨年度比較（2024 vs 2025 vs 2026）
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#5C5038]">
              {seasonality.years.map((y) => (
                <span key={y} className="inline-flex items-center gap-1 font-mono">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: YEAR_COLORS[y] || "#B45309" }}
                  />
                  {y} 年
                </span>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center rounded-xl border border-[#DDC58B] bg-[#FFF9E8] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setSeasonMetric("amt")}
              className={`rounded-lg px-2.5 py-1 transition ${
                seasonMetric === "amt" ? "bg-[#2B251A] text-[#FFB010]" : "text-[#5C5038]"
              }`}
            >
              月決標金額
            </button>
            <button
              type="button"
              onClick={() => setSeasonMetric("cnt")}
              className={`rounded-lg px-2.5 py-1 transition ${
                seasonMetric === "cnt" ? "bg-[#2B251A] text-[#FFB010]" : "text-[#5C5038]"
              }`}
            >
              月決標件數
            </button>
          </div>
        </div>

        <MonthlySeasonalityChart seasonality={seasonality} metric={seasonMetric} />
      </section>

      {/* Deep Analytics Row A: Weekday Cadence + Pareto Scale Buckets */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Weekday Effect */}
        <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
          <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
            <Activity className="h-4 w-4 text-[#B45309]" />
            星期效應分析（週一～週五日均金額與件數）
          </h3>
          <p className="mb-4 text-xs text-[#6B5B38]">
            觀察政府機關每週公告節奏，對照「日均」與「中位數」可排除單筆巨案干擾。
          </p>
          <div className="space-y-3">
            {weekdayStats.map((w) => {
              const pct = (w.avgAmount / maxWeekdayAmt) * 100;
              return (
                <div key={w.dow} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#2B251A]">
                      {w.label}
                      <span className="ml-1.5 font-mono font-normal text-[#6B5B38]">({w.days} 天)</span>
                    </span>
                    <div className="flex items-center gap-3 font-mono">
                      <span className="text-[#6B5B38]">均 {Math.round(w.avgAwards).toLocaleString("zh-TW")} 件</span>
                      <span className="text-[#5C5038]">中位 {formatCompactMoney(w.medianAmount)}</span>
                      <strong className="text-[#9A3412]">{formatCompactMoney(w.avgAmount)}</strong>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#FFF0CC]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#FFB010] to-[#D97706]"
                      style={{ width: `${Math.max(2, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Pareto Scale Buckets */}
        <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
          <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
            <Layers className="h-4 w-4 text-[#B45309]" />
            標案規模分層（80/20 法則：件數佔比 vs 金額佔比）
          </h3>
          <p className="mb-4 text-xs text-[#6B5B38]">
            少數巨額採購撐起過半總金額，正是每日決標總額出現劇烈尖峰的結構原因。
          </p>
          <div className="space-y-3">
            {amountBuckets.map((b) => {
              const cntPct = (b.count / totalBucketCnt) * 100;
              const amtPct = (b.amount / totalBucketAmt) * 100;
              return (
                <div key={b.id} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#2B251A]">{b.label}</span>
                    <div className="flex items-center gap-3 font-mono">
                      <span className="text-[#5C5038]">
                        {b.count.toLocaleString("zh-TW")} 件 ({cntPct.toFixed(1)}%)
                      </span>
                      <strong className="text-[#9A3412]">
                        {b.amount > 0 ? `${formatCompactMoney(b.amount)} (${amtPct.toFixed(1)}%)` : "-"}
                      </strong>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="h-2 overflow-hidden rounded-full bg-[#EFE1B8]" title={`件數佔比 ${cntPct.toFixed(1)}%`}>
                      <div className="h-full rounded-full bg-[#2B251A]" style={{ width: `${Math.min(100, cntPct)}%` }} />
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#FFF0CC]" title={`金額佔比 ${amtPct.toFixed(1)}%`}>
                      <div className="h-full rounded-full bg-[#D97706]" style={{ width: `${Math.min(100, amtPct)}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="flex items-center gap-4 pt-1 text-[11px] text-[#6B5B38]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-3 rounded-sm bg-[#2B251A]" /> 左條：件數佔比
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-3 rounded-sm bg-[#D97706]" /> 右條：金額佔比
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Deep Analytics Row B: Award Methods + Bidder Competition vs Floor Price */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Award Methods */}
        <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
          <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
            <Scale className="h-4 w-4 text-[#B45309]" />
            決標方式結構對比（最低標 vs 最有利標）
          </h3>
          <p className="mb-3 text-xs text-[#6B5B38]">
            比較各決標方式的金額集中度、獨家投標比率與平均底價落點。
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E6D2A3] text-[#6B5B38]">
                  <th className="py-2 pr-2 font-semibold">決標方式</th>
                  <th className="py-2 px-2 text-right font-semibold">件數</th>
                  <th className="py-2 px-2 text-right font-semibold">金額（佔比）</th>
                  <th className="py-2 px-2 text-right font-semibold">獨家率</th>
                  <th className="py-2 pl-2 text-right font-semibold">底價落點</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE1B8]">
                {awardMethods.map((m) => {
                  const amtPct = (m.amount / totalMethodAmt) * 100;
                  return (
                    <tr key={m.name} className="hover:bg-[#FFF9E8]">
                      <td className="py-2 pr-2 font-semibold text-[#2B251A]">{m.name}</td>
                      <td className="py-2 px-2 text-right font-mono text-[#5C5038]">
                        {m.count.toLocaleString("zh-TW")}
                      </td>
                      <td className="py-2 px-2 text-right font-mono">
                        <span className="font-bold text-[#9A3412]">{formatCompactMoney(m.amount)}</span>
                        <span className="ml-1 text-[11px] text-[#6B5B38]">({amtPct.toFixed(1)}%)</span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-[#4A3F2B]">
                        {m.single_rate != null ? `${m.single_rate.toFixed(1)}%` : "-"}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono font-semibold text-emerald-700">
                        {m.floor_avg != null ? `${m.floor_avg.toFixed(1)}%` : "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bidder Competition vs Floor Price */}
        <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
          <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
            <Users className="h-4 w-4 text-[#B45309]" />
            投標家數競爭度 vs 底價落點壓價效應
          </h3>
          <p className="mb-4 text-xs text-[#6B5B38]">
            隨著同場投標廠商增加，得標價相對底價的折讓幅度（底價落點％）明顯下降。
          </p>
          <div className="space-y-3">
            {bidderBuckets.map((bb) => {
              const cntPct = (bb.count / maxBidderCnt) * 100;
              return (
                <div key={bb.id} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#2B251A]">{bb.label}</span>
                    <div className="flex items-center gap-3 font-mono">
                      <span className="text-[#5C5038]">
                        {bb.count.toLocaleString("zh-TW")} 件 · {formatCompactMoney(bb.amount)}
                      </span>
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-bold text-emerald-800 ring-1 ring-emerald-200">
                        落點 {bb.floor_avg != null ? `${bb.floor_avg.toFixed(1)}%` : "-"}
                      </span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EFE1B8]">
                    <div
                      className="h-full rounded-full bg-[#2B251A]"
                      style={{ width: `${Math.max(2, cntPct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Top 15 Mega Awards (Explains the Daily Spikes!) */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#2B251A]">
              <Award className="h-4 w-4 text-[#B45309]" />
              期間前 15 大巨額決標案（每日金額尖峰解密）
            </h3>
            <p className="mt-0.5 text-xs text-[#6B5B38]">
              直接對應上方趨勢圖中拉高單日總額的指標巨案，點擊日期可跳轉當日完整清單。
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E6D2A3] text-[#6B5B38]">
                <th className="py-2 pr-2 font-semibold">#</th>
                <th className="py-2 px-2 font-semibold">決標日</th>
                <th className="py-2 px-2 font-semibold">標案名稱 / 機關 / 得標廠商</th>
                <th className="py-2 px-2 font-semibold">類別</th>
                <th className="py-2 pl-2 text-right font-semibold">決標金額</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE1B8]">
              {topAwards.map((aw, idx) => (
                <tr key={`${aw.date}-${idx}`} className="hover:bg-[#FFF9E8]">
                  <td className="py-2.5 pr-2 font-mono font-bold text-[#8C7A58]">{idx + 1}</td>
                  <td className="py-2.5 px-2 whitespace-nowrap">
                    {onOpenDateTenders ? (
                      <button
                        type="button"
                        onClick={() => onOpenDateTenders(aw.date)}
                        className="font-mono font-semibold text-[#9A3412] hover:underline"
                      >
                        {formatDate(aw.date)}
                      </button>
                    ) : (
                      <span className="font-mono text-[#5C5038]">{formatDate(aw.date)}</span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 max-w-[460px]">
                    <div className="font-bold text-[#2B251A]">
                      {aw.source_url ? (
                        <a
                          href={aw.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-[#9A3412] hover:underline"
                        >
                          <span>{aw.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-[#8C7A58]" />
                        </a>
                      ) : (
                        aw.title
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#6B5B38]">
                      {aw.unit_name}
                      {Array.isArray(aw.winners) && aw.winners.length > 0 && (
                        <span> · 得標：{aw.winners.join("、")}</span>
                      )}
                      {aw.bidder_count ? ` · ${aw.bidder_count} 家投標` : ""}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 whitespace-nowrap">
                    <span className="rounded bg-[#FFF0CC] px-2 py-0.5 font-semibold text-[#4A3F2B]">
                      {aw.category}
                    </span>
                  </td>
                  <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                    <div className="font-mono text-sm font-extrabold text-[#9A3412]">
                      {formatCompactMoney(aw.amount)}
                    </div>
                    <div className="font-mono text-[10px] text-[#6B5B38]">
                      NT$ {formatMoney(aw.amount)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Top 15 Spending Agencies */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
          <Building2 className="h-4 w-4 text-[#B45309]" />
          期間 Top 15 決標金額最大機關（含工程／財物／勞務結構）
        </h3>
        <p className="mb-3 text-xs text-[#6B5B38]">
          檢視政府預算支出最集中的主辦機關與各類採購比重。
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E6D2A3] text-[#6B5B38]">
                <th className="py-2 pr-2 font-semibold">#</th>
                <th className="py-2 px-2 font-semibold">機關名稱</th>
                <th className="py-2 px-2 text-right font-semibold">件數</th>
                <th className="py-2 px-2 font-semibold">工程 / 財物 / 勞務比重</th>
                <th className="py-2 px-2 text-right font-semibold">獨家率</th>
                <th className="py-2 pl-2 text-right font-semibold">總決標金額</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE1B8]">
              {topAgencies.map((ag, idx) => {
                const denom = Math.max(1, ag.eng + ag.goods + ag.svc);
                const engP = (ag.eng / denom) * 100;
                const goodsP = (ag.goods / denom) * 100;
                const svcP = (ag.svc / denom) * 100;
                return (
                  <tr key={`${ag.unit_id || ag.unit_name}-${idx}`} className="hover:bg-[#FFF9E8]">
                    <td className="py-2.5 pr-2 font-mono font-bold text-[#8C7A58]">{idx + 1}</td>
                    <td className="py-2.5 px-2 font-bold text-[#2B251A]">{ag.unit_name}</td>
                    <td className="py-2.5 px-2 text-right font-mono text-[#5C5038]">
                      {ag.count.toLocaleString("zh-TW")}
                    </td>
                    <td className="py-2.5 px-2 min-w-[160px]">
                      <div
                        className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#EFE1B8]"
                        title={`工程 ${engP.toFixed(0)}% / 財物 ${goodsP.toFixed(0)}% / 勞務 ${svcP.toFixed(0)}%`}
                      >
                        <div style={{ width: `${engP}%`, backgroundColor: "#D97706" }} />
                        <div style={{ width: `${goodsP}%`, backgroundColor: "#059669" }} />
                        <div style={{ width: `${svcP}%`, backgroundColor: "#2563EB" }} />
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[#5C5038]">
                      {ag.single_rate != null ? `${ag.single_rate.toFixed(1)}%` : "-"}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono font-extrabold text-[#9A3412] whitespace-nowrap">
                      {formatCompactMoney(ag.amount)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
