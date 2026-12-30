export const DEFAULT_DATA_BASE =
  "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/main/data";

export const DEFAULT_INTEL_BASE =
  "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/intel-latest/data/intel";

export function getDataBase() {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const custom = params.get("dataBase");
    if (custom && /^https?:\/\//i.test(custom)) {
      return custom.replace(/\/+$/, "");
    }
  }
  return DEFAULT_DATA_BASE;
}

export function getIntelBase() {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const customIntel = params.get("intelBase");
    if (customIntel && /^https?:\/\//i.test(customIntel)) {
      return customIntel.replace(/\/+$/, "");
    }
    const customData = params.get("dataBase");
    if (customData && /^https?:\/\//i.test(customData)) {
      return `${customData.replace(/\/+$/, "")}/intel`;
    }
  }
  return DEFAULT_INTEL_BASE;
}

const memoryCache = new Map();

async function fetchJson(url) {
  if (memoryCache.has(url)) return memoryCache.get(url);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${url}`);
  }
  const data = await res.json();
  memoryCache.set(url, data);
  return data;
}

export async function gunzipText(response) {
  if (!response.body || typeof DecompressionStream === "undefined") {
    throw new Error("瀏覽器不支援 DecompressionStream('gzip')，請使用新版 Chrome / Firefox / Safari");
  }
  const ds = new DecompressionStream("gzip");
  const decompressedStream = response.body.pipeThrough(ds);
  return new Response(decompressedStream).text();
}

export function parseJsonl(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // ignore malformed trailing line
    }
  }
  return rows;
}

export async function fetchManifest() {
  return fetchJson(`${getDataBase()}/manifest.json`);
}

export async function fetchDailyTenders(ymd) {
  const year = String(ymd).slice(0, 4);
  const url = `${getDataBase()}/tenders/${year}/${ymd}.jsonl.gz`;
  if (memoryCache.has(url)) return memoryCache.get(url);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`無法載入 ${ymd} 標案資料（HTTP ${res.status}）`);
  }
  const text = await gunzipText(res);
  const rows = parseJsonl(text);
  memoryCache.set(url, rows);
  return rows;
}

async function decodeResponseJsonOrGzip(res) {
  const ctype = (res.headers?.get("content-type") || "").toLowerCase();
  if (ctype.includes("application/json")) {
    return res.json();
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  const isGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  if (isGzip && typeof DecompressionStream === "function") {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([buf]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  return JSON.parse(new TextDecoder("utf-8").decode(buf));
}

async function fetchJsonOrGz(gzUrl, fallbackJsonUrl) {
  if (memoryCache.has(gzUrl)) return memoryCache.get(gzUrl);
  let res = await fetch(gzUrl);
  if (res.status === 404 && fallbackJsonUrl) {
    res = await fetch(fallbackJsonUrl);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${gzUrl}`);
  }
  const data = await decodeResponseJsonOrGzip(res);
  memoryCache.set(gzUrl, data);
  return data;
}

export async function fetchIntelSummary() {
  return fetchJson(`${getIntelBase()}/summary.json`);
}

export async function fetchMarketDashboard() {
  const base = getIntelBase();
  return fetchJsonOrGz(`${base}/market_dashboard.json.gz`, `${base}/market_dashboard.json`);
}

export async function fetchSearchIndex() {
  const base = getIntelBase();
  return fetchJsonOrGz(`${base}/search_index.json.gz`, `${base}/search_index.json`);
}

export function shardForCompanyKey(key) {
  const s = String(key || "").trim();
  const match = s.match(/^(\d{2})\d{6}$/);
  return match ? match[1] : "other";
}

export async function fetchCompanyProfile(companyKey, explicitShard) {
  const shard = explicitShard || shardForCompanyKey(companyKey);
  const base = getIntelBase();
  const shardPayload = await fetchJsonOrGz(
    `${base}/by_id/${shard}.json.gz`,
    `${base}/by_id/${shard}.json`,
  );
  const profile = shardPayload?.data?.[companyKey] || null;
  return profile;
}

export function formatMoney(value) {
  if (value === null || value === undefined || value === "") return "-";
  const num = Number(value);
  if (!Number.isFinite(num)) return "-";
  return num.toLocaleString("zh-TW");
}

export function formatCompactMoney(value) {
  if (value === null || value === undefined || value === "") return "-";
  const num = Number(value);
  if (!Number.isFinite(num)) return "-";
  if (num >= 100_000_000) return `${(num / 100_000_000).toFixed(2)} 億`;
  if (num >= 10_000) return `${Math.round(num / 10_000).toLocaleString("zh-TW")} 萬`;
  return `${num.toLocaleString("zh-TW")} 元`;
}

export function formatDate(ymd) {
  const s = String(ymd || "");
  if (s.length !== 8) return s;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

export function escapeCsvCell(val) {
  let s = val === null || val === undefined ? "" : String(val);
  // Neutralize spreadsheet formula injection (e.g. titles starting with -30℃ or =)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function filterTenders(records, filters) {
  const {
    category = "不限",
    type = "不限",
    awardMethod = "不限",
    unitName = "",
    unitId = "",
    jobNumber = "",
    title = "",
    company = "",
  } = filters || {};

  const uName = unitName.trim().toLowerCase();
  const uId = unitId.trim().toLowerCase();
  const jNum = jobNumber.trim().toLowerCase();
  const tQ = title.trim().toLowerCase();
  const cQ = company.trim().toLowerCase();

  return records.filter((item) => {
    if (category !== "不限" && item.category !== category) return false;
    if (type !== "不限" && item.type !== type) return false;
    if (awardMethod !== "不限" && item.award_method !== awardMethod) return false;
    if (uName && !String(item.unit_name || "").toLowerCase().includes(uName) && !String(item.dept_name || "").toLowerCase().includes(uName)) {
      return false;
    }
    if (uId && !String(item.unit_id || "").toLowerCase().includes(uId)) return false;
    if (jNum && !String(item.job_number || "").toLowerCase().includes(jNum)) return false;
    if (tQ && !String(item.title || "").toLowerCase().includes(tQ)) return false;
    if (cQ) {
      const list = Array.isArray(item.bidders) && item.bidders.length > 0 ? item.bidders : item.winners || [];
      const hit = list.some(
        (b) =>
          String(b.company_name || "").toLowerCase().includes(cQ) ||
          String(b.company_id || "").toLowerCase().includes(cQ),
      );
      if (!hit) return false;
    }
    return true;
  });
}

export function tendersToCsv(records) {
  const headers = [
    "日期",
    "公告類型",
    "採購性質",
    "決標方式",
    "機關代碼",
    "機關名稱",
    "單位名稱",
    "標案案號",
    "標案名稱",
    "預算金額",
    "底價金額",
    "決標金額",
    "投標家數",
    "得標廠商",
    "原始連結",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const r of records) {
    const winnersText = (r.winners || [])
      .map((w) => (w.company_id ? `${w.company_name}(${w.company_id})` : w.company_name))
      .join(" / ");
    const row = [
      formatDate(r.date),
      r.type || "",
      r.category || "",
      r.award_method || "",
      r.unit_id || "",
      r.unit_name || "",
      r.dept_name || "",
      r.job_number || "",
      r.title || "",
      r.budget_amount ?? "",
      r.bottom_price ?? "",
      r.award_amount ?? "",
      r.bidder_count ?? "",
      winnersText,
      r.source_url || "",
    ];
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}

export async function fetchOpenTenders() {
  const url = `${getIntelBase()}/open_tenders.json.gz`;
  if (memoryCache.has(url)) return memoryCache.get(url);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`無法載入招標公告清單（HTTP ${res.status}）`);
  }
  const payload = await decodeResponseJsonOrGzip(res);
  memoryCache.set(url, payload);
  return payload;
}

export function filterOpenTenders(items, filters) {
  const {
    category = "不限",
    typeGroup = "全部",
    minBudget = 0,
    keyword = "",
    unitName = "",
    subCategory = "",
    sortBy = "date_desc",
  } = filters || {};

  const kw = keyword.trim().toLowerCase();
  const uQ = unitName.trim().toLowerCase();
  const subQ = subCategory.trim().toLowerCase();
  const minB = Number(minBudget) || 0;

  const filtered = (items || []).filter((item) => {
    if (category !== "不限" && item.category !== category) return false;
    const t = String(item.type || "");
    if (typeGroup === "公開招標" && !t.includes("公開招標")) return false;
    if (typeGroup === "公開取得" && !t.includes("公開取得")) return false;
    if (typeGroup === "限制性招標" && !t.includes("限制性招標")) return false;
    if (typeGroup === "更正公告" && !t.includes("更正")) return false;
    if (typeGroup === "徵求/閱覽" && !t.includes("徵求") && !t.includes("閱覽")) return false;
    if (minB > 0 && Number(item.budget_amount || 0) < minB) return false;
    if (
      uQ &&
      !String(item.unit_name || "").toLowerCase().includes(uQ) &&
      !String(item.dept_name || "").toLowerCase().includes(uQ) &&
      !String(item.unit_id || "").toLowerCase().includes(uQ)
    ) {
      return false;
    }
    if (subQ && !String(item.category_raw || "").toLowerCase().includes(subQ)) return false;
    if (
      kw &&
      !String(item.title || "").toLowerCase().includes(kw) &&
      !String(item.job_number || "").toLowerCase().includes(kw) &&
      !String(item.unit_name || "").toLowerCase().includes(kw)
    ) {
      return false;
    }
    return true;
  });

  if (sortBy === "budget_desc") {
    return [...filtered].sort(
      (a, b) => Number(b.budget_amount || 0) - Number(a.budget_amount || 0) || String(b.date || "").localeCompare(String(a.date || "")),
    );
  }
  if (sortBy === "budget_asc") {
    return [...filtered].sort((a, b) => {
      const ba = a.budget_amount != null && Number(a.budget_amount) > 0 ? Number(a.budget_amount) : Number.POSITIVE_INFINITY;
      const bb = b.budget_amount != null && Number(b.budget_amount) > 0 ? Number(b.budget_amount) : Number.POSITIVE_INFINITY;
      return ba - bb || String(b.date || "").localeCompare(String(a.date || ""));
    });
  }
  return [...filtered].sort(
    (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || Number(b.budget_amount || 0) - Number(a.budget_amount || 0),
  );
}

export function computeYearWindowStats(profile, yearsBack, referenceYear) {
  if (!profile) return null;
  const yearly = profile.yearly || {};
  const years = Object.keys(yearly).sort((a, b) => b.localeCompare(a));
  const maxYear = referenceYear || (years.length ? Number(years[0]) : new Date().getFullYear());
  const minYear = yearsBack ? maxYear - yearsBack + 1 : 0;

  let awardTenders = 0;
  let wins = 0;
  let losses = 0;
  let awardAmount = 0;
  const includedYears = [];

  for (const y of years) {
    const yNum = Number(y);
    if (yNum >= minYear && yNum <= maxYear) {
      includedYears.push(y);
      const bucket = yearly[y];
      awardTenders += bucket.award_tenders || 0;
      wins += bucket.wins || 0;
      losses += bucket.losses || 0;
      awardAmount += bucket.award_amount || 0;
    }
  }

  const decided = wins + losses;
  return {
    includedYears,
    award_tenders: awardTenders,
    wins,
    losses,
    win_rate: decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : 0,
    total_award_amount: awardAmount,
  };
}

export const TWCOMPANY_DATA_BASE =
  "https://raw.githubusercontent.com/tbdavid2019/twcompany-actions-probe/main/data";

const registrationCache = new Map();

export function normalizeTaxId(value) {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/\D/g, "");
  if (!digits || digits.length > 8) return null;
  return digits.padStart(8, "0");
}

export function computeCompanyAgeYears(foundedStr, referenceDate = new Date()) {
  if (!foundedStr || typeof foundedStr !== "string") return null;
  const m = foundedStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return null;
  const diffMs = referenceDate.getTime() - dt.getTime();
  if (diffMs < 0) return 0;
  return Math.floor((diffMs / (1000 * 60 * 60 * 24 * 365.25)) * 10) / 10;
}

export async function fetchCompanyRegistration(taxId, options = {}) {
  const normalized = normalizeTaxId(taxId);
  if (!normalized) return null;
  const base = (options.baseUrl || TWCOMPANY_DATA_BASE).replace(/\/+$/, "");
  const prefix = normalized.slice(0, 3);
  const fetcher = options.fetchImpl || globalThis.fetch;
  if (typeof fetcher !== "function") return null;

  const cacheKey = `${base}|${prefix}`;
  let shardPromise = registrationCache.get(cacheKey);
  if (!shardPromise || options.noCache) {
    const url = `${base}/by_prefix/${prefix}.json.gz`;
    shardPromise = (async () => {
      try {
        const res = await fetcher(url);
        if (res.status === 404) return null;
        if (!res.ok) {
          registrationCache.delete(cacheKey);
          return null;
        }
        return await decodeResponseJsonOrGzip(res);
      } catch {
        registrationCache.delete(cacheKey);
        return null;
      }
    })();
    if (!options.noCache) {
      registrationCache.set(cacheKey, shardPromise);
    }
  }

  const shard = await shardPromise;
  if (!shard || typeof shard !== "object") return null;
  const records = shard.records && typeof shard.records === "object" ? shard.records : shard;
  const entry = records[normalized] || null;
  return entry ? { taxId: normalized, ...entry } : null;
}

export function clearRegistrationCache() {
  registrationCache.clear();
}

export async function fetchRecentAwards() {
  const base = getIntelBase();
  return fetchJsonOrGz(`${base}/recent_awards.json.gz`, `${base}/daily_awards_today.json`);
}

export async function fetchDailyAwardsToday() {
  return fetchJson(`${getIntelBase()}/daily_awards_today.json`);
}

function awardIndividualAmount(item) {
  const v = item?.exclusive_amount ?? item?.winner_amount;
  if (v === null || v === undefined || v === "") return null;
  const num = Number(v);
  return Number.isFinite(num) ? num : null;
}

function awardFallbackAmount(item) {
  const v = item?.exclusive_amount ?? item?.winner_amount ?? item?.award_amount;
  if (v === null || v === undefined || v === "") return -1;
  const num = Number(v);
  return Number.isFinite(num) ? num : -1;
}

export function filterAwardWinners(items, filters) {
  const {
    date = "",
    listedMode = "all",
    matchType = "不限",
    category = "不限",
    keyword = "",
    stockCode = "",
    sortBy = "amount_desc",
  } = filters || {};

  const kw = keyword.trim().toLowerCase();
  const sc = stockCode.trim().toUpperCase();

  const filtered = (items || []).filter((item) => {
    if (date && String(item.date || "") !== String(date)) return false;
    if (listedMode === "listed_group" && !item.is_listed_group) return false;
    if (listedMode === "listed_direct" && !item.is_listed) return false;
    if (listedMode === "TWSE" && (!item.is_listed_group || item.stock_market !== "TWSE")) return false;
    if (listedMode === "TPEx" && (!item.is_listed_group || item.stock_market !== "TPEx")) return false;
    if (matchType !== "不限" && item.listed_match_type !== matchType) return false;
    if (category !== "不限" && item.category !== category) return false;
    if (sc && String(item.stock_code || "").toUpperCase() !== sc) return false;
    if (kw) {
      const hay = [
        item.company_name,
        item.registered_name,
        item.tax_id,
        item.stock_code,
        item.stock_symbol,
        item.stock_alias,
        item.title,
        item.unit_name,
        item.job_number,
        item.category_raw,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (sortBy === "stock_first") {
    return [...filtered].sort(
      (a, b) =>
        Number(Boolean(b.is_listed)) - Number(Boolean(a.is_listed)) ||
        Number(Boolean(b.is_listed_group)) - Number(Boolean(a.is_listed_group)) ||
        (awardIndividualAmount(b) ?? -1) - (awardIndividualAmount(a) ?? -1) ||
        awardFallbackAmount(b) - awardFallbackAmount(a),
    );
  }
  if (sortBy === "floor_asc") {
    return [...filtered].sort((a, b) => {
      const fa =
        a.floor_ratio !== null && a.floor_ratio !== undefined && a.floor_ratio !== "" && Number.isFinite(Number(a.floor_ratio))
          ? Number(a.floor_ratio)
          : Number.POSITIVE_INFINITY;
      const fb =
        b.floor_ratio !== null && b.floor_ratio !== undefined && b.floor_ratio !== "" && Number.isFinite(Number(b.floor_ratio))
          ? Number(b.floor_ratio)
          : Number.POSITIVE_INFINITY;
      return fa - fb || awardFallbackAmount(b) - awardFallbackAmount(a);
    });
  }
  return [...filtered].sort((a, b) => {
    const ia = awardIndividualAmount(a);
    const ib = awardIndividualAmount(b);
    const hasA = ia !== null && ia >= 0 ? 1 : 0;
    const hasB = ib !== null && ib >= 0 ? 1 : 0;
    if (hasB !== hasA) return hasB - hasA;
    if (hasA && hasB && ib !== ia) return ib - ia;
    return (
      awardFallbackAmount(b) - awardFallbackAmount(a) ||
      Number(Boolean(b.is_listed_group)) - Number(Boolean(a.is_listed_group))
    );
  });
}

export function awardsToCsv(items) {
  const headers = [
    "得標日期",
    "上市櫃關聯",
    "匹配類型",
    "股票代號",
    "市場別",
    "股價代號",
    "股票簡稱",
    "統一編號",
    "得標廠商",
    "主體/登記名稱",
    "標案名稱",
    "採購性質",
    "標的分類/項目",
    "招標機關",
    "案號",
    "標案決標總額",
    "本廠得標金額",
    "是否共同決標",
    "共同決標家數",
    "底價落點%",
    "原始連結",
  ];
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const r of items || []) {
    lines.push(
      [
        formatDate(r.date),
        r.is_listed ? "上市櫃主體/分公司" : r.is_listed_group ? "上市櫃子公司" : "非上市櫃",
        r.listed_match_type || "",
        r.stock_code || "",
        r.stock_market || "",
        r.stock_symbol || "",
        r.stock_alias || "",
        r.tax_id || "",
        r.company_name || "",
        r.registered_name || "",
        r.title || "",
        r.category || "",
        r.category_raw || "",
        r.unit_name || "",
        r.job_number || "",
        r.award_amount ?? "",
        r.exclusive_amount ?? r.winner_amount ?? "",
        r.is_joint_award ? "是" : "否",
        r.winners_count ?? "",
        r.floor_ratio ?? "",
        r.source_url || "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\r\n");
}

export function buildListedTickerChips(items, sortBy = "amount_desc") {
  const map = new Map();
  for (const r of items || []) {
    if (!r?.is_listed_group || !r?.stock_code) continue;
    const code = String(r.stock_code);
    const cur = map.get(code) || {
      code,
      market: r.stock_market || "TWSE",
      alias: r.stock_alias || r.registered_name || code,
      winCount: 0,
      exclusiveTotal: 0,
      maxTenderAmount: 0,
      jointCount: 0,
      hasDirect: false,
      hasBranch: false,
      hasSub: false,
    };
    cur.winCount += 1;
    const indiv = awardIndividualAmount(r);
    if (indiv !== null && indiv > 0) {
      cur.exclusiveTotal += indiv;
    } else if (r.is_joint_award) {
      cur.jointCount += 1;
    }
    const cand = Math.max(0, awardFallbackAmount(r));
    if (cand > cur.maxTenderAmount) cur.maxTenderAmount = cand;
    if (r.listed_match_type === "direct") cur.hasDirect = true;
    if (r.listed_match_type === "branch") cur.hasBranch = true;
    if (r.listed_match_type === "subsidiary") cur.hasSub = true;
    map.set(code, cur);
  }

  const list = [...map.values()];
  if (sortBy === "wins_desc") {
    return list.sort(
      (a, b) =>
        b.winCount - a.winCount ||
        b.exclusiveTotal - a.exclusiveTotal ||
        b.maxTenderAmount - a.maxTenderAmount ||
        a.code.localeCompare(b.code),
    );
  }
  if (sortBy === "code_asc") {
    return list.sort((a, b) => a.code.localeCompare(b.code));
  }
  return list.sort(
    (a, b) =>
      b.exclusiveTotal - a.exclusiveTotal ||
      b.maxTenderAmount - a.maxTenderAmount ||
      b.winCount - a.winCount ||
      a.code.localeCompare(b.code),
  );
}
