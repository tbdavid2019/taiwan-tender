import React, { useEffect, useMemo, useState } from "react";
import {
  Award,
  Building2,
  Calendar,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Network,
  RotateCcw,
  Search,
  Swords,
  TrendingUp,
} from "lucide-react";
import {
  awardsToCsv,
  fetchRecentAwards,
  filterAwardWinners,
  formatCompactMoney,
  formatDate,
  formatMoney,
} from "../lib/pccData.js";
import { useImeGuard } from "../lib/ime.js";

const PAGE_SIZE = 50;

const LISTED_MODES = [
  { id: "listed_group", label: "上市櫃集團（主體＋分/子公司）" },
  { id: "listed_direct", label: "僅上市櫃主體/分公司" },
  { id: "TWSE", label: "上市 TWSE" },
  { id: "TPEx", label: "上櫃 TPEx" },
  { id: "all", label: "全部得標廠商" },
];

const MATCH_TYPE_LABELS = {
  direct: "主體直接得標",
  branch: "分公司／營業處得標",
  subsidiary: "關聯子公司得標",
};

const API_ENDPOINTS = [
  {
    id: "today",
    label: "今日／最新決標與上市櫃名單（純 JSON、免解壓）",
    url: "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/intel-latest/data/intel/daily_awards_today.json",
    hint: "回傳最新決標日 stats（含總廠商數、上市櫃家數）、listed_winners_summary 與每筆得標明細（含 tax_id、stock_code、stock_symbol、award_amount、category_raw、network_url）。",
  },
  {
    id: "recent_listed",
    label: "近 14 個決標日上市櫃集團得標明細（事件研究 / 回測用）",
    url: "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/intel-latest/data/intel/recent_listed_awards.json",
    hint: "直接匯集近 14 天所有 TWSE/TPEx 上市櫃主體、分公司與子公司得標記錄，適合股價事件日分析。",
  },
  {
    id: "listed_map",
    label: "台灣公司網 TWSE/TPEx 統編與集團子公司對照表",
    url: "https://taiwan-company-network.david888.com/api/v1/listed-by-tax-id.json",
    hint: "提供 8 碼統編對應股票代號、市場別與集團控股母公司關聯。",
  },
];

export default function AwardsExplorer({ onSelectCompany, onOpenDateTenders }) {
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [listedMode, setListedMode] = useState("listed_group");
  const [matchType, setMatchType] = useState("不限");
  const [category, setCategory] = useState("不限");
  const [keyword, setKeyword] = useState("");
  const [stockCode, setStockCode] = useState("");
  const [sortBy, setSortBy] = useState("amount_desc");
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState("");
  const [showApiBox, setShowApiBox] = useState(true);
  const ime = useImeGuard();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchRecentAwards()
      .then((data) => {
        if (cancelled) return;
        setPayload(data || null);
        const dates = data?.dates || (data?.date ? [data.date] : []);
        if (dates.length > 0) {
          setSelectedDate(String(dates[0]));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || "無法載入決標公告與上市櫃得標統計");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dates = useMemo(() => {
    if (Array.isArray(payload?.dates) && payload.dates.length > 0) return payload.dates;
    if (payload?.date) return [payload.date];
    return [];
  }, [payload]);

  const activeDate = selectedDate || (dates[0] ? String(dates[0]) : "");

  const dayStats = useMemo(() => {
    if (Array.isArray(payload?.daily_stats)) {
      const hit = payload.daily_stats.find((d) => String(d.date) === String(activeDate));
      if (hit) return hit;
    }
    return payload?.stats || null;
  }, [payload, activeDate]);

  const dayItems = useMemo(() => {
    const all = payload?.items || [];
    if (!activeDate) return all;
    return all.filter((r) => String(r.date) === String(activeDate));
  }, [payload, activeDate]);

  // Quick stock ticker pills for the selected date
  const listedTickerChips = useMemo(() => {
    const map = new Map();
    for (const r of dayItems) {
      if (!r.is_listed_group || !r.stock_code) continue;
      const code = String(r.stock_code);
      const cur = map.get(code) || {
        code,
        market: r.stock_market || "TWSE",
        alias: r.stock_alias || r.registered_name || code,
        winCount: 0,
        exclusiveTotal: 0,
        hasDirect: false,
        hasBranch: false,
        hasSub: false,
      };
      cur.winCount += 1;
      if (r.exclusive_amount > 0) cur.exclusiveTotal += Number(r.exclusive_amount);
      if (r.listed_match_type === "direct") cur.hasDirect = true;
      if (r.listed_match_type === "branch") cur.hasBranch = true;
      if (r.listed_match_type === "subsidiary") cur.hasSub = true;
      map.set(code, cur);
    }
    return [...map.values()].sort(
      (a, b) => b.exclusiveTotal - a.exclusiveTotal || b.winCount - a.winCount || a.code.localeCompare(b.code),
    );
  }, [dayItems]);

  const filtered = useMemo(() => {
    return filterAwardWinners(dayItems, {
      date: activeDate,
      listedMode,
      matchType,
      category,
      keyword,
      stockCode,
      sortBy,
    });
  }, [dayItems, activeDate, listedMode, matchType, category, keyword, stockCode, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const resetFilters = () => {
    setListedMode("listed_group");
    setMatchType("不限");
    setCategory("不限");
    setKeyword("");
    setStockCode("");
    setSortBy("amount_desc");
    setPage(1);
  };

  const handleExportCsv = () => {
    if (!filtered.length) return;
    const csv = awardsToCsv(filtered);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `awards_${activeDate || "latest"}_${listedMode}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const copyText = (id, text) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? "" : prev)), 2000);
    });
  };

  const handleDateChange = (nextDate) => {
    setSelectedDate(nextDate);
    setStockCode("");
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Top KPI & Filter Card */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[#2B251A]">
              <Award className="h-5 w-5 text-[#B45309]" />
              今日決標得標與上市櫃集團追蹤
            </h2>
            <p className="mt-0.5 text-xs text-[#6B5B38]">
              整合「政府採購網決標廠商（主體＋分公司＋子公司）」與「台灣公司網 TWSE／TPEx 上市櫃統編關聯圖」，供股市影響評估與外部程式串接。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dates.length > 0 && (
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDC58B] bg-[#FFFDF7] px-2.5 py-1 text-xs font-semibold text-[#2B251A]">
                <Calendar className="h-3.5 w-3.5 text-[#9A3412]" />
                <span>決標日</span>
                <select
                  aria-label="選擇決標日期"
                  value={activeDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="bg-transparent font-mono text-xs font-bold text-[#2B251A] focus:outline-none"
                >
                  {dates.map((d) => (
                    <option key={d} value={String(d)}>
                      {formatDate(d)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6D2A3] bg-[#FFFEFA] px-3 py-1.5 text-xs font-medium text-[#4A3F2B] hover:bg-[#FFF9E8]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重設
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

        {/* Daily KPI Strip */}
        {dayStats && (
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
              <div className="text-xs text-[#6B5B38]">當日決標標案數</div>
              <div className="mt-0.5 text-xl font-extrabold text-[#2B251A]">
                {(dayStats.award_tenders_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-normal text-[#6B5B38]">件</span>
              </div>
              <div className="mt-0.5 text-xs text-[#6B5B38]">
                決標總額 {formatCompactMoney(dayStats.total_award_amount || 0)}
              </div>
            </div>

            <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
              <div className="text-xs text-[#6B5B38]">得標廠商家數（去重）</div>
              <div className="mt-0.5 text-xl font-extrabold text-[#2B251A]">
                {(dayStats.unique_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-normal text-[#6B5B38]">家</span>
              </div>
              <div className="mt-0.5 text-xs text-[#6B5B38]">
                共 {(dayStats.total_win_records ?? 0).toLocaleString("zh-TW")} 筆得標紀錄
              </div>
            </div>

            <div className="rounded-xl border border-[#FFB010]/60 bg-[#FFF0CC] px-3.5 py-3">
              <div className="text-xs font-semibold text-[#9A3412]">上市櫃本體＋分公司</div>
              <div className="mt-0.5 text-xl font-extrabold text-[#9A3412]">
                {(dayStats.listed_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-semibold">家</span>
              </div>
              <div className="mt-0.5 text-xs text-[#7C2D12]">
                主體 {dayStats.listed_direct_winners_count ?? 0} 筆 · 分公司 {dayStats.listed_branch_winners_count ?? 0} 筆
              </div>
            </div>

            <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 px-3.5 py-3">
              <div className="text-xs font-semibold text-emerald-900">含子公司（集團上市櫃）</div>
              <div className="mt-0.5 text-xl font-extrabold text-emerald-800">
                {(dayStats.listed_group_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-semibold">家股票</span>
              </div>
              <div className="mt-0.5 text-xs text-emerald-800">
                上市 {dayStats.twse_winners_count ?? 0} · 上櫃 {dayStats.tpex_winners_count ?? 0} · 子公司 {dayStats.listed_subsidiary_winners_count ?? 0} 筆
              </div>
            </div>
          </div>
        )}

        {/* Listed Company Quick Ticker Chips */}
        {listedTickerChips.length > 0 && (
          <div className="mb-4 rounded-xl border border-[#EFE1B8] bg-[#FFFDF7] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#9A3412]">
                <TrendingUp className="h-3.5 w-3.5" />
                {formatDate(activeDate)} 上市櫃集團得標速覽（點選代號篩選，共 {listedTickerChips.length} 檔股票）
              </span>
              {stockCode && (
                <button
                  type="button"
                  onClick={() => {
                    setStockCode("");
                    setPage(1);
                  }}
                  className="text-xs font-semibold text-[#9A3412] underline"
                >
                  顯示全部股票
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {listedTickerChips.map((chip) => {
                const active = stockCode === chip.code;
                const isTpex = chip.market === "TPEx";
                return (
                  <button
                    key={chip.code}
                    type="button"
                    onClick={() => {
                      setStockCode(active ? "" : chip.code);
                      if (listedMode === "all") setListedMode("listed_group");
                      setPage(1);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-[#2B251A] bg-[#2B251A] text-[#FFB010]"
                        : isTpex
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                          : "border-[#DDC58B] bg-[#FFF0CC] text-[#9A3412] hover:bg-[#FFB010]/30"
                    }`}
                  >
                    <span className="font-mono">{chip.code}</span>
                    <span>{chip.alias}</span>
                    <span className="rounded-full bg-black/10 px-1.5 font-mono text-[11px]">{chip.winCount}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Mode Pills */}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {LISTED_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setListedMode(m.id);
                setPage(1);
              }}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                listedMode === m.id
                  ? "border border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "bg-[#FFF0CC] text-[#4A3F2B] hover:bg-[#FDE6A8]"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-[#5C5038]">
              股號 / 統編 / 廠商 / 標案關鍵字
            </span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#8C7A58]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setPage(1);
                }}
                onCompositionStart={ime.onCompositionStart}
                onCompositionEnd={ime.onCompositionEnd}
                placeholder="例如：2412、中華電、5212、資安"
                className="w-full rounded-lg border border-[#DDC58B] py-2 pl-8 pr-3 text-sm text-[#2B251A] placeholder:text-[#8C7A58] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-[#FFB010]/30"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-[#5C5038]">上市櫃關聯層級</span>
            <select
              value={matchType}
              onChange={(e) => {
                setMatchType(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-[#DDC58B] bg-[#FFFEFA] px-3 py-2 text-sm text-[#2B251A] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-[#FFB010]/30"
            >
              <option value="不限">全部層級</option>
              <option value="direct">主體公司直接得標</option>
              <option value="branch">分公司／營業處得標</option>
              <option value="subsidiary">上市櫃關聯子公司得標</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-[#5C5038]">採購性質</span>
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-[#DDC58B] bg-[#FFFEFA] px-3 py-2 text-sm text-[#2B251A] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-[#FFB010]/30"
            >
              {["不限", "工程類", "財物類", "勞務類"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-[#5C5038]">排序方式</span>
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-[#DDC58B] bg-[#FFFEFA] px-3 py-2 text-sm text-[#2B251A] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-[#FFB010]/30"
            >
              <option value="amount_desc">決標金額高 → 低</option>
              <option value="stock_first">上市櫃優先 → 金額</option>
              <option value="floor_asc">底價落點％低 → 高</option>
            </select>
          </label>
        </div>
      </section>

      {/* Open JSON API Box for Stock Analysis Tools */}
      <section className="rounded-2xl border border-[#4a3f2d] bg-[#2B251A] p-4 text-[#FFF9E8] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[#FFB010]" />
            <span className="text-sm font-bold text-[#FFF9E8]">
              開放 JSON API（免認證・免 Key・CORS 開放，供股市分析工具直接抓取）
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowApiBox((v) => !v)}
            className="rounded-lg border border-[#5C5038] px-2.5 py-1 text-xs font-medium text-[#E6D2A3] hover:bg-white/10"
          >
            {showApiBox ? "收合 API 說明" : "展開 API 端點"}
          </button>
        </div>
        {showApiBox && (
          <div className="mt-3 space-y-2.5">
            {API_ENDPOINTS.map((ep) => (
              <div key={ep.id} className="rounded-xl border border-[#4a3f2d] bg-[#1E1911] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#FFB010]">{ep.label}</span>
                  <button
                    type="button"
                    onClick={() => copyText(ep.id, ep.url)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-0.5 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425]"
                  >
                    {copiedId === ep.id ? <Check className="h-3 w-3 text-[#FFB010]" /> : <Copy className="h-3 w-3" />}
                    {copiedId === ep.id ? "已複製網址" : "複製 API 網址"}
                  </button>
                </div>
                <div className="mt-1.5 overflow-x-auto font-mono text-xs text-[#FFF9E8] select-all">
                  {ep.url}
                </div>
                <p className="mt-1 text-xs text-[#E6D2A3]">{ep.hint}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {loading && (
        <div className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-12 text-center text-sm text-[#6B5B38]">
          正在載入今日決標與上市櫃集團比對資料...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!loading && !error && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#5C5038]">
            <span>
              顯示 {formatDate(activeDate)} 符合篩選共{" "}
              <strong className="text-[#2B251A]">{filtered.length.toLocaleString("zh-TW")}</strong> 筆得標紀錄
              （當日全體共 {dayItems.length.toLocaleString("zh-TW")} 筆）
            </span>
            {onOpenDateTenders && activeDate && (
              <button
                type="button"
                onClick={() => onOpenDateTenders(activeDate)}
                className="font-semibold text-[#9A3412] hover:underline"
              >
                切換至 {formatDate(activeDate)} 完整標案清單 →
              </button>
            )}
          </div>

          {pageItems.length === 0 ? (
            <div className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-10 text-center text-sm text-[#6B5B38]">
              此篩選條件下目前查無得標廠商，可點「全部得標廠商」或重設篩選。
            </div>
          ) : (
            pageItems.map((item, idx) => {
              const displayAmount = item.exclusive_amount ?? item.winner_amount ?? item.award_amount;
              const isTpex = item.stock_market === "TPEx";
              const parent = item.parent_listed?.[0];
              const companyKey = item.tax_id || `NAME:${item.company_name}`;
              return (
                <article
                  key={`${item.filename}-${item.tax_id || item.company_name}-${idx}`}
                  className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-4 shadow-sm transition hover:border-[#D97706]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.stock_code && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-bold ${
                              isTpex
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                : "border-[#FFB010] bg-[#FFB010] text-[#2B251A]"
                            }`}
                          >
                            {isTpex ? "上櫃" : "上市"} {item.stock_code}
                            {item.stock_alias ? ` ${item.stock_alias}` : ""}
                          </span>
                        )}
                        {item.listed_match_type && (
                          <span className="rounded-md bg-[#2B251A] px-2 py-0.5 text-xs font-semibold text-[#FFF0CC]">
                            {MATCH_TYPE_LABELS[item.listed_match_type] || item.listed_match_type}
                          </span>
                        )}
                        <span className="rounded-md bg-[#FFF0CC] px-2 py-0.5 font-mono text-xs font-medium text-[#5C5038]">
                          統編 {item.tax_id || "未載明"}
                        </span>
                        {item.category && (
                          <span className="rounded-md bg-[#FFF0CC] px-2 py-0.5 text-xs font-medium text-[#4A3F2B]">
                            {item.category}
                          </span>
                        )}
                        {item.category_raw && item.category_raw !== item.category && (
                          <span className="rounded-md bg-[#FFF9E8] px-2 py-0.5 text-xs text-[#6B5B38] ring-1 ring-[#E6D2A3]">
                            {item.category_raw}
                          </span>
                        )}
                        {item.is_joint_award && (
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                            共同決標（共 {item.winners_count} 家）
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-base font-extrabold text-[#2B251A]">{item.company_name}</span>
                        {item.listed_match_type === "subsidiary" && parent && (
                          <span className="text-xs font-semibold text-[#9A3412]">
                            ↳ 隸屬集團母公司：{parent.name}（{parent.symbol}）
                          </span>
                        )}
                        {item.listed_match_type === "branch" && parent && (
                          <span className="text-xs font-semibold text-[#9A3412]">
                            ↳ 總公司：{parent.name}（{parent.symbol}）
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-bold leading-snug text-[#2B251A]">
                        {item.source_url ? (
                          <a
                            href={item.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-start gap-1 hover:text-[#9A3412] hover:underline"
                          >
                            <span>{item.title || "(無標案名稱)"}</span>
                            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8C7A58]" />
                          </a>
                        ) : (
                          item.title || "(無標案名稱)"
                        )}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5C5038]">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3.5 w-3.5 text-[#8C7A58]" />
                          {item.unit_name || "-"}
                        </span>
                        <span className="font-mono text-[#6B5B38]">
                          案號 {item.job_number || "-"}
                          {item.floor_ratio ? ` · 得標/底價 ${item.floor_ratio}%` : ""}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        {onSelectCompany && (
                          <button
                            type="button"
                            onClick={() => onSelectCompany(companyKey)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DDC58B] bg-[#FFF0CC]/70 px-2.5 py-1 font-semibold text-[#9A3412] hover:bg-[#FFB010]/30"
                          >
                            <Swords className="h-3 w-3" />
                            勝率與對手分析
                          </button>
                        )}
                        {item.network_url && (
                          <a
                            href={item.network_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#DDC58B] bg-[#FFFDF7] px-2.5 py-1 font-semibold text-[#4A3F2B] hover:bg-[#FFF0CC]"
                          >
                            <Network className="h-3 w-3 text-[#9A3412]" />
                            台灣公司關係網
                          </a>
                        )}
                        {item.stock_code && (
                          <a
                            href="https://stockdata.david888.com/"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <TrendingUp className="h-3 w-3" />
                            888 StockQuant ({item.stock_symbol})
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Award Amount Highlight */}
                    <div className="shrink-0 rounded-xl bg-[#FFF0CC]/70 px-4 py-2.5 text-right ring-1 ring-[#FDE68A]">
                      <div className="text-xs font-medium text-[#9A3412]">
                        {item.is_joint_award && !item.winner_amount ? "全案決標總額" : "決標金額"}
                      </div>
                      <div className="text-base font-extrabold text-[#7C2D12]">
                        {displayAmount ? formatCompactMoney(displayAmount) : "未公開"}
                      </div>
                      {displayAmount > 0 && (
                        <div className="font-mono text-xs text-[#6B5B38]">
                          NT$ {formatMoney(displayAmount)}
                        </div>
                      )}
                      {item.is_joint_award && item.winner_amount && item.award_amount && item.winner_amount !== item.award_amount && (
                        <div className="mt-0.5 text-[11px] text-[#6B5B38]">
                          全案 {formatCompactMoney(item.award_amount)}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] px-4 py-3 text-sm">
              <span className="text-[#5C5038]">
                第 {safePage} / {totalPages} 頁（共 {filtered.length.toLocaleString("zh-TW")} 筆）
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-[#E6D2A3] px-3 py-1 font-medium text-[#4A3F2B] hover:bg-[#FFF9E8] disabled:opacity-40"
                >
                  上一頁
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-[#E6D2A3] px-3 py-1 font-medium text-[#4A3F2B] hover:bg-[#FFF9E8] disabled:opacity-40"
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
