import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Calendar,
  Download,
  ExternalLink,
  Megaphone,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import {
  fetchOpenTenders,
  filterOpenTenders,
  formatCompactMoney,
  formatDate,
  formatMoney,
  tendersToCsv,
} from "../lib/pccData.js";

const PAGE_SIZE = 50;

const INITIAL_FILTERS = {
  category: "不限",
  typeGroup: "全部",
  minBudget: 0,
  keyword: "",
  unitName: "",
  subCategory: "",
  sortBy: "date_desc",
};

const TYPE_GROUPS = ["全部", "公開招標", "公開取得", "限制性招標", "更正公告", "徵求/閱覽"];

const BUDGET_PRESETS = [
  { label: "預算不限", value: 0 },
  { label: "100 萬以上", value: 1_000_000 },
  { label: "500 萬以上", value: 5_000_000 },
  { label: "1,000 萬以上", value: 10_000_000 },
  { label: "5,000 萬以上", value: 50_000_000 },
];

export default function BiddingExplorer({ onOpenDateTenders }) {
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchOpenTenders()
      .then((data) => {
        if (cancelled) return;
        setPayload(data || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || "無法載入招標公告商機清單");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const items = payload?.items || [];

  const filtered = useMemo(() => {
    return filterOpenTenders(items, filters);
  }, [items, filters]);

  const stats = useMemo(() => {
    let totalBudget = 0;
    let largeCount = 0;
    for (const r of filtered) {
      const b = Number(r.budget_amount || 0);
      if (b > 0) totalBudget += b;
      if (b >= 10_000_000) largeCount += 1;
    }
    return {
      count: filtered.length,
      totalBudget,
      largeCount,
    };
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const resetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setPage(1);
  };

  const handleExportCsv = () => {
    if (!filtered.length) return;
    const csv = tendersToCsv(filtered);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `open_tenders_recent.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const dates = payload?.dates || [];
  const rangeLabel = dates.length
    ? `${formatDate(dates[0])} ~ ${formatDate(dates[dates.length - 1])}`
    : "-";

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Megaphone className="h-5 w-5 text-blue-600" />
              招標公告商機雷達（近 14 個公告日未決標案件彙整）
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              涵蓋公告期間：{rangeLabel} · 已自動排除後續已決標／無法決標案件，依公告日與預算金額排序。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重設條件
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filtered.length}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              匯出招標 CSV ({filtered.length.toLocaleString("zh-TW")})
            </button>
          </div>
        </div>

        {/* Type Group Pills */}
        <div className="mb-4 flex flex-wrap gap-1.5">
          {TYPE_GROUPS.map((tg) => (
            <button
              key={tg}
              type="button"
              onClick={() => updateFilter("typeGroup", tg)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                filters.typeGroup === tg
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {tg}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">採購性質</span>
            <select
              value={filters.category}
              onChange={(e) => updateFilter("category", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {["不限", "工程類", "財物類", "勞務類"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">預算門檻</span>
            <select
              value={filters.minBudget}
              onChange={(e) => updateFilter("minBudget", Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {BUDGET_PRESETS.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">標案名稱 / 案號關鍵字</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={filters.keyword}
                onChange={(e) => updateFilter("keyword", e.target.value)}
                placeholder="例如：AI、資安、軟體、土木"
                className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">招標機關 / 標的分類碼</span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={filters.unitName}
                onChange={(e) => updateFilter("unitName", e.target.value)}
                placeholder="機關名稱"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <input
                type="text"
                value={filters.subCategory}
                onChange={(e) => updateFilter("subCategory", e.target.value)}
                placeholder="細類(如計算機)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">排序方式</span>
            <select
              value={filters.sortBy}
              onChange={(e) => updateFilter("sortBy", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="date_desc">最新公告優先</option>
              <option value="budget_desc">預算金額高 → 低</option>
              <option value="budget_asc">預算金額低 → 高</option>
            </select>
          </label>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">符合篩選招標案</div>
            <div className="text-lg font-bold text-slate-900">
              {stats.count.toLocaleString("zh-TW")}{" "}
              <span className="text-xs font-normal text-slate-500">/ {items.length.toLocaleString("zh-TW")}</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">合計招標預算</div>
            <div className="text-lg font-bold text-blue-700">{formatCompactMoney(stats.totalBudget)}</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">千萬以上大案</div>
            <div className="text-lg font-bold text-emerald-700">{stats.largeCount.toLocaleString("zh-TW")} 件</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">資料覆蓋天數</div>
            <div className="text-lg font-bold text-slate-900">{dates.length} 個公告日</div>
          </div>
        </div>
      </section>

      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          正在讀取最新招標公告彙整清單...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!loading && !error && (
        <section className="space-y-3">
          {pageItems.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              沒有符合條件的招標公告，請放寬預算門檻或關鍵字。
            </div>
          ) : (
            pageItems.map((item, idx) => (
              <article
                key={`${item.unit_id}-${item.job_number}-${item.filename || idx}`}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                        <Calendar className="h-3 w-3" />
                        {formatDate(item.date)}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                          item.type?.includes("更正")
                            ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                            : "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                        }`}
                      >
                        {item.type}
                      </span>
                      {item.category && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {item.category}
                        </span>
                      )}
                      {item.category_raw && item.category_raw !== item.category && (
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">
                          {item.category_raw}
                        </span>
                      )}
                      {item.tender_method && (
                        <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs text-violet-700">
                          {item.tender_method}
                        </span>
                      )}
                      {item.deadline && (
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 font-mono text-xs font-semibold text-rose-700">
                          截標：{item.deadline}
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-bold leading-snug text-slate-900">
                      {item.source_url ? (
                        <a
                          href={item.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-start gap-1.5 hover:text-blue-700 hover:underline"
                        >
                          <span>{item.title || "(無標案名稱)"}</span>
                          <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        </a>
                      ) : (
                        item.title || "(無標案名稱)"
                      )}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" />
                        {item.unit_name || "-"}
                        {item.dept_name && item.dept_name !== item.unit_name ? ` / ${item.dept_name}` : ""}
                      </span>
                      <span className="font-mono text-slate-500">
                        機關代碼 {item.unit_id || "-"} · 案號 {item.job_number || "-"}
                      </span>
                      {onOpenDateTenders && item.date && (
                        <button
                          type="button"
                          onClick={() => onOpenDateTenders(item.date)}
                          className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline"
                        >
                          <Sparkles className="h-3 w-3" />
                          開啟 {formatDate(item.date)} 全日清單
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Budget Highlight */}
                  <div className="shrink-0 rounded-xl bg-blue-50/70 px-4 py-2.5 text-right ring-1 ring-blue-100">
                    <div className="text-[11px] font-medium text-blue-700">公告預算金額</div>
                    <div className="text-base font-extrabold text-blue-900">
                      {item.budget_amount ? formatCompactMoney(item.budget_amount) : "未公開"}
                    </div>
                    {item.budget_amount > 0 && (
                      <div className="font-mono text-[11px] text-slate-500">
                        NT$ {formatMoney(item.budget_amount)}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
              <span className="text-slate-600">
                第 {safePage} / {totalPages} 頁（共 {filtered.length.toLocaleString("zh-TW")} 筆）
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  上一頁
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  下一頁
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
