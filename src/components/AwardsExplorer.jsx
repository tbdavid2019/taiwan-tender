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
  Eye,
  EyeOff,
  KeyRound,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  Swords,
  TrendingUp,
  X,
} from "lucide-react";
import {
  awardsToCsv,
  buildListedTickerChips,
  fetchRecentAwards,
  filterAwardWinners,
  formatCompactMoney,
  formatDate,
  formatMoney,
} from "../lib/pccData.js";
import { useImeGuard } from "../lib/ime.js";

const PAGE_SIZE = 50;
const TENDER_API_BASE = "https://taiwan-tender.david888.com";
const LS_DEVICE_ID = "taiwan_tender_device_id";
const LS_API_KEY = "taiwan_tender_api_key";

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
    label: "今日／最新決標與上市櫃名單（支援 ?listed=group&market=TWSE&stock_code=2412&min_amount=10000000）",
    url: `${TENDER_API_BASE}/v1/awards/today?listed=group`,
    hint: "回傳最新決標日 stats（含總廠商數、上市櫃家數）、listed_winners_summary 與每筆明細（含 tax_id、stock_code、stock_symbol、award_amount、category_raw、parent_listed）。",
  },
  {
    id: "recent_listed",
    label: "近 14 個決標日上市櫃集團得標明細（支援 ?days=5&match_type=subsidiary）",
    url: `${TENDER_API_BASE}/v1/awards/recent-listed`,
    hint: "匯集近 14 天 TWSE/TPEx 上市櫃主體、分公司與子公司得標記錄，適合股價事件日回測與籌碼聯動。",
  },
  {
    id: "listed_map",
    label: "TWSE/TPEx 8 碼統編與集團子公司對照表",
    url: `${TENDER_API_BASE}/v1/listed-companies`,
    hint: "整合台灣公司網之 8 碼統一編號、股票代號、市場別與集團母子公司關聯。",
  },
];

function getOrCreateDeviceId() {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(LS_DEVICE_ID);
    if (!id || id.length < 8) {
      id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `dev_${crypto.randomUUID()}`
          : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(LS_DEVICE_ID, id);
    }
    return id;
  } catch {
    return "";
  }
}

function readStoredApiKey() {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(LS_API_KEY) || "";
  } catch {
    return "";
  }
}

function maskApiKey(key, tailDots = 22) {
  const s = String(key || "");
  if (!s) return "";
  if (s.length <= 14) return "•".repeat(Math.max(8, s.length));
  return `${s.slice(0, 14)}${"•".repeat(tailDots)}`;
}

export default function AwardsExplorer({
  selectedDate: controlledDate,
  onSelectDate,
  onActiveDayMetaChange,
  onSelectCompany,
  onOpenDateTenders,
}) {
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedDate, setSelectedDate] = useState(controlledDate || "");
  const [listedMode, setListedMode] = useState("listed_group");
  const [matchType, setMatchType] = useState("不限");
  const [category, setCategory] = useState("不限");
  const [keyword, setKeyword] = useState("");
  const [stockCode, setStockCode] = useState("");
  const [sortBy, setSortBy] = useState("amount_desc");
  const [tickerSort, setTickerSort] = useState("amount_desc");
  const [tickerCompact, setTickerCompact] = useState(false);
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState("");
  const [showApiBox, setShowApiBox] = useState(true);
  const [apiKey, setApiKey] = useState(() => readStoredApiKey());
  const [keyInput, setKeyInput] = useState("");
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState(null);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");
  const ime = useImeGuard();

  useEffect(() => {
    if (controlledDate && String(controlledDate) !== String(selectedDate)) {
      setSelectedDate(String(controlledDate));
    }
  }, [controlledDate]);

  const fetchGatewayJson = async (path, options = {}) => {
    const method = String(options.method || "GET").toUpperCase();
    const primaryUrl = `${TENDER_API_BASE}${path}`;
    let shouldFallback = false;
    try {
      const res = await fetch(primaryUrl, options);
      const ctype = (res.headers.get("Content-Type") || "").toLowerCase();
      if (ctype.includes("application/json")) {
        return { res, data: await res.json() };
      }
      // Only fall back on non-JSON 404/405 (e.g. stale GitHub Pages edge before Worker route)
      if (res.status === 404 || res.status === 405) {
        shouldFallback = true;
      } else {
        return { res, data: null };
      }
    } catch (err) {
      // Never replay state-changing POST requests blindly on network/timeout errors
      if (method === "GET") {
        shouldFallback = true;
      } else {
        throw err;
      }
    }
    if (!shouldFallback) {
      throw new Error("API 閘道回應異常");
    }
    const fallbackUrl = `https://tender-api.david888.com${path}`;
    const res = await fetch(fallbackUrl, options);
    const ctype = (res.headers.get("Content-Type") || "").toLowerCase();
    return { res, data: ctype.includes("application/json") ? await res.json() : null };
  };

  const clearStoredApiKey = () => {
    setApiKey("");
    setKeyStatus(null);
    setKeyMessage("");
    try {
      window.localStorage.removeItem(LS_API_KEY);
    } catch {
      // ignore
    }
  };

  const refreshKeyStatus = async (targetKey) => {
    const k = String(targetKey || apiKey || "").trim();
    if (!k) return;
    setKeyLoading(true);
    setKeyMessage("");
    try {
      const { res, data } = await fetchGatewayJson("/v1/keys/me", {
        headers: { Authorization: `Bearer ${k}` },
      });
      if (res.status === 401) {
        clearStoredApiKey();
        setKeyMessage("此 API Key 無效或不存在，請確認金鑰內容或重新領取。");
      } else if (!res.ok) {
        setKeyMessage(data?.message || `查詢額度失敗 (HTTP ${res.status})`);
      } else {
        setKeyStatus(data);
        if (data?.status && data.status !== "active") {
          setKeyMessage(`此 API Key 目前狀態為「${data.status}」，暫時無法呼叫付費／計次端點。`);
        }
      }
    } catch {
      setKeyMessage("無法連線至 API 閘道查詢額度，請稍後重試。");
    } finally {
      setKeyLoading(false);
    }
  };

  const handleApplyManualKey = async (e) => {
    e?.preventDefault?.();
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    let storageWarning = "";
    try {
      window.localStorage.setItem(LS_API_KEY, trimmed);
    } catch {
      storageWarning = "（本瀏覽器限制本機儲存，重整頁面後需重新貼上）";
    }
    setApiKey(trimmed);
    setKeyInput("");
    setShowKeyInput(false);
    setRevealKey(false);
    await refreshKeyStatus(trimmed);
    if (storageWarning) {
      setKeyMessage((prev) => (prev ? `${prev} ${storageWarning}` : `已套用 API Key ${storageWarning}`));
    }
  };

  const handleIssueDeviceKey = async () => {
    const deviceId = getOrCreateDeviceId();
    if (!deviceId) {
      setKeyMessage("瀏覽器限制本機儲存，無法產生裝置識別碼；若已有 Key 可改用下方「貼上既有 Key」。");
      setShowKeyInput(true);
      return;
    }
    setKeyLoading(true);
    setKeyMessage("");
    try {
      const { res, data } = await fetchGatewayJson("/v1/keys/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_id: deviceId }),
      });
      if (!res.ok) {
        setKeyMessage(data?.message || `領取失敗 (HTTP ${res.status})`);
        return;
      }
      let storageWarning = "";
      if (data?.api_key) {
        setApiKey(data.api_key);
        setRevealKey(true);
        setShowKeyInput(false);
        try {
          window.localStorage.setItem(LS_API_KEY, data.api_key);
        } catch {
          storageWarning = " 請務必立即複製保存此 Key（本瀏覽器限制本機儲存，重整後將不會保留）。";
        }
      } else if (data?.already_exists) {
        setShowKeyInput(true);
      }
      setKeyStatus(data);
      setKeyMessage(`${data?.message || ""}${storageWarning}`.trim());
    } catch {
      setKeyMessage("連線 API 閘道失敗，請稍後再試。");
    } finally {
      setKeyLoading(false);
    }
  };

  useEffect(() => {
    if (apiKey) {
      refreshKeyStatus(apiKey);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    fetchRecentAwards()
      .then((data) => {
        if (cancelled) return;
        setPayload(data || null);
        const availDates = (data?.dates || (data?.date ? [data.date] : [])).map(String);
        if (availDates.length > 0) {
          const preferred =
            controlledDate && availDates.includes(String(controlledDate))
              ? String(controlledDate)
              : availDates[0];
          setSelectedDate(preferred);
          onSelectDate?.(preferred);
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
    if (Array.isArray(payload?.dates) && payload.dates.length > 0) return payload.dates.map(String);
    if (payload?.date) return [String(payload.date)];
    return [];
  }, [payload]);

  const activeDate = selectedDate || (dates[0] ? String(dates[0]) : "");
  const isLatestDate = Boolean(activeDate && dates[0] && String(activeDate) === String(dates[0]));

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
    return buildListedTickerChips(dayItems, tickerSort);
  }, [dayItems, tickerSort]);

  useEffect(() => {
    if (!activeDate || !onActiveDayMetaChange) return;
    onActiveDayMetaChange({
      date: activeDate,
      listedCount: dayStats?.listed_group_winners_count ?? listedTickerChips.length,
      isLatest: isLatestDate,
    });
  }, [activeDate, dayStats, listedTickerChips.length, isLatestDate, onActiveDayMetaChange]);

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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyText = (id, text) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedId(id);
        setTimeout(() => setCopiedId((prev) => (prev === id ? "" : prev)), 2000);
      })
      .catch(() => {});
  };

  const handleDateChange = (nextDate) => {
    setSelectedDate(nextDate);
    onSelectDate?.(nextDate);
    setStockCode("");
    setPage(1);
  };

  const handleChipClick = (chip, isActive) => {
    const nextCode = isActive ? "" : chip.code;
    setStockCode(nextCode);
    if (nextCode) {
      const chipRows = dayItems.filter((it) => String(it.stock_code || "") === nextCode);
      const modeCompatible =
        listedMode === "listed_group" ||
        (listedMode === "TWSE" && chip.market === "TWSE") ||
        (listedMode === "TPEx" && chip.market === "TPEx") ||
        (listedMode === "listed_direct" && chipRows.some((it) => it.is_listed));
      if (!modeCompatible) {
        setListedMode("listed_group");
      }
      if (matchType !== "不限" && !chipRows.some((it) => it.listed_match_type === matchType)) {
        setMatchType("不限");
      }
    }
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
              {isLatestDate || !activeDate
                ? "今日決標得標與上市櫃集團追蹤"
                : `${formatDate(activeDate)} 決標得標與上市櫃集團追蹤`}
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
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
              <div className="text-xs text-[#6B5B38]">當日決標標案數</div>
              <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#2B251A]">
                {(dayStats.award_tenders_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-normal text-[#6B5B38]">件</span>
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#6B5B38] sm:text-xs">
                決標總額 <span className="whitespace-nowrap">{formatCompactMoney(dayStats.total_award_amount || 0)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-[#EFE1B8] bg-[#FFF9E8] px-3.5 py-3">
              <div className="text-xs text-[#6B5B38]">得標廠商家數（去重）</div>
              <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#2B251A]">
                {(dayStats.unique_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-normal text-[#6B5B38]">家</span>
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#6B5B38] sm:text-xs">
                共 <span className="whitespace-nowrap">{(dayStats.total_win_records ?? 0).toLocaleString("zh-TW")} 筆</span>得標紀錄
              </div>
            </div>

            <div className="rounded-xl border border-[#FFB010]/60 bg-[#FFF0CC] px-3.5 py-3">
              <div className="text-xs font-semibold text-[#9A3412]">上市櫃本體＋分公司</div>
              <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-[#9A3412]">
                {(dayStats.listed_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-semibold">家</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-snug text-[#7C2D12] sm:text-xs">
                <span className="whitespace-nowrap">主體 {dayStats.listed_direct_winners_count ?? 0} 筆</span>
                <span>·</span>
                <span className="whitespace-nowrap">分公司 {dayStats.listed_branch_winners_count ?? 0} 筆</span>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 px-3.5 py-3">
              <div className="text-xs font-semibold text-emerald-900">含子公司（集團上市櫃）</div>
              <div className="mt-0.5 whitespace-nowrap text-xl font-extrabold text-emerald-800">
                {(dayStats.listed_group_winners_count ?? 0).toLocaleString("zh-TW")}
                <span className="ml-1 text-xs font-semibold">家股票</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-snug text-emerald-800 sm:text-xs">
                <span className="whitespace-nowrap">上市 {dayStats.twse_winners_count ?? 0}</span>
                <span>·</span>
                <span className="whitespace-nowrap">上櫃 {dayStats.tpex_winners_count ?? 0}</span>
                <span>·</span>
                <span className="whitespace-nowrap">子公司 {dayStats.listed_subsidiary_winners_count ?? 0} 筆</span>
              </div>
            </div>
          </div>
        )}

        {/* Listed Company Quick Ticker Chips */}
        {listedTickerChips.length > 0 && (
          <div className="mb-4 rounded-xl border border-[#EFE1B8] bg-[#FFFDF7] p-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#9A3412]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  {formatDate(activeDate)} 上市櫃集團得標速覽（共 {listedTickerChips.length} 檔股票）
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

              <div className="flex flex-wrap items-center gap-2">
                {/* Sort control */}
                <div className="inline-flex items-center rounded-lg border border-[#E6D2A3] bg-[#FFF9E8] p-0.5 text-[11px] font-semibold">
                  {[
                    { id: "amount_desc", label: "金額高→低" },
                    { id: "wins_desc", label: "件數" },
                    { id: "code_asc", label: "股號" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTickerSort(opt.id)}
                      className={`rounded-md px-2 py-0.5 transition ${
                        tickerSort === opt.id
                          ? "bg-[#2B251A] text-[#FFB010]"
                          : "text-[#5C5038] hover:text-[#2B251A]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Amount vs Compact toggle */}
                <div className="inline-flex items-center rounded-lg border border-[#E6D2A3] bg-[#FFF9E8] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setTickerCompact(false)}
                    className={`rounded-md px-2 py-0.5 transition ${
                      !tickerCompact
                        ? "bg-[#FFB010] text-[#2B251A]"
                        : "text-[#5C5038] hover:text-[#2B251A]"
                    }`}
                  >
                    顯示金額
                  </button>
                  <button
                    type="button"
                    onClick={() => setTickerCompact(true)}
                    className={`rounded-md px-2 py-0.5 transition ${
                      tickerCompact
                        ? "bg-[#FFB010] text-[#2B251A]"
                        : "text-[#5C5038] hover:text-[#2B251A]"
                    }`}
                  >
                    精簡模式
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {listedTickerChips.map((chip) => {
                const active = stockCode === chip.code;
                const isTpex = chip.market === "TPEx";
                const amountLabel =
                  chip.exclusiveTotal > 0
                    ? `${formatCompactMoney(chip.exclusiveTotal)}${chip.jointCount > 0 ? ` +${chip.jointCount}合` : ""}`
                    : chip.maxTenderAmount > 0
                      ? `共同 ${formatCompactMoney(chip.maxTenderAmount)}`
                      : "";
                return (
                  <button
                    key={chip.code}
                    type="button"
                    title={
                      chip.exclusiveTotal > 0
                        ? `獨得金額合計 ${formatMoney(chip.exclusiveTotal)} 元（${chip.winCount} 筆）`
                        : chip.maxTenderAmount > 0
                          ? `最大共同決標案總額 ${formatMoney(chip.maxTenderAmount)} 元（${chip.winCount} 筆）`
                          : `${chip.code} ${chip.alias}`
                    }
                    onClick={() => handleChipClick(chip, active)}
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
                    {!tickerCompact && amountLabel && (
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          active
                            ? "text-[#FFE08A]"
                            : isTpex
                              ? "text-emerald-950"
                              : "text-[#6B2109]"
                        }`}
                      >
                        · {amountLabel}
                      </span>
                    )}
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
                setStockCode("");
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
                placeholder="例如：2412、中華電、資安"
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

      {/* Jina-style Device API Key & JSON API Console */}
      <section className="rounded-2xl border border-[#4a3f2d] bg-[#2B251A] p-4 text-[#FFF9E8] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-[#FFB010]" />
            <span className="text-sm font-bold text-[#FFF9E8]">
              JSON API（每裝置 1 組 API Key · 試用期開放，未來認 Key 儲值）
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowApiBox((v) => !v)}
            className="rounded-lg border border-[#5C5038] px-2.5 py-1 text-xs font-medium text-[#E6D2A3] hover:bg-white/10"
          >
            {showApiBox ? "收合 API 控制台" : "展開 API 控制台"}
          </button>
        </div>

        {showApiBox && (
          <div className="mt-3 space-y-3">
            {/* Device API Key Console */}
            <div className="rounded-xl border border-[#5C5038] bg-[#1E1911] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#FFB010]" />
                  <span className="text-xs font-bold text-[#FFF9E8]">本裝置 API Key 與額度</span>
                  {keyStatus?.plan && (
                    <span className="rounded-full border border-[#FFB010]/40 bg-[#FFB010]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FFB010]">
                      {keyStatus.plan === "free_device" ? "裝置試用方案" : keyStatus.plan}
                    </span>
                  )}
                  {keyStatus?.status && keyStatus.status !== "active" && (
                    <span className="rounded-full border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-200">
                      已停用 ({keyStatus.status})
                    </span>
                  )}
                </div>

                {!apiKey ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={keyLoading}
                      onClick={handleIssueDeviceKey}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFB010] px-3 py-1.5 text-xs font-bold text-[#2B251A] shadow-sm transition hover:bg-[#ffc13d] disabled:opacity-60"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {keyLoading ? "核發中..." : "領取本裝置 API Key（含 1,000 次試用額度）"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKeyInput((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#5C5038] bg-[#2B251A] px-2.5 py-1.5 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425]"
                    >
                      {showKeyInput ? "取消貼上" : "貼上既有 Key"}
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRevealKey((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-1 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425]"
                    >
                      {revealKey ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      {revealKey ? "隱藏" : "顯示"}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText("api_key", apiKey)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-1 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425]"
                    >
                      {copiedId === "api_key" ? (
                        <Check className="h-3 w-3 text-[#FFB010]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedId === "api_key" ? "已複製 Key" : "複製 Key"}
                    </button>
                    <button
                      type="button"
                      disabled={keyLoading}
                      onClick={() => refreshKeyStatus(apiKey)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-1 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425] disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3 w-3 ${keyLoading ? "animate-spin" : ""}`} />
                      更新餘額
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKeyInput((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-1 text-xs font-medium text-[#E6D2A3] hover:bg-[#3d3425]"
                    >
                      更換 Key
                    </button>
                    <button
                      type="button"
                      onClick={clearStoredApiKey}
                      title="清除本機保存的 Key"
                      className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-1 text-xs font-medium text-[#E6D2A3] hover:bg-rose-950/60 hover:text-rose-200"
                    >
                      <X className="h-3 w-3" />
                      清除
                    </button>
                  </div>
                )}
              </div>

              {(apiKey || keyStatus) && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#4a3f2d] bg-[#14100b] px-3 py-2">
                  <code className="overflow-x-auto font-mono text-xs text-[#FFB010] select-all">
                    {apiKey
                      ? revealKey
                        ? apiKey
                        : maskApiKey(apiKey, 22)
                      : keyStatus?.key_prefix || "已領取過（請貼上原保存的 Key）"}
                  </code>
                  {keyStatus && (
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#E6D2A3]">
                      <span className="rounded bg-[#2B251A] px-2 py-0.5">
                        剩餘額度{" "}
                        <strong className="text-[#FFF9E8]">
                          {Number(keyStatus.credits_balance ?? 0).toLocaleString("zh-TW")}
                        </strong>{" "}
                        次
                      </span>
                      <span className="rounded bg-[#2B251A] px-2 py-0.5">
                        今日剩餘{" "}
                        <strong className="text-[#FFF9E8]">
                          {Number(keyStatus.daily_remaining ?? 0).toLocaleString("zh-TW")}
                        </strong>{" "}
                        / {Number(keyStatus.daily_limit ?? 200).toLocaleString("zh-TW")}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {showKeyInput && (
                <form
                  onSubmit={handleApplyManualKey}
                  className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-[#5C5038] bg-[#14100b] p-2"
                >
                  <input
                    type="text"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    onCompositionStart={ime.onCompositionStart}
                    onCompositionEnd={ime.onCompositionEnd}
                    onKeyDown={ime.onKeyDown}
                    placeholder="貼上既有的 tt_live_... API Key"
                    className="min-w-0 flex-1 rounded-md border border-[#4a3f2d] bg-[#1E1911] px-2.5 py-1.5 font-mono text-xs text-[#FFF9E8] placeholder:text-[#8C7A58] focus:border-[#FFB010] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!keyInput.trim() || keyLoading}
                    className="rounded-md bg-[#FFB010] px-3 py-1.5 text-xs font-bold text-[#2B251A] hover:bg-[#ffc13d] disabled:opacity-50"
                  >
                    套用並驗證
                  </button>
                </form>
              )}

              {keyMessage && (
                <p className="mt-2 rounded-lg border border-[#FFB010]/30 bg-[#FFB010]/10 px-2.5 py-1.5 text-xs text-[#FFE5A3]">
                  {keyMessage}
                </p>
              )}

              <p className="mt-2 text-xs leading-relaxed text-[#E6D2A3]">
                目前試用期未帶 Key 每 IP 每日限 30 次；領取本裝置專屬 Key 享 1,000 次試用額度（每日上限 200
                次）。請求請帶入{" "}
                <code className="rounded bg-[#2B251A] px-1 py-0.5 font-mono text-[11px] text-[#FFB010]">
                  Authorization: Bearer &lt;API_KEY&gt;
                </code>
                ，未來額度用畢可直接針對同一組 Key 儲值續用，無須修改既有串接程式。
              </p>
            </div>

            {/* Endpoint cards */}
            <div className="space-y-2.5">
              {API_ENDPOINTS.map((ep) => {
                const tokenForCopy = apiKey || "YOUR_API_KEY";
                const tokenForDisplay = apiKey
                  ? revealKey
                    ? apiKey
                    : maskApiKey(apiKey, 8)
                  : "YOUR_API_KEY";
                const curlCopy = `curl -s -H "Authorization: Bearer ${tokenForCopy}" "${ep.url}"`;
                const curlDisplay = `curl -s -H "Authorization: Bearer ${tokenForDisplay}" "${ep.url}"`;
                return (
                  <div key={ep.id} className="rounded-xl border border-[#4a3f2d] bg-[#1E1911] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#FFB010]">{ep.label}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyText(`curl_${ep.id}`, curlCopy)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-0.5 text-xs font-medium text-[#FFF0CC] hover:bg-[#3d3425]"
                        >
                          {copiedId === `curl_${ep.id}` ? (
                            <Check className="h-3 w-3 text-[#FFB010]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedId === `curl_${ep.id}` ? "已複製 curl" : "複製 curl"}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(ep.id, ep.url)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#5C5038] bg-[#2B251A] px-2 py-0.5 text-xs font-medium text-[#E6D2A3] hover:bg-[#3d3425]"
                        >
                          {copiedId === ep.id ? (
                            <Check className="h-3 w-3 text-[#FFB010]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedId === ep.id ? "已複製網址" : "複製網址"}
                        </button>
                      </div>
                    </div>
                    <div className="mt-1.5 overflow-x-auto rounded bg-[#14100b] px-2.5 py-1.5 font-mono text-xs text-[#FFF9E8] select-all">
                      {curlDisplay}
                    </div>
                    <p className="mt-1.5 text-xs text-[#E6D2A3]">{ep.hint}</p>
                  </div>
                );
              })}
            </div>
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
              const companyKey = /^\d{8}$/.test(String(item.tax_id || ""))
                ? String(item.tax_id)
                : `NAME:${item.company_name}`;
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
                            {item.winner_amount != null
                              ? `複數／分項決標（共 ${item.winners_count} 家）`
                              : `共同決標（共 ${item.winners_count} 家 · 未分拆）`}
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
                          {item.floor_ratio != null ? ` · 得標/底價 ${item.floor_ratio}%` : ""}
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
                        {item.is_joint_award
                          ? item.winner_amount != null
                            ? "本廠得標金額"
                            : "全案決標總額（未分拆）"
                          : "決標金額"}
                      </div>
                      <div className="text-base font-extrabold text-[#7C2D12]">
                        {displayAmount != null ? formatCompactMoney(displayAmount) : "未公開"}
                      </div>
                      {displayAmount != null && displayAmount > 0 && (
                        <div className="font-mono text-xs text-[#6B5B38]">
                          NT$ {formatMoney(displayAmount)}
                        </div>
                      )}
                      {item.is_joint_award &&
                        item.winner_amount != null &&
                        item.award_amount != null &&
                        item.winner_amount !== item.award_amount && (
                          <div className="mt-0.5 text-[11px] text-[#6B5B38]">
                            全案總額 {formatCompactMoney(item.award_amount)}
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
