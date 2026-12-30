import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateBuckets,
  buildMarketInsights,
  computeMonthlySeasonality,
  computeWeekdayStats,
  computeWindowSummary,
  enrichChartSeries,
  sliceDailyByWindow,
} from "./dashboardStats.js";

const SAMPLE_DAILY = [
  {
    d: "20251229",
    dow: 1,
    tot: 2000,
    sol: 800,
    aw: 1000,
    fail: 200,
    amt: 10_000_000_000,
    eng: [200, 5_000_000_000],
    goods: [300, 2_000_000_000],
    svc: [450, 2_800_000_000],
    other: [50, 200_000_000],
    single: 400,
    comp: 900,
    fr_sum: 9200,
    fr_cnt: 100,
    max_a: 1_500_000_000,
  },
  {
    d: "20261229",
    dow: 2,
    tot: 2500,
    sol: 1000,
    aw: 1200,
    fail: 300,
    amt: 12_000_000_000,
    eng: [300, 6_000_000_000],
    goods: [400, 3_000_000_000],
    svc: [500, 3_000_000_000],
    other: [0, 0],
    single: 500,
    comp: 1000,
    fr_sum: 9000,
    fr_cnt: 100,
    max_a: 2_000_000_000,
  },
  {
    d: "20261230",
    dow: 3,
    tot: 3000,
    sol: 1200,
    aw: 1500,
    fail: 300,
    amt: 45_000_000_000,
    eng: [400, 15_000_000_000],
    goods: [600, 25_000_000_000],
    svc: [500, 5_000_000_000],
    other: [0, 0],
    single: 600,
    comp: 1200,
    fr_sum: 9400,
    fr_cnt: 100,
    max_a: 26_000_000_000,
  },
];

test("sliceDailyByWindow and computeWindowSummary compute KPIs, category shares, and spikes", () => {
  const y2026 = sliceDailyByWindow(SAMPLE_DAILY, "2026");
  assert.equal(y2026.length, 2);

  const summary = computeWindowSummary(SAMPLE_DAILY);
  assert.equal(summary.totalAwards, 3700);
  assert.equal(summary.totalFailed, 800);
  assert.equal(summary.totalAmount, 67_000_000_000);
  assert.equal(summary.peakDay.d, "20261230");
  assert.equal(summary.spikeDaysCount, 1); // 45B >= 2 * 12B median
  assert.ok(Math.abs(summary.awardSuccessRate - (3700 / 4500) * 100) < 0.01);
  assert.ok(Math.abs(summary.avgFloorRatio - 92.0) < 0.01);

  const svc = summary.categories.find((c) => c.key === "svc");
  assert.equal(svc.count, 1450);
  assert.equal(svc.amount, 10_800_000_000);
});

test("aggregateBuckets and enrichChartSeries compute moving averages and notice/category percentages", () => {
  const dailyBuckets = aggregateBuckets(SAMPLE_DAILY, "day");
  const series = enrichChartSeries(dailyBuckets, 2);
  assert.equal(series.length, 3);
  assert.equal(series[2].maAmt, (12_000_000_000 + 45_000_000_000) / 2);
  assert.equal(series[2].isSpike, true);
  assert.ok(Math.abs(series[2].noticePct.aw - 50) < 0.01);
  assert.ok(Math.abs(series[2].catAmtPct.goods - (25 / 45) * 100) < 0.01);

  const monthly = aggregateBuckets(SAMPLE_DAILY, "month");
  assert.equal(monthly.length, 2);
  assert.equal(monthly[1].key, "202612");
  assert.equal(monthly[1].aw, 2700);
});

test("weekday stats, monthly seasonality, and automated insights work cleanly", () => {
  const weekdays = computeWeekdayStats(SAMPLE_DAILY);
  assert.equal(weekdays.length, 5);
  assert.equal(weekdays[2].avgAmount, 45_000_000_000);

  const season = computeMonthlySeasonality(SAMPLE_DAILY);
  assert.deepEqual(season.years, ["2025", "2026"]);
  assert.equal(season.byYearMonth["2026-12"].amt, 57_000_000_000);

  const summary = computeWindowSummary(SAMPLE_DAILY);
  const insights = buildMarketInsights(summary, weekdays, {
    amount_buckets: [{ id: "ge_200m", count: 10, amount: 30_000_000_000 }],
    bidder_buckets: [
      { id: "1", floor_avg: 97.5 },
      { id: "6_plus", floor_avg: 85.0 },
    ],
  });
  assert.ok(insights.length >= 3);
});
