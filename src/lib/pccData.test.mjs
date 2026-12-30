import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  awardsToCsv,
  clearRegistrationCache,
  computeCompanyAgeYears,
  computeYearWindowStats,
  fetchCompanyRegistration,
  filterAwardWinners,
  filterOpenTenders,
  filterTenders,
  formatCompactMoney,
  formatDate,
  normalizeTaxId,
  parseJsonl,
  shardForCompanyKey,
  tendersToCsv,
} from "./pccData.js";

test("parseJsonl parses valid NDJSON lines", () => {
  const rows = parseJsonl('{"a":1}\n\n{"a":2}\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].a, 2);
});

test("shardForCompanyKey extracts 2-digit prefix or other", () => {
  assert.equal(shardForCompanyKey("89814985"), "89");
  assert.equal(shardForCompanyKey("NAME:外國廠商"), "other");
});

test("filterTenders filters by category, title, and bidder company", () => {
  const sample = [
    {
      category: "工程類",
      type: "決標公告",
      award_method: "最低標",
      unit_name: "新竹科學園區",
      unit_id: "A.10",
      job_number: "111506",
      title: "新建遊戲區工程",
      bidders: [{ company_id: "89814985", company_name: "北昇營造股份有限公司" }],
    },
    {
      category: "勞務類",
      type: "公開招標公告",
      award_method: "最有利標",
      unit_name: "朝陽科技大學",
      unit_id: "3.10",
      job_number: "211512",
      title: "微軟校園授權軟體",
      bidders: [],
    },
  ];
  const hit = filterTenders(sample, { category: "工程類", company: "89814985" });
  assert.equal(hit.length, 1);
  assert.equal(hit[0].job_number, "111506");
});

test("filterOpenTenders filters solicitations by budget, typeGroup, keyword and sorts", () => {
  const sample = [
    { date: "20261221", type: "公開招標公告", category: "財物類", category_raw: "財物類452-計算機", unit_name: "朝陽大學", title: "資安軟體採購", budget_amount: 12000000 },
    { date: "20261223", type: "公開取得報價單或企劃書公告", category: "勞務類", category_raw: "勞務類842", unit_name: "經濟部", title: "網站維護", budget_amount: 800000 },
    { date: "20261222", type: "公開招標公告", category: "工程類", category_raw: "工程類5131", unit_name: "公路局", title: "道路補強工程", budget_amount: 45000000 },
  ];
  const hit = filterOpenTenders(sample, { typeGroup: "公開招標", minBudget: 10000000, sortBy: "budget_desc" });
  assert.equal(hit.length, 2);
  assert.equal(hit[0].budget_amount, 45000000);
  const kwHit = filterOpenTenders(sample, { keyword: "資安" });
  assert.equal(kwHit.length, 1);
  assert.equal(kwHit[0].unit_name, "朝陽大學");
});

test("tendersToCsv prefixes UTF-8 BOM and escapes commas/quotes", () => {
  const csv = tendersToCsv([
    {
      date: "20261223",
      type: "決標公告",
      title: '測試"標案",第一期',
      winners: [{ company_id: "89814985", company_name: "北昇營造" }],
    },
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"測試""標案"",第一期"'));
});

test("computeYearWindowStats aggregates 1/3/5 year slices", () => {
  const profile = {
    yearly: {
      2026: { award_tenders: 10, wins: 4, losses: 6, award_amount: 1000 },
      2024: { award_tenders: 5, wins: 3, losses: 2, award_amount: 500 },
      2020: { award_tenders: 8, wins: 8, losses: 0, award_amount: 800 },
    },
  };
  const y1 = computeYearWindowStats(profile, 1, 2026);
  assert.equal(y1.wins, 4);
  assert.equal(y1.win_rate, 40);

  const y3 = computeYearWindowStats(profile, 3, 2026);
  assert.equal(y3.wins, 7);
  assert.equal(y3.losses, 8);
  assert.equal(y3.total_award_amount, 1500);
});

test("format helpers format dates and compact currency", () => {
  assert.equal(formatDate("20261223"), "2026-12-23");
  assert.equal(formatCompactMoney(43582720), "4,358 萬");
  assert.equal(formatCompactMoney(125000000), "1.25 億");
});

test("normalizeTaxId, computeCompanyAgeYears, and fetchCompanyRegistration work and fail safely", async () => {
  assert.equal(normalizeTaxId("5"), "00000005");
  assert.equal(normalizeTaxId("89814985"), "89814985");
  assert.equal(normalizeTaxId("bad-id"), null);

  const age = computeCompanyAgeYears("2025-12-20", new Date("2026-12-24T00:00:00Z"));
  assert.ok(age >= 1.0 && age <= 1.1);

  clearRegistrationCache();
  const payload = {
    prefix: "898",
    records: {
      "89814985": {
        name: "北昇營造股份有限公司",
        status: "核准設立",
        founded: "1996-05-12",
        capital: 25000000,
        tax_industries: ["住宅及大樓開發租售業"],
      },
    },
  };
  const gz = gzipSync(JSON.stringify(payload));
  let hitUrl = "";
  const rec = await fetchCompanyRegistration("89814985", {
    fetchImpl: async (url) => {
      hitUrl = url;
      return new Response(gz, { status: 200, headers: { "content-type": "application/gzip" } });
    },
  });
  assert.match(hitUrl, /\/by_prefix\/898\.json\.gz$/);
  assert.equal(rec.status, "核准設立");
  assert.equal(rec.capital, 25000000);

  const missing = await fetchCompanyRegistration("99912345", {
    noCache: true,
    fetchImpl: async () => new Response("Not Found", { status: 404 }),
  });
  assert.equal(missing, null);
});

test("filterAwardWinners filters listed group, match types, and exports awards CSV", () => {
  const sample = [
    {
      date: "20261230",
      filename: "A1",
      tax_id: "24540267",
      company_name: "藍新資訊股份有限公司",
      is_listed: true,
      is_listed_group: true,
      listed_match_type: "direct",
      stock_code: "6938",
      stock_market: "TPEx",
      stock_symbol: "6938.TWO",
      stock_alias: "藍新資訊",
      award_amount: 9344015,
      winner_amount: 9344015,
      exclusive_amount: 9344015,
      winners_count: 1,
      category: "勞務類",
      title: "機房維運案",
    },
    {
      date: "20261230",
      filename: "A2",
      tax_id: "56610834",
      company_name: "凌網資訊股份有限公司",
      is_listed: false,
      is_listed_group: true,
      listed_match_type: "subsidiary",
      stock_code: "5212",
      stock_market: "TPEx",
      stock_symbol: "5212.TWO",
      stock_alias: "凌網",
      award_amount: 1600000,
      exclusive_amount: 1600000,
      winners_count: 1,
      category: "勞務類",
      title: "網站維護案",
    },
    {
      date: "20261230",
      filename: "A3",
      tax_id: "11223344",
      company_name: "一般企業有限公司",
      is_listed: false,
      is_listed_group: false,
      listed_match_type: null,
      award_amount: 500000,
      exclusive_amount: 500000,
      winners_count: 1,
      category: "財物類",
      title: "辦公設備採購",
    },
  ];

  assert.equal(filterAwardWinners(sample, { listedMode: "listed_group" }).length, 2);
  assert.equal(filterAwardWinners(sample, { listedMode: "listed_direct" }).length, 1);
  assert.equal(filterAwardWinners(sample, { matchType: "subsidiary" })[0].stock_code, "5212");
  assert.equal(filterAwardWinners(sample, { stockCode: "6938" }).length, 1);

  const csv = awardsToCsv(sample);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("6938.TWO"));
  assert.ok(csv.includes("上市櫃子公司"));
});

import { buildListedTickerChips } from "./pccData.js";

test("buildListedTickerChips aggregates exclusive/joint amounts and sorts by amount, wins, or code", () => {
  const rows = [
    {
      is_listed_group: true,
      stock_code: "5212",
      stock_market: "TPEx",
      stock_alias: "凌網",
      exclusive_amount: 1600000,
      award_amount: 1600000,
      is_joint_award: false,
      listed_match_type: "direct",
    },
    {
      is_listed_group: true,
      stock_code: "5212",
      stock_market: "TPEx",
      stock_alias: "凌網",
      exclusive_amount: 2400000,
      award_amount: 2400000,
      is_joint_award: false,
      listed_match_type: "subsidiary",
    },
    {
      is_listed_group: true,
      stock_code: "2412",
      stock_market: "TWSE",
      stock_alias: "中華電",
      exclusive_amount: 50000000,
      award_amount: 50000000,
      is_joint_award: false,
      listed_match_type: "direct",
    },
    {
      is_listed_group: true,
      stock_code: "1605",
      stock_market: "TWSE",
      stock_alias: "華新",
      exclusive_amount: null,
      award_amount: 26380339335,
      is_joint_award: true,
      listed_match_type: "direct",
    },
  ];

  const byAmount = buildListedTickerChips(rows, "amount_desc");
  assert.deepEqual(
    byAmount.map((c) => c.code),
    ["2412", "5212", "1605"],
  );
  assert.equal(byAmount[1].exclusiveTotal, 4000000);
  assert.equal(byAmount[2].maxTenderAmount, 26380339335);

  const byWins = buildListedTickerChips(rows, "wins_desc");
  assert.equal(byWins[0].code, "5212");

  const byCode = buildListedTickerChips(rows, "code_asc");
  assert.deepEqual(
    byCode.map((c) => c.code),
    ["1605", "2412", "5212"],
  );
});

test("Regression: formatCompactMoney empty/zero, null-safe ascending sorts, CSV formula injection, and plain-JSON fallback", async () => {
  assert.equal(formatCompactMoney(""), "-");
  assert.equal(formatCompactMoney(null), "-");
  assert.equal(formatCompactMoney(0), "0 元");

  // budget_asc places null budgets after real budgets
  const openSorted = filterOpenTenders(
    [
      { date: "20261230", title: "A", budget_amount: null },
      { date: "20261230", title: "B", budget_amount: 500000 },
      { date: "20261230", title: "C", budget_amount: 100000 },
    ],
    { sortBy: "budget_asc" },
  );
  assert.deepEqual(
    openSorted.map((x) => x.title),
    ["C", "B", "A"],
  );

  // floor_asc places null floor_ratio after real ratios
  const floorSorted = filterAwardWinners(
    [
      { date: "20261230", is_listed_group: true, title: "NoFloor", floor_ratio: null },
      { date: "20261230", is_listed_group: true, title: "High", floor_ratio: 98.5 },
      { date: "20261230", is_listed_group: true, title: "Low", floor_ratio: 84.2 },
    ],
    { listedMode: "all", sortBy: "floor_asc" },
  );
  assert.deepEqual(
    floorSorted.map((x) => x.title),
    ["Low", "High", "NoFloor"],
  );

  // CSV escapes spreadsheet formula prefixes
  const csv = awardsToCsv([
    {
      date: "20261230",
      company_name: "=HYPERLINK(\"http://evil\")",
      title: "+1+2",
      award_amount: 1000,
    },
  ]);
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes("'+1+2"));

  // Plain JSON served for a .json.gz URL must decode without "Body has already been read"
  clearRegistrationCache();
  const plainRec = await fetchCompanyRegistration("89814986", {
    fetchImpl: async () =>
      new Response(JSON.stringify({ records: { "89814986": { name: "測試公司", status: "核准設立" } } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  assert.equal(plainRec?.name, "測試公司");
});

