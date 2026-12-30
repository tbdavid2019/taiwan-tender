import React, { useEffect, useState } from "react";
import { Award, BarChart3, Database, ExternalLink, FileSpreadsheet, Landmark, Megaphone, Swords } from "lucide-react";
import AwardsExplorer from "./components/AwardsExplorer.jsx";
import BiddingExplorer from "./components/BiddingExplorer.jsx";
import TendersExplorer from "./components/TendersExplorer.jsx";
import CompetitiveIntel from "./components/CompetitiveIntel.jsx";
import MarketDashboard from "./components/MarketDashboard.jsx";
import { fetchIntelSummary, fetchManifest, formatDate, shardForCompanyKey } from "./lib/pccData.js";

function readInitialUrlState() {
  if (typeof window === "undefined") {
    return { tab: "bidding", date: "", company: "" };
  }
  const params = new URLSearchParams(window.location.search);
  const company = params.get("company") || "";
  const rawTab = params.get("tab") || (company ? "intel" : "bidding");
  const validTab = ["bidding", "awards", "dashboard", "tenders", "intel"].includes(rawTab) ? rawTab : "bidding";
  const date = params.get("date") || "";
  return {
    tab: validTab,
    date,
    company,
  };
}

export default function App() {
  const initial = readInitialUrlState();
  const [tab, setTab] = useState(initial.tab);
  const [manifest, setManifest] = useState(null);
  const [intelSummary, setIntelSummary] = useState(null);
  const [selectedDate, setSelectedDate] = useState(initial.date);
  const [awardsDate, setAwardsDate] = useState(initial.tab === "awards" ? initial.date : "");
  const [activeAwardsMeta, setActiveAwardsMeta] = useState(null);
  const [selectedCompanyKey, setSelectedCompanyKey] = useState(initial.company);
  const [selectedCompanyShard, setSelectedCompanyShard] = useState(
    initial.company ? shardForCompanyKey(initial.company) : "",
  );
  const [bootError, setBootError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fetchManifest(), fetchIntelSummary()]).then(([mRes, iRes]) => {
      if (cancelled) return;
      if (mRes.status === "fulfilled") {
        const m = mRes.value;
        setManifest(m);
        if (!initial.date && m?.latest_date) {
          setSelectedDate(String(m.latest_date));
        }
      } else {
        setBootError(mRes.reason?.message || "暫時無法載入標案資料，請稍後重試");
      }
      if (iRes.status === "fulfilled") {
        setIntelSummary(iRes.value);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const current = new URLSearchParams(window.location.search);
    const params = new URLSearchParams();
    params.set("tab", tab);
    if (tab === "tenders" && selectedDate) {
      params.set("date", selectedDate);
    }
    if (tab === "awards" && awardsDate) {
      params.set("date", awardsDate);
    }
    if (tab === "intel" && selectedCompanyKey) {
      params.set("company", selectedCompanyKey);
    }
    for (const keepKey of ["dataBase", "intelBase"]) {
      const val = current.get(keepKey);
      if (val) params.set(keepKey, val);
    }
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, "", nextUrl);
  }, [tab, selectedDate, awardsDate, selectedCompanyKey]);

  const handleSelectCompany = (companyKey, shard) => {
    setSelectedCompanyKey(String(companyKey));
    setSelectedCompanyShard(shard || shardForCompanyKey(companyKey));
    setTab("intel");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleOpenDateTenders = (ymd) => {
    if (ymd) setSelectedDate(String(ymd));
    setTab("tenders");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const defaultListedAwardsCount = intelSummary?.latest_awards_stats?.listed_group_winners_count;
  const listedAwardsCount =
    tab === "awards" && activeAwardsMeta?.listedCount != null
      ? activeAwardsMeta.listedCount
      : defaultListedAwardsCount;
  const awardsBadgeDatePrefix =
    tab === "awards" && activeAwardsMeta?.date && !activeAwardsMeta?.isLatest
      ? `${String(activeAwardsMeta.date).slice(4, 6)}/${String(activeAwardsMeta.date).slice(6, 8)} · `
      : "";

  return (
    <div className="min-h-screen bg-[#FFF9E8] text-[#2B251A]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-[#DDC58B] bg-[#FFFDF7]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#6B5B38]/35 bg-[#FFB010] text-[#2B251A] shadow-sm">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-[#2B251A]">
                台灣政府標案查詢與廠商競爭情報
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#5C5038]">
                <span className="inline-flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-emerald-700" />
                  {manifest ? (
                    <>
                      已累積 {manifest.total_dates?.toLocaleString("zh-TW")} 天 ·{" "}
                      {manifest.total_parsed_records?.toLocaleString("zh-TW")} 筆標案（
                      {formatDate(manifest.oldest_date)} ~ {formatDate(manifest.latest_date)}）
                    </>
                  ) : (
                    "載入標案資料中..."
                  )}
                </span>
              </div>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab("bidding")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                tab === "bidding"
                  ? "border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "border-[#DDC58B] bg-[#FFF0CC]/70 text-[#2B251A] hover:bg-[#FFF0CC]"
              }`}
            >
              <Megaphone className="h-4 w-4" />
              招標公告
              {intelSummary?.open_tenders_count > 0 && (
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
                    tab === "bidding" ? "bg-[#2B251A] text-[#FFFDF7]" : "bg-[#FFFEFA] text-[#5C5038]"
                  }`}
                >
                  {intelSummary.open_tenders_count.toLocaleString("zh-TW")}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab("awards")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                tab === "awards"
                  ? "border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "border-[#DDC58B] bg-[#FFF0CC]/70 text-[#2B251A] hover:bg-[#FFF0CC]"
              }`}
            >
              <Award className="h-4 w-4" />
              今日得標／上市股
              {listedAwardsCount != null && (
                <span
                  className={`whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-xs font-bold ${
                    tab === "awards" ? "bg-[#2B251A] text-[#FFFDF7]" : "bg-[#FFFEFA] text-[#9A3412]"
                  }`}
                >
                  {awardsBadgeDatePrefix}
                  {listedAwardsCount} 家上市櫃
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab("dashboard")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                tab === "dashboard"
                  ? "border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "border-[#DDC58B] bg-[#FFF0CC]/70 text-[#2B251A] hover:bg-[#FFF0CC]"
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              市場儀表板
            </button>
            <button
              type="button"
              onClick={() => setTab("tenders")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                tab === "tenders"
                  ? "border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "border-[#DDC58B] bg-[#FFF0CC]/70 text-[#2B251A] hover:bg-[#FFF0CC]"
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              每日標案查詢
            </button>
            <button
              type="button"
              onClick={() => setTab("intel")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold transition ${
                tab === "intel"
                  ? "border-[#6B5B38]/50 bg-[#FFB010] text-[#2B251A] shadow-sm"
                  : "border-[#DDC58B] bg-[#FFF0CC]/70 text-[#2B251A] hover:bg-[#FFF0CC]"
              }`}
            >
              <Swords className="h-4 w-4" />
              廠商勝率與競爭情報
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {bootError && (
          <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {bootError}
          </div>
        )}

        {tab === "bidding" ? (
          <BiddingExplorer onOpenDateTenders={handleOpenDateTenders} />
        ) : tab === "awards" ? (
          <AwardsExplorer
            selectedDate={awardsDate}
            onSelectDate={setAwardsDate}
            onActiveDayMetaChange={setActiveAwardsMeta}
            onSelectCompany={handleSelectCompany}
            onOpenDateTenders={handleOpenDateTenders}
          />
        ) : tab === "dashboard" ? (
          <MarketDashboard onOpenDateTenders={handleOpenDateTenders} />
        ) : tab === "tenders" ? (
          <TendersExplorer
            manifest={manifest}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onSelectCompany={handleSelectCompany}
          />
        ) : (
          <CompetitiveIntel
            intelSummary={intelSummary}
            selectedCompanyKey={selectedCompanyKey}
            selectedCompanyShard={selectedCompanyShard}
            onSelectCompany={handleSelectCompany}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="mt-12 border-t border-[#DDC58B] bg-[#FFFDF7] py-6 text-xs text-[#5C5038]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <div>
            資料來源：政府電子採購網、經濟部及財政部公開資料。
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="https://david888.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-[#DDC58B] bg-[#FFF0CC] px-3 py-1 font-semibold text-[#9A3412] hover:bg-[#FFB010]/30"
            >
              技術提供 david888.com
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://taiwan-company-network.david888.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[#9A3412] hover:underline"
            >
              台灣公司關係網
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
