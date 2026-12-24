import React, { useEffect, useState } from "react";
import { Database, ExternalLink, FileSpreadsheet, Landmark, Megaphone, Swords } from "lucide-react";
import BiddingExplorer from "./components/BiddingExplorer.jsx";
import TendersExplorer from "./components/TendersExplorer.jsx";
import CompetitiveIntel from "./components/CompetitiveIntel.jsx";
import { fetchIntelSummary, fetchManifest, formatDate, shardForCompanyKey } from "./lib/pccData.js";

function readInitialUrlState() {
  if (typeof window === "undefined") {
    return { tab: "bidding", date: "", company: "" };
  }
  const params = new URLSearchParams(window.location.search);
  const company = params.get("company") || "";
  const rawTab = params.get("tab") || (company ? "intel" : "bidding");
  const validTab = ["bidding", "tenders", "intel"].includes(rawTab) ? rawTab : "bidding";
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
        setBootError(mRes.reason?.message || "無法讀取資料來源 manifest.json");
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
    const params = new URLSearchParams();
    params.set("tab", tab);
    if (tab === "tenders" && selectedDate) {
      params.set("date", selectedDate);
    }
    if (tab === "intel" && selectedCompanyKey) {
      params.set("company", selectedCompanyKey);
    }
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, "", nextUrl);
  }, [tab, selectedDate, selectedCompanyKey]);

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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                台灣政府標案查詢與廠商競爭情報
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Database className="h-3 w-3 text-emerald-600" />
                  {manifest ? (
                    <>
                      已累積 {manifest.total_dates?.toLocaleString("zh-TW")} 天 ·{" "}
                      {manifest.total_parsed_records?.toLocaleString("zh-TW")} 筆標案（
                      {formatDate(manifest.oldest_date)} ~ {formatDate(manifest.latest_date)}）
                    </>
                  ) : (
                    "連線至 pcc-actions-probe 資料倉儲中..."
                  )}
                </span>
              </div>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab("bidding")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition ${
                tab === "bidding"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <Megaphone className="h-4 w-4" />
              招標公告
              {intelSummary?.open_tenders_count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] ${
                    tab === "bidding" ? "bg-blue-500 text-white" : "bg-white text-slate-600"
                  }`}
                >
                  {intelSummary.open_tenders_count.toLocaleString("zh-TW")}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab("tenders")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition ${
                tab === "tenders"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              每日標案查詢
            </button>
            <button
              type="button"
              onClick={() => setTab("intel")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition ${
                tab === "intel"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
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
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {bootError}
          </div>
        )}

        {tab === "bidding" ? (
          <BiddingExplorer onOpenDateTenders={handleOpenDateTenders} />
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
      <footer className="mt-12 border-t border-slate-200 bg-white py-6 text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <div>
            資料源：每日自動化擷取自{" "}
            <a
              href="https://github.com/tbdavid2019/pcc-actions-probe"
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-slate-700 hover:underline"
            >
              pcc-actions-probe
            </a>
            {" ＋ "}
            <a
              href="https://github.com/tbdavid2019/twcompany-actions-probe"
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-slate-700 hover:underline"
            >
              twcompany-actions-probe
            </a>{" "}
            · 原始採購公告與公司稅籍版權歸屬政府採購網、經濟部及財政部，解析規範參考 openfunltd / g0v 開放資料專案。
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="https://david888.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 font-semibold text-blue-700 hover:bg-blue-100"
            >
              技術提供 david888.com
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://taiwan-company-network.david888.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
            >
              台灣公司關係圖
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://github.com/tbdavid2019/taiwan-tender"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:underline"
            >
              GitHub
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
