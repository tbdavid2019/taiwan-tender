import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Building2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Network,
  Percent,
  Search,
  ShieldAlert,
  Swords,
  Target,
  TrendingUp,
} from "lucide-react";
import {
  computeCompanyAgeYears,
  computeYearWindowStats,
  fetchCompanyProfile,
  fetchCompanyRegistration,
  fetchSearchIndex,
  formatCompactMoney,
  formatDate,
  formatMoney,
  normalizeTaxId,
  shardForCompanyKey,
} from "../lib/pccData.js";
import { useImeGuard } from "../lib/ime.js";

const YEAR_WINDOWS = [
  { label: "全部累積", years: null },
  { label: "近 1 年", years: 1 },
  { label: "近 3 年", years: 3 },
  { label: "近 5 年", years: 5 },
];

const PROFILE_TABS = [
  { id: "rivals", label: "同場競標對手與輸贏" },
  { id: "losses", label: "近期未得標明細" },
  { id: "wins", label: "近期得標與底價落點" },
  { id: "agencies", label: "主要客戶機關" },
];

function companyNetworkUrl(companyId, companyName) {
  const target = companyName || companyId || "";
  if (!target) return "https://taiwan-company-network.david888.com/";
  return `https://taiwan-company-network.david888.com/graph?company=${encodeURIComponent(target)}`;
}

function outcomeBadge(outcome) {
  if (outcome === "win") {
    return (
      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
        我方得標
      </span>
    );
  }
  if (outcome === "loss") {
    return (
      <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
        對手得標
      </span>
    );
  }
  return (
    <span className="rounded-md bg-[#FFF0CC] px-2 py-0.5 text-xs font-medium text-[#5C5038]">
      雙方皆未得標
    </span>
  );
}

export default function CompetitiveIntel({
  intelSummary,
  selectedCompanyKey,
  selectedCompanyShard,
  onSelectCompany,
}) {
  const [searchIndex, setSearchIndex] = useState([]);
  const [indexLoading, setIndexLoading] = useState(true);
  const [indexError, setIndexError] = useState("");
  const [query, setQuery] = useState("");
  const ime = useImeGuard();
  const [minTendersOnly, setMinTendersOnly] = useState(true);
  const [sortBy, setSortBy] = useState("t"); // t | r | a

  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [registration, setRegistration] = useState(null);
  const [registrationLoading, setRegistrationLoading] = useState(false);
  const [yearWindow, setYearWindow] = useState(null);
  const [activeSection, setActiveSection] = useState("rivals");
  const [expandedRivalKey, setExpandedRivalKey] = useState(null);

  const selectedTaxCandidate =
    selectedCompanyKey && !String(selectedCompanyKey).startsWith("NAME:") && /^\d{1,8}$/.test(String(selectedCompanyKey).trim())
      ? normalizeTaxId(selectedCompanyKey)
      : null;
  const targetTaxId = selectedTaxCandidate || normalizeTaxId(profile?.id);
  const activeRegistration = registration && registration.taxId === targetTaxId ? registration : null;

  useEffect(() => {
    if (!targetTaxId) {
      setRegistration(null);
      setRegistrationLoading(false);
      return;
    }
    let cancelled = false;
    setRegistration(null);
    setRegistrationLoading(true);
    fetchCompanyRegistration(targetTaxId)
      .then((reg) => {
        if (!cancelled) setRegistration(reg);
      })
      .catch(() => {
        if (!cancelled) setRegistration(null);
      })
      .finally(() => {
        if (!cancelled) setRegistrationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetTaxId]);

  useEffect(() => {
    let cancelled = false;
    setIndexLoading(true);
    fetchSearchIndex()
      .then((rows) => {
        if (cancelled) return;
        setSearchIndex(Array.isArray(rows) ? rows : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setIndexError(err?.message || "無法載入廠商搜尋索引");
      })
      .finally(() => {
        if (!cancelled) setIndexLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedCompanyKey) {
      setProfile(null);
      setProfileError("");
      return;
    }
    let cancelled = false;
    setProfile(null);
    setProfileLoading(true);
    setProfileError("");
    setExpandedRivalKey(null);
    const keyStr = String(selectedCompanyKey);
    const shard = selectedCompanyShard || shardForCompanyKey(keyStr);

    fetchCompanyProfile(keyStr, shard)
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setProfile(null);
          setProfileError(`在索引中找不到廠商「${keyStr}」的競爭情報資料。`);
        } else {
          setProfile(data);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setProfileError(err?.message || "無法載入廠商詳細情報");
        setProfile(null);
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCompanyKey, selectedCompanyShard]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = searchIndex;
    if (minTendersOnly) {
      list = list.filter((item) => (item.t || 0) >= 2);
    }
    if (q) {
      list = list.filter(
        (item) =>
          String(item.n || "").toLowerCase().includes(q) ||
          String(item.id || "").toLowerCase().includes(q) ||
          String(item.k || "").toLowerCase().includes(q),
      );
    }

    const sorted = [...list].sort((a, b) => {
      if (sortBy === "r") return (b.r || 0) - (a.r || 0) || (b.t || 0) - (a.t || 0);
      if (sortBy === "a") return (b.a || 0) - (a.a || 0);
      return (b.t || 0) - (a.t || 0) || (b.w || 0) - (a.w || 0);
    });
    return sorted.slice(0, 60);
  }, [searchIndex, query, minTendersOnly, sortBy]);

  const datasetRefYear = useMemo(() => {
    const y = Number(String(intelSummary?.date_range?.to || "").slice(0, 4));
    return Number.isFinite(y) && y >= 2000 ? y : new Date().getFullYear();
  }, [intelSummary]);

  const windowedStats = useMemo(() => {
    if (!profile) return null;
    if (!yearWindow) {
      return {
        award_tenders: profile.stats?.award_tenders ?? 0,
        wins: profile.stats?.wins ?? 0,
        losses: profile.stats?.losses ?? 0,
        win_rate: profile.stats?.win_rate ?? 0,
        total_award_amount: profile.stats?.total_award_amount ?? 0,
      };
    }
    return computeYearWindowStats(profile, yearWindow, datasetRefYear);
  }, [profile, yearWindow, datasetRefYear]);

  const floorSamples = profile?.floor_samples || [];
  const topAgencies = profile?.top_agencies || [];
  const rivals = profile?.rivals || [];
  const recentWins = profile?.recent_wins || [];
  const recentLosses = profile?.recent_losses || [];

  return (
    <div className="space-y-5">
      {/* Search & Leaderboard Panel */}
      <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[#2B251A]">
              <Swords className="h-5 w-5 text-[#B45309]" />
              廠商勝率查詢與同場競標排行榜
            </h2>
            <p className="mt-0.5 text-xs text-[#6B5B38]">
              收錄 {intelSummary?.total_companies?.toLocaleString("zh-TW") || searchIndex.length.toLocaleString("zh-TW")}{" "}
              家參與廠商、
              {(intelSummary?.competitive_award_tenders ?? intelSummary?.total_competitive_awards)?.toLocaleString("zh-TW") || "-"} 筆已去重決標案件（按 8 碼統編分片儲存）。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E6D2A3] px-2.5 py-1.5 text-xs text-[#4A3F2B]">
              <input
                type="checkbox"
                checked={minTendersOnly}
                onChange={(e) => setMinTendersOnly(e.target.checked)}
                className="rounded border-[#DDC58B] text-[#B45309]"
              />
              僅顯示投標 2 案以上
            </label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="rounded-lg border border-[#E6D2A3] bg-[#FFFEFA] px-2.5 py-1.5 text-xs font-medium text-[#4A3F2B]"
            >
              <option value="t">依參與標案數排序</option>
              <option value="a">依累計得標金額排序</option>
              <option value="r">依得標率排序</option>
            </select>
          </div>
        </div>

        <div className="relative mt-3 flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8C7A58]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => {
                ime.handleEnterKeyDown(e, () => {
                  if (/^\d{8}$/.test(query.trim())) {
                    onSelectCompany(query.trim());
                  }
                });
              }}
              placeholder="輸入公司名稱或 8 碼統一編號，例如：中華電信、30922431..."
              className="w-full rounded-xl border border-[#DDC58B] py-2.5 pl-9 pr-4 text-sm text-[#2B251A] placeholder:text-[#8C7A58] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-[#FFB010]/30"
            />
          </div>
          {/^\d{8}$/.test(query.trim()) && (
            <button
              type="button"
              onClick={() => onSelectCompany(query.trim())}
              className="shrink-0 rounded-xl border border-[#6B5B38]/40 bg-[#FFB010] px-4 py-2 text-xs font-bold text-[#2B251A] shadow-sm hover:bg-[#F2A600]"
            >
              直接查統編 {query.trim()}
            </button>
          )}
        </div>

        {indexError && (
          <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{indexError}</div>
        )}

        {/* Quick pick chips / compact table */}
        <div className="mt-4 max-h-72 overflow-y-auto rounded-xl border border-[#E6D2A3]">
          {indexLoading ? (
            <div className="p-6 text-center text-xs text-[#6B5B38]">載入廠商索引中...</div>
          ) : filteredList.length === 0 ? (
            <div className="space-y-2.5 p-6 text-center text-xs text-[#6B5B38]">
              <div>找不到符合「{query}」的廠商（目前決標索引區間：
                {intelSummary?.date_range?.from ? formatDate(intelSummary.date_range.from) : "近期"} ～{" "}
                {intelSummary?.date_range?.to ? formatDate(intelSummary.date_range.to) : "最新"}）
              </div>
              {/^\d{8}$/.test(query.trim()) && (
                <button
                  type="button"
                  onClick={() => onSelectCompany(query.trim())}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFF0CC] px-3 py-1.5 text-xs font-semibold text-[#9A3412] ring-1 ring-[#DDC58B] hover:bg-[#FDE68A]"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  以統編 {query.trim()} 查詢公司登記與標案紀錄
                </button>
              )}
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#FFF9E8] text-[#6B5B38]">
                <tr className="border-b border-[#E6D2A3]">
                  <th className="px-3 py-2 font-semibold">廠商名稱</th>
                  <th className="px-3 py-2 font-semibold">統編</th>
                  <th className="px-3 py-2 text-right font-semibold">決標參與</th>
                  <th className="px-3 py-2 text-right font-semibold">勝 / 敗</th>
                  <th className="px-3 py-2 text-right font-semibold">得標率</th>
                  <th className="px-3 py-2 text-right font-semibold">單一投標率</th>
                  <th className="px-3 py-2 text-right font-semibold">累計得標金額</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredList.map((item) => {
                  const keyStr = String(item.k);
                  const active = String(selectedCompanyKey) === keyStr;
                  return (
                    <tr
                      key={keyStr}
                      onClick={() => onSelectCompany(keyStr, item.s)}
                      className={`cursor-pointer transition ${
                        active ? "bg-[#FFF0CC]/80" : "hover:bg-[#FFF9E8]"
                      }`}
                    >
                      <td className="px-3 py-2 font-semibold text-[#2B251A]">{item.n}</td>
                      <td className="px-3 py-2 font-mono text-[#6B5B38]">{item.id || "-"}</td>
                      <td className="px-3 py-2 text-right font-mono">{item.t}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        <span className="text-emerald-700">{item.w}</span>
                        <span className="text-[#8C7A58]"> / </span>
                        <span className="text-rose-600">{item.l}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-[#9A3412]">{item.r}%</td>
                      <td className="px-3 py-2 text-right font-mono text-[#5C5038]">{item.sb}%</td>
                      <td className="px-3 py-2 text-right font-mono text-[#2B251A]">
                        {formatCompactMoney(item.a)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Selected Company Competitive Intelligence */}
      {profileLoading && (
        <div className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-10 text-center text-sm text-[#6B5B38]">
          載入廠商分片情報中...
        </div>
      )}

      {!profileLoading && profileError && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <div className="font-semibold">
              {activeRegistration
                ? `「${activeRegistration.name}」（統編 ${activeRegistration.taxId}）於目前標案統計區間內尚無直接投標／決標紀錄`
                : profileError}
            </div>
            <p className="mt-1 text-xs text-amber-800/90">
              目前標案統計區間為{" "}
              <span className="font-mono font-semibold">
                {intelSummary?.date_range?.from ? formatDate(intelSummary.date_range.from) : "近期"}
              </span>{" "}
              ～{" "}
              <span className="font-mono font-semibold">
                {intelSummary?.date_range?.to ? formatDate(intelSummary.date_range.to) : "最新"}
              </span>
              {intelSummary?.date_range?.total_dates ? `（共 ${intelSummary.date_range.total_dates} 天）` : ""}
              ；部分廠商亦可能由經銷商投標而未直接列於決標名單。
            </p>
          </div>

          {registrationLoading && (
            <div className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-6 text-center text-xs text-[#6B5B38]">
              正在查詢經濟部／財政部公司登記與稅籍檔案…
            </div>
          )}

          {activeRegistration && (
            <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-extrabold text-[#2B251A]">{activeRegistration.name}</h2>
                    <span className="rounded-lg bg-[#2B251A] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#FFFDF7]">
                      統編 {activeRegistration.taxId}
                    </span>
                    {activeRegistration.status && (
                      <span
                        className={`rounded-lg px-2 py-0.5 text-xs font-semibold ring-1 ${
                          /解散|廢止|撤銷|歇業|停業/.test(activeRegistration.status)
                            ? "bg-rose-50 text-rose-700 ring-rose-200"
                            : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                        }`}
                      >
                        {activeRegistration.status}
                      </span>
                    )}
                    {activeRegistration.org_type && (
                      <span className="rounded-lg bg-[#FFF0CC] px-2 py-0.5 text-xs text-[#4A3F2B]">
                        {activeRegistration.org_type}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5C5038]">
                    {activeRegistration.founded && (
                      <span>
                        核准設立：{activeRegistration.founded}
                        {computeCompanyAgeYears(activeRegistration.founded) !== null
                          ? `（成立 ${computeCompanyAgeYears(activeRegistration.founded)} 年）`
                          : ""}
                      </span>
                    )}
                    {activeRegistration.updated && <span>最後核准變更：{activeRegistration.updated}</span>}
                    {activeRegistration.authority && <span>登記機關：{activeRegistration.authority}</span>}
                    {activeRegistration.rep && <span>代表人：{activeRegistration.rep}</span>}
                  </div>
                  {activeRegistration.addr && (
                    <div className="mt-1 text-xs text-[#6B5B38]">地址：{activeRegistration.addr}</div>
                  )}
                </div>

                <a
                  href={companyNetworkUrl(activeRegistration.taxId, activeRegistration.name)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDC58B] bg-[#FFF0CC] px-3 py-1.5 text-xs font-semibold text-[#9A3412] hover:bg-[#FDE68A]"
                >
                  <Network className="h-3.5 w-3.5" />
                  公司關係圖
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[#E6D2A3] bg-[#FFF5DC] p-3.5">
                  <div className="text-xs font-semibold text-[#6B5B38]">資本總額</div>
                  <div className="mt-1 text-lg font-bold text-[#2B251A]">
                    {activeRegistration.capital ? formatCompactMoney(activeRegistration.capital) : "未公開"}
                  </div>
                  {activeRegistration.capital ? (
                    <div className="font-mono text-xs text-[#6B5B38]">
                      NT$ {formatMoney(activeRegistration.capital)}
                    </div>
                  ) : null}
                </div>
                <div className="rounded-xl border border-[#E6D2A3] bg-[#FFF5DC] p-3.5">
                  <div className="text-xs font-semibold text-[#6B5B38]">實收資本額</div>
                  <div className="mt-1 text-lg font-bold text-[#2B251A]">
                    {activeRegistration.paid_in_capital ? formatCompactMoney(activeRegistration.paid_in_capital) : "-"}
                  </div>
                  {activeRegistration.paid_in_capital ? (
                    <div className="font-mono text-xs text-[#6B5B38]">
                      NT$ {formatMoney(activeRegistration.paid_in_capital)}
                    </div>
                  ) : null}
                </div>
                <div className="rounded-xl border border-[#E6D2A3] bg-[#FFF5DC] p-3.5">
                  <div className="text-xs font-semibold text-[#6B5B38]">統一發票使用註記</div>
                  <div className="mt-1 text-lg font-bold text-[#2B251A]">
                    {activeRegistration.use_invoice === true ? "使用統一發票" : activeRegistration.use_invoice === false ? "免用統一發票" : "-"}
                  </div>
                </div>
              </div>

              {Array.isArray(activeRegistration.tax_industries) && activeRegistration.tax_industries.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-[#6B5B38]">財政部稅籍營業項目</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeRegistration.tax_industries.map((item, idx) => (
                      <span
                        key={`${item}-${idx}`}
                        className="rounded-lg border border-[#E6D2A3] bg-[#FFF9E8] px-2.5 py-1 text-xs text-[#4A3F2B]"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(activeRegistration.directors) && activeRegistration.directors.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-[#6B5B38]">
                    主要董監事（{activeRegistration.directors.length} 位）
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {activeRegistration.directors.slice(0, 8).map((d, idx) => (
                      <div
                        key={`${d.name || idx}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-[#E6D2A3] bg-[#FFF5DC]/80 px-3 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-[#2B251A]">
                          {d.title ? `${d.title} ` : ""}
                          {d.name}
                        </span>
                        {d.shares !== undefined && d.shares !== null && (
                          <span className="ml-2 shrink-0 font-mono text-[#6B5B38]">
                            {Number(d.shares).toLocaleString("zh-TW")} 股
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {!profileLoading && profile && (
        <div className="space-y-5">
          {/* Company Header + Year Selector */}
          <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-extrabold text-[#2B251A]">{profile.name}</h2>
                  {profile.id ? (
                    <span className="rounded-lg bg-[#2B251A] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#FFFDF7]">
                      統編 {profile.id}
                    </span>
                  ) : (
                    <span className="rounded-lg bg-[#FDE6A8] px-2.5 py-0.5 text-xs text-[#4A3F2B]">
                      無統編廠商（以名稱識別）
                    </span>
                  )}
                  <span className="rounded-lg bg-[#FFF0CC] px-2 py-0.5 font-mono text-xs text-[#9A3412]">
                    Shard #{profile.shard}
                  </span>
                  {activeRegistration?.status && (
                    <span
                      className={`rounded-lg px-2 py-0.5 text-xs font-semibold ring-1 ${
                        /解散|廢止|撤銷|歇業|停業/.test(activeRegistration.status)
                          ? "bg-rose-50 text-rose-700 ring-rose-200"
                          : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                      }`}
                    >
                      {activeRegistration.status}
                    </span>
                  )}
                  {(() => {
                    const ageYears = computeCompanyAgeYears(activeRegistration?.founded);
                    if (ageYears === null || ageYears >= 1) return null;
                    return (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                        <AlertTriangle className="h-3 w-3" />
                        新設未滿 1 年 ({ageYears} 年)
                      </span>
                    );
                  })()}
                </div>
                {activeRegistration && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5C5038]">
                    {activeRegistration.founded && (
                      <span>
                        設立：{activeRegistration.founded}
                        {computeCompanyAgeYears(activeRegistration.founded) !== null
                          ? `（成立 ${computeCompanyAgeYears(activeRegistration.founded)} 年）`
                          : ""}
                      </span>
                    )}
                    {activeRegistration.capital ? (
                      <span>
                        登記資本：NT$ {formatMoney(activeRegistration.capital)}
                      </span>
                    ) : null}
                    {activeRegistration.rep && <span>代表人：{activeRegistration.rep}</span>}
                    {Array.isArray(activeRegistration.tax_industries) && activeRegistration.tax_industries.length > 0 && (
                      <span className="text-[#6B5B38]">
                        稅籍營業：{activeRegistration.tax_industries.slice(0, 2).join("、")}
                      </span>
                    )}
                  </div>
                )}
                <p className="mt-1 text-xs text-[#6B5B38]">
                  含同場競標對手 {rivals.length} 家 · 主要服務機關 {topAgencies.length} 個 ·{" "}
                  註：政府採購網不公開未得標廠商報價金額，故「差多少」僅於公開決標與底價時比對底價落點，未得標案件可檢視得標對手、原因及評選分數。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {YEAR_WINDOWS.map((w) => (
                  <button
                    key={w.label}
                    type="button"
                    onClick={() => setYearWindow(w.years)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      yearWindow === w.years
                        ? "border border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                        : "border border-[#E6D2A3] bg-[#FFFEFA] text-[#5C5038] hover:bg-[#FFF9E8]"
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
                <a
                  href={companyNetworkUrl(profile.id, profile.name)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDC58B] bg-[#FFF0CC] px-3 py-1.5 text-xs font-semibold text-[#9A3412] hover:bg-[#FDE68A]"
                >
                  <Network className="h-3.5 w-3.5" />
                  公司關係圖
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            {/* 4 KPI Cards */}
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E6D2A3] bg-gradient-to-br from-[#FFF0CC] to-[#FFFEFA] p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-[#9A3412]">
                  <span>決標勝率</span>
                  <Percent className="h-4 w-4" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-[#2B251A]">
                  {windowedStats?.win_rate ?? 0}%
                </div>
                <div className="mt-1 text-xs text-[#5C5038]">
                  得標 {windowedStats?.wins ?? 0} 次 · 未得標 {windowedStats?.losses ?? 0} 次（共{" "}
                  {windowedStats?.award_tenders ?? 0} 案）
                </div>
              </div>

              <div className="rounded-xl border border-[#E6D2A3] bg-gradient-to-br from-[#FEF3C7] to-[#FFFEFA] p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
                  <span>單一投標率（全期）</span>
                  <Target className="h-4 w-4" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-[#2B251A]">
                  {profile.stats?.single_bid_rate ?? 0}%
                </div>
                <div className="mt-1 text-xs text-[#5C5038]">
                  共 {profile.stats?.single_bid_count ?? 0} 案為唯一投標廠商
                </div>
              </div>

              <div className="rounded-xl border border-[#E6D2A3] bg-gradient-to-br from-[#ECFDF5] to-[#FFFEFA] p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
                  <span>累計得標金額</span>
                  <Award className="h-4 w-4" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-[#2B251A]">
                  {formatCompactMoney(windowedStats?.total_award_amount ?? 0)}
                </div>
                <div className="mt-1 font-mono text-xs text-[#6B5B38]">
                  NT$ {formatMoney(windowedStats?.total_award_amount ?? 0)}
                </div>
              </div>

              <div className="rounded-xl border border-[#E6D2A3] bg-gradient-to-br from-[#FFEDD5] to-[#FFFEFA] p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-[#9A3412]">
                  <span>得標平均底價落點（全期）</span>
                  <TrendingUp className="h-4 w-4" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold text-[#2B251A]">
                  {profile.stats?.floor_ratio_avg ? `${profile.stats.floor_ratio_avg}%` : "無底價樣本"}
                </div>
                <div className="mt-1 text-xs text-[#5C5038]">
                  {profile.stats?.floor_ratio_count
                    ? `區間 ${profile.stats.floor_ratio_min}% ~ ${profile.stats.floor_ratio_max}%（${profile.stats.floor_ratio_count} 案）`
                    : "所屬案件多未公開底價或不訂底價"}
                </div>
              </div>
            </div>
          </section>

          {/* Sub-navigation inside Profile */}
          <div className="flex flex-wrap gap-2">
            {PROFILE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveSection(t.id)}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeSection === t.id
                    ? "bg-[#2B251A] text-[#FFFDF7] shadow-sm"
                    : "border border-[#E6D2A3] bg-[#FFFEFA] text-[#4A3F2B] hover:bg-[#FFF9E8]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* 1. Rivals & Direct Head-to-Head Matrix */}
          {activeSection === "rivals" && (
            <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
              <h3 className="mb-1 text-sm font-bold text-[#2B251A]">
                同場競標對手榜（點擊展開逐案交手與「在哪些機關輸給誰」）
              </h3>
              <p className="mb-4 text-xs text-[#6B5B38]">
                顯示同場投標過的所有競爭對手，包含雙方在各機關的對戰紀錄與公開評選分數/未得標原因。
              </p>
              {rivals.length === 0 ? (
                <div className="rounded-xl bg-[#FFF9E8] p-6 text-center text-xs text-[#6B5B38]">
                  尚無同場競標對手紀錄（目前資料期間該公司均為單一投標或僅公告單一得標者）。
                </div>
              ) : (
                <div className="space-y-2.5">
                  {rivals.map((rival) => {
                    const rKey = String(rival.key);
                    const isOpen = expandedRivalKey === rKey;
                    return (
                      <div key={rKey} className="overflow-hidden rounded-xl border border-[#E6D2A3]">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FFF5DC] px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedRivalKey(isOpen ? null : rKey)}
                            className="flex items-center gap-2 text-left font-bold text-[#2B251A] hover:text-[#9A3412]"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4 text-[#6B5B38]" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-[#6B5B38]" />
                            )}
                            <span>{rival.name}</span>
                            {rival.id && (
                              <span className="font-mono text-xs font-normal text-[#6B5B38]">
                                ({rival.id})
                              </span>
                            )}
                          </button>

                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <span className="font-mono text-[#5C5038]">交手 {rival.encounters} 次</span>
                            <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono font-semibold text-emerald-700">
                              我勝 {rival.my_wins}
                            </span>
                            <span className="rounded-md bg-rose-50 px-2 py-0.5 font-mono font-semibold text-rose-700">
                              對手勝 {rival.their_wins}
                            </span>
                            {rival.both_lost > 0 && (
                              <span className="rounded-md bg-[#FFF0CC] px-2 py-0.5 font-mono text-[#5C5038]">
                                皆負 {rival.both_lost}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectCompany(rKey, shardForCompanyKey(rKey))}
                              className="rounded-lg border border-[#DDC58B] bg-[#FFFEFA] px-2.5 py-1 text-xs font-semibold text-[#9A3412] hover:bg-[#FFF0CC]"
                            >
                              切換看對手檔案
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="space-y-4 border-t border-[#E6D2A3] bg-[#FFFEFA] p-4">
                            {/* Agency breakdown with this rival */}
                            {Array.isArray(rival.agencies) && rival.agencies.length > 0 && (
                              <div>
                                <div className="mb-2 text-xs font-semibold text-[#5C5038]">
                                  對戰機關分布（在哪些機關輸給／贏過 {rival.name}）
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {rival.agencies.map((ag) => (
                                    <div
                                      key={ag.unit_id || ag.unit_name}
                                      className="rounded-lg border border-[#E6D2A3] bg-[#FFF9E8] px-3 py-1.5 text-xs"
                                    >
                                      <span className="font-semibold text-[#2B251A]">{ag.unit_name}</span>
                                      <span className="ml-2 font-mono text-emerald-700">我勝 {ag.my_wins}</span>
                                      <span className="ml-1.5 font-mono text-rose-700">對手勝 {ag.their_wins}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Case by case */}
                            <div>
                              <div className="mb-2 text-xs font-semibold text-[#5C5038]">
                                逐案交手明細
                              </div>
                              <div className="space-y-2">
                                {(rival.cases || []).map((c, idx) => (
                                  <div
                                    key={`${c.unit_id}-${c.job_number}-${idx}`}
                                    className="rounded-lg border border-[#E6D2A3] p-3 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {outcomeBadge(c.outcome)}
                                        <span className="font-mono text-[#6B5B38]">{formatDate(c.date)}</span>
                                        <span className="text-[#5C5038]">{c.unit_name}</span>
                                        {c.award_method && (
                                          <span className="rounded bg-[#FFF0CC] px-1.5 py-0.5 text-[#9A3412]">
                                            {c.award_method}
                                          </span>
                                        )}
                                      </div>
                                      <div className="font-mono text-[#5C5038]">
                                        預算 {formatMoney(c.budget_amount)} · 底價 {formatMoney(c.bottom_price)} ·
                                        決標 <strong className="text-[#2B251A]">{formatMoney(c.award_amount)}</strong>
                                      </div>
                                    </div>
                                    <div className="mt-1.5 font-semibold text-[#2B251A]">
                                      {c.source_url ? (
                                        <a
                                          href={c.source_url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 hover:text-[#9A3412] hover:underline"
                                        >
                                          {c.title}
                                          <ExternalLink className="h-3 w-3" />
                                        </a>
                                      ) : (
                                        c.title
                                      )}
                                    </div>
                                    {(c.my_reason || c.my_score != null || c.their_score != null) && (
                                      <div className="mt-1.5 flex flex-wrap gap-3 rounded bg-[#FFF9E8] px-2.5 py-1 text-[#5C5038]">
                                        {c.my_reason && <span>備註/原因：{c.my_reason}</span>}
                                        {(c.my_score != null || c.their_score != null) && (
                                          <span className="font-mono">
                                            評選分數：我方 {c.my_score ?? "-"} vs 對手 {c.their_score ?? "-"}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 2. Recent Losses */}
          {activeSection === "losses" && (
            <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[#2B251A]">
                    <ShieldAlert className="h-4 w-4 text-rose-600" />
                    近期未得標明細（輸給誰 / 原因 / 評選分數）
                  </h3>
                  <p className="mt-0.5 text-xs text-[#6B5B38]">
                    政府採購法不公開未得標廠商報價金額，但會揭露得標對手、未得標原因（例如「未達最低標」、「評選總分較低」）及最有利標評分。
                  </p>
                </div>
              </div>
              {recentLosses.length === 0 ? (
                <div className="rounded-xl bg-[#FFF9E8] p-6 text-center text-xs text-[#6B5B38]">
                  目前資料期間無未得標紀錄。
                </div>
              ) : (
                <div className="space-y-3">
                  {recentLosses.map((loss, idx) => (
                    <div
                      key={`${loss.filename || loss.job_number}-${idx}`}
                      className="rounded-xl border border-[#E6D2A3] p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[#6B5B38]">{formatDate(loss.date)}</span>
                          <span className="rounded bg-[#FFF0CC] px-2 py-0.5 font-medium text-[#4A3F2B]">
                            {loss.category}
                          </span>
                          {loss.award_method && (
                            <span className="rounded bg-[#FFF0CC] px-2 py-0.5 font-medium text-[#9A3412]">
                              {loss.award_method}
                            </span>
                          )}
                          <span className="text-[#6B5B38]">{loss.unit_name}</span>
                        </div>
                        <div className="font-mono text-[#5C5038]">
                          預算 {formatMoney(loss.budget_amount)} · 底價 {formatMoney(loss.bottom_price)} ·
                          得標金額 <strong className="text-emerald-700">{formatMoney(loss.award_amount)}</strong>
                        </div>
                      </div>

                      <div className="mt-2 text-sm font-bold text-[#2B251A]">
                        {loss.source_url ? (
                          <a
                            href={loss.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 hover:text-[#9A3412] hover:underline"
                          >
                            {loss.title}
                            <ExternalLink className="h-3.5 w-3.5 text-[#8C7A58]" />
                          </a>
                        ) : (
                          loss.title
                        )}
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-rose-700">輸給得標對手：</span>
                        {(loss.winners || []).map((w, wIdx) => {
                          const wKey = /^\d{8}$/.test(String(w.id || ""))
                            ? String(w.id)
                            : w.name
                              ? `NAME:${w.name}`
                              : "";
                          return (
                            <button
                              key={`${wKey}-${wIdx}`}
                              type="button"
                              onClick={() => wKey && onSelectCompany(wKey, shardForCompanyKey(wKey))}
                              className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-800 ring-1 ring-rose-200 hover:bg-rose-100"
                            >
                              <span>{w.name}</span>
                              {w.id && <span className="font-mono text-xs">({w.id})</span>}
                            </button>
                          );
                        })}
                        {loss.my_reason && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            {loss.my_reason}
                          </span>
                        )}
                        {(loss.my_score != null || loss.winner_score != null) && (
                          <span className="rounded-md bg-[#FFF0CC] px-2 py-0.5 font-mono text-[#4A3F2B]">
                            分數：我方 {loss.my_score ?? "-"} / 得標者 {loss.winner_score ?? "-"}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 3. Recent Wins + Floor Price Ratios */}
          {activeSection === "wins" && (
            <section className="space-y-4 rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
              {floorSamples.length > 0 && (
                <div className="rounded-xl border border-[#DDC58B] bg-[#FFF5DC]/70 p-4">
                  <h3 className="mb-2 text-xs font-bold text-[#7C2D12]">
                    底價落點樣本（得標金額 ÷ 底價）
                  </h3>
                  <div className="space-y-2">
                    {floorSamples.slice(0, 10).map((s, idx) => (
                      <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                        <div className="col-span-5 truncate font-medium text-[#2B251A]" title={s.title}>
                          {formatDate(s.date)} · {s.title}
                        </div>
                        <div className="col-span-4 h-2.5 overflow-hidden rounded-full bg-[#FDE68A]">
                          <div
                            className="h-full rounded-full bg-[#D97706]"
                            style={{ width: `${Math.min(100, Math.max(5, Number(s.ratio) || 0))}%` }}
                          />
                        </div>
                        <div className="col-span-3 text-right font-mono text-[#4A3F2B]">
                          <strong>{s.ratio}%</strong> ({formatCompactMoney(s.award_amount)} /{" "}
                          {formatCompactMoney(s.bottom_price)})
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-3 text-sm font-bold text-[#2B251A]">近期得標明細</h3>
                {recentWins.length === 0 ? (
                  <div className="rounded-xl bg-[#FFF9E8] p-6 text-center text-xs text-[#6B5B38]">
                    目前資料期間尚無得標紀錄。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {recentWins.map((win, idx) => (
                      <div
                        key={`${win.filename || win.job_number}-${idx}`}
                        className="rounded-xl border border-[#E6D2A3] p-4 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[#6B5B38]">{formatDate(win.date)}</span>
                            <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                              得標
                            </span>
                            {win.award_method && (
                              <span className="rounded bg-[#FFF0CC] px-2 py-0.5 text-[#9A3412]">
                                {win.award_method}
                              </span>
                            )}
                            <span className="text-[#5C5038]">{win.unit_name}</span>
                            <span className="text-[#8C7A58]">· {win.bidder_count} 家投標</span>
                          </div>
                          <div className="font-mono text-[#5C5038]">
                            預算 {formatMoney(win.budget_amount)} · 底價 {formatMoney(win.bottom_price)} ·
                            決標 <strong className="text-emerald-700">{formatMoney(win.award_amount)}</strong>
                            {win.floor_ratio ? ` (底價 ${win.floor_ratio}%)` : ""}
                          </div>
                        </div>
                        <div className="mt-1.5 text-sm font-bold text-[#2B251A]">
                          {win.source_url ? (
                            <a
                              href={win.source_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 hover:text-[#9A3412] hover:underline"
                            >
                              {win.title}
                              <ExternalLink className="h-3.5 w-3.5 text-[#8C7A58]" />
                            </a>
                          ) : (
                            win.title
                          )}
                        </div>
                        {Array.isArray(win.rivals) && win.rivals.length > 0 && (
                          <div className="mt-2 text-[#6B5B38]">
                            同場落選對手：{win.rivals.join("、")}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 4. Top Agencies */}
          {activeSection === "agencies" && (
            <section className="rounded-2xl border border-[#E6D2A3] bg-[#FFFEFA] p-5 shadow-sm">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#2B251A]">
                <Building2 className="h-4 w-4 text-[#B45309]" />
                主要投標機關戰績統計
              </h3>
              {topAgencies.length === 0 ? (
                <div className="rounded-xl bg-[#FFF9E8] p-6 text-center text-xs text-[#6B5B38]">
                  尚無機關統計紀錄。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E6D2A3] bg-[#FFF9E8] text-[#5C5038]">
                      <tr>
                        <th className="px-3 py-2 font-semibold">招標機關名稱</th>
                        <th className="px-3 py-2 font-semibold">機關代碼</th>
                        <th className="px-3 py-2 text-right font-semibold">得標</th>
                        <th className="px-3 py-2 text-right font-semibold">未得標</th>
                        <th className="px-3 py-2 text-right font-semibold">該機關勝率</th>
                        <th className="px-3 py-2 text-right font-semibold">累計得標金額</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {topAgencies.map((ag) => {
                        const decided = (ag.wins || 0) + (ag.losses || 0);
                        const rate = decided > 0 ? ((ag.wins / decided) * 100).toFixed(1) : "0.0";
                        return (
                          <tr key={ag.unit_id || ag.unit_name} className="hover:bg-[#FFF9E8]">
                            <td className="px-3 py-2 font-semibold text-[#2B251A]">{ag.unit_name}</td>
                            <td className="px-3 py-2 font-mono text-[#6B5B38]">{ag.unit_id || "-"}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                              {ag.wins}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-rose-600">{ag.losses}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-[#9A3412]">
                              {rate}%
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-[#2B251A]">
                              {formatMoney(ag.award_amount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
