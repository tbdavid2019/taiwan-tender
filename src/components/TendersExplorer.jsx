import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Calendar,
  Download,
  ExternalLink,
  Filter,
  RotateCcw,
  Search,
  Trophy,
  Users,
} from "lucide-react";
import {
  fetchDailyTenders,
  filterTenders,
  formatCompactMoney,
  formatDate,
  formatMoney,
  shardForCompanyKey,
  tendersToCsv,
} from "../lib/pccData.js";

const PAGE_SIZE = 50;

const INITIAL_FILTERS = {
  category: "不限",
  type: "不限",
  awardMethod: "不限",
  unitName: "",
  unitId: "",
  jobNumber: "",
  title: "",
  company: "",
};

const CATEGORY_OPTIONS = ["不限", "工程類", "財物類", "勞務類"];

function normalizeCompanyKey(company) {
  const id = String(company?.company_id || "").trim();
  if (/^\d{8}$/.test(id)) return id;
  const name = String(company?.company_name || "").trim();
  return name ? `NAME:${name}` : "";
}

export default function TendersExplorer({
  manifest,
  selectedDate,
  onSelectDate,
  onSelectCompany,
}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);

  const dateEntries = useMemo(() => {
    const datesObj = manifest?.dates;
    if (!datesObj || typeof datesObj !== "object") return [];
    return Object.entries(datesObj)
      .map(([ymd, meta]) => ({ ymd, ...(meta || {}) }))
      .sort((a, b) => b.ymd.localeCompare(a.ymd));
  }, [manifest]);

  useEffect(() => {
    if (!selectedDate) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchDailyTenders(selectedDate)
      .then((rows) => {
        if (cancelled) return;
        setRecords(Array.isArray(rows) ? rows : []);
        setPage(1);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || "載入標案資料失敗");
        setRecords([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  const typeOptions = useMemo(() => {
    const set = new Set();
    for (const r of records) {
      if (r.type) set.add(r.type);
    }
    return ["不限", ...Array.from(set).sort()];
  }, [records]);

  const awardMethodOptions = useMemo(() => {
    const set = new Set();
    for (const r of records) {
      if (r.award_method) set.add(r.award_method);
    }
    return ["不限", ...Array.from(set).sort()];
  }, [records]);

  const filtered = useMemo(() => {
    return filterTenders(records, filters);
  }, [records, filters]);

  const stats = useMemo(() => {
    let awards = 0;
    let totalBudget = 0;
    let totalAward = 0;
    for (const r of filtered) {
      if (r.type === "決標公告" || r.type === "更正決標公告") awards += 1;
      if (Number(r.budget_amount) > 0) totalBudget += Number(r.budget_amount);
      if (Number(r.award_amount) > 0) totalAward += Number(r.award_amount);
    }
    return {
      count: filtered.length,
      awards,
      totalBudget,
      totalAward,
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
    a.download = `tenders_${selectedDate || "export"}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const selectedMeta = manifest?.dates?.[selectedDate];

  return (
    <div className="space-y-5">
      {/* Filter Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter className="h-5 w-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">標案篩選條件</h2>
            {selectedMeta?.roc_date && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                {selectedMeta.roc_date}
              </span>
            )}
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
              匯出 CSV ({filtered.length.toLocaleString("zh-TW")})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-600">
              <Calendar className="h-3.5 w-3.5" />
              公告日期
            </span>
            <select
              value={selectedDate || ""}
              onChange={(e) => onSelectDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {dateEntries.length === 0 && <option value="">載入日期清單中...</option>}
              {dateEntries.map((d) => (
                <option key={d.ymd} value={d.ymd}>
                  {formatDate(d.ymd)} ({(d.parsed_count ?? d.list_total ?? 0).toLocaleString("zh-TW")} 筆)
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">採購性質</span>
            <select
              value={filters.category}
              onChange={(e) => updateFilter("category", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">公告類型</span>
            <select
              value={filters.type}
              onChange={(e) => updateFilter("type", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {typeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">決標方式</span>
            <select
              value={filters.awardMethod}
              onChange={(e) => updateFilter("awardMethod", e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {awardMethodOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">機關 / 單位名稱</span>
            <input
              type="text"
              value={filters.unitName}
              onChange={(e) => updateFilter("unitName", e.target.value)}
              placeholder="例如：台大醫院、臺北市政府"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">機關代碼 / 標案案號</span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={filters.unitId}
                onChange={(e) => updateFilter("unitId", e.target.value)}
                placeholder="機關代碼"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <input
                type="text"
                value={filters.jobNumber}
                onChange={(e) => updateFilter("jobNumber", e.target.value)}
                placeholder="標案案號"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">標案名稱關鍵字</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={filters.title}
                onChange={(e) => updateFilter("title", e.target.value)}
                placeholder="搜尋標案名稱"
                className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600">得標或投標廠商 / 統編</span>
            <input
              type="text"
              value={filters.company}
              onChange={(e) => updateFilter("company", e.target.value)}
              placeholder="公司名稱或 8 碼統編"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">符合篩選標案</div>
            <div className="text-lg font-bold text-slate-900">
              {stats.count.toLocaleString("zh-TW")}{" "}
              <span className="text-xs font-normal text-slate-500">/ {records.length.toLocaleString("zh-TW")}</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">決標 / 更正決標</div>
            <div className="text-lg font-bold text-blue-700">{stats.awards.toLocaleString("zh-TW")} 件</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">合計預算金額</div>
            <div className="text-lg font-bold text-slate-900">{formatCompactMoney(stats.totalBudget)}</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">合計決標金額</div>
            <div className="text-lg font-bold text-emerald-700">{formatCompactMoney(stats.totalAward)}</div>
          </div>
        </div>
      </section>

      {/* Content */}
      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          正在讀取 {formatDate(selectedDate)} 壓縮檔標案資料...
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
              沒有符合條件的標案，請放寬關鍵字或切換日期。
            </div>
          ) : (
            pageItems.map((item, idx) => {
              const bidders = Array.isArray(item.bidders) ? item.bidders : [];
              const winners = bidders.filter((b) => b.role === "winner");
              const losers = bidders.filter((b) => b.role === "loser");
              const fallbackWinners = winners.length ? winners : item.winners || [];

              return (
                <article
                  key={`${item.unit_id}-${item.job_number}-${item.filename || idx}`}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                            item.type?.includes("決標")
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                              : item.type?.includes("無法決標")
                                ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                                : "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          }`}
                        >
                          {item.type || "公告"}
                        </span>
                        {item.category && (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {item.category}
                          </span>
                        )}
                        {item.award_method && (
                          <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                            {item.award_method}
                          </span>
                        )}
                        {item.bidder_count > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                            <Users className="h-3 w-3" />
                            {item.bidder_count} 家投標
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
                          {item.dept_name ? ` / ${item.dept_name}` : ""}
                        </span>
                        <span className="font-mono text-slate-500">
                          機關代碼 {item.unit_id || "-"} · 案號 {item.job_number || "-"}
                        </span>
                      </div>
                    </div>

                    {/* Financial summary */}
                    <div className="flex shrink-0 flex-wrap gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-right">
                      <div>
                        <div className="text-[11px] text-slate-500">預算金額</div>
                        <div className="font-mono text-xs font-semibold text-slate-700">
                          {formatMoney(item.budget_amount)}
                        </div>
                      </div>
                      {item.bottom_price !== null && item.bottom_price !== undefined && (
                        <div className="border-l border-slate-200 pl-3">
                          <div className="text-[11px] text-slate-500">底價</div>
                          <div className="font-mono text-xs font-semibold text-slate-700">
                            {formatMoney(item.bottom_price)}
                          </div>
                        </div>
                      )}
                      {item.award_amount !== null && item.award_amount !== undefined && (
                        <div className="border-l border-slate-200 pl-3">
                          <div className="text-[11px] text-slate-500">決標金額</div>
                          <div className="font-mono text-xs font-bold text-emerald-700">
                            {formatMoney(item.award_amount)}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Winners & Losers interactive chips */}
                  {(fallbackWinners.length > 0 || losers.length > 0) && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 text-xs">
                      {fallbackWinners.map((w, wIdx) => {
                        const key = normalizeCompanyKey(w);
                        return (
                          <button
                            key={`win-${key}-${wIdx}`}
                            type="button"
                            onClick={() => key && onSelectCompany(key, shardForCompanyKey(key))}
                            title="點擊查看該廠商勝率與競爭情報"
                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-emerald-200 transition hover:bg-emerald-100"
                          >
                            <Trophy className="h-3 w-3 text-emerald-600" />
                            <span>得標：{w.company_name}</span>
                            {w.company_id && (
                              <span className="font-mono text-[11px] text-emerald-600">({w.company_id})</span>
                            )}
                          </button>
                        );
                      })}

                      {losers.map((l, lIdx) => {
                        const key = normalizeCompanyKey(l);
                        return (
                          <button
                            key={`lose-${key}-${lIdx}`}
                            type="button"
                            onClick={() => key && onSelectCompany(key, shardForCompanyKey(key))}
                            title={
                              l.reason
                                ? `未得標原因：${l.reason}（點擊查看廠商情報）`
                                : "點擊查看該廠商勝率與競爭情報"
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-200"
                          >
                            <span>未得標：{l.company_name}</span>
                            {l.company_id && (
                              <span className="font-mono text-[11px] text-slate-500">({l.company_id})</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })
          )}

          {/* Pagination */}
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
