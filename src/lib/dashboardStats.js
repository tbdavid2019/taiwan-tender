/**
 * Pure analytics computations for the Taiwan Tender Market Dashboard.
 */

export const CATEGORY_META = [
  { key: "eng", label: "工程類", shortLabel: "工程", color: "#D97706", bg: "bg-amber-600" },
  { key: "goods", label: "財物類", shortLabel: "財物", color: "#059669", bg: "bg-emerald-600" },
  { key: "svc", label: "勞務類", shortLabel: "勞務", color: "#2563EB", bg: "bg-blue-600" },
  { key: "other", label: "其他", shortLabel: "其他", color: "#9CA3AF", bg: "bg-stone-400" },
];

export const WEEKDAY_LABELS = {
  1: "週一",
  2: "週二",
  3: "週三",
  4: "週四",
  5: "週五",
  6: "週六",
  7: "週日",
};

function median(values) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function percentile(values, p) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const idx = Math.min(nums.length - 1, Math.max(0, Math.floor(p * (nums.length - 1))));
  return nums[idx];
}

export function sliceDailyByWindow(daily, windowKey = "30d") {
  const rows = Array.isArray(daily) ? daily : [];
  if (windowKey === "30d") {
    const withAwards = rows.filter((r) => (r.aw || 0) > 0);
    return withAwards.slice(-30);
  }
  if (windowKey === "90d") {
    const withAwards = rows.filter((r) => (r.aw || 0) > 0);
    return withAwards.slice(-90);
  }
  if (/^\d{4}$/.test(String(windowKey))) {
    const prefix = String(windowKey);
    return rows.filter((r) => String(r.d || "").startsWith(prefix) && (r.tot || 0) > 0);
  }
  return rows.filter((r) => (r.tot || 0) > 0);
}

export function computeWindowSummary(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const activeAwardDays = list.filter((r) => (r.aw || 0) > 0);
  let totalAwards = 0;
  let totalFailed = 0;
  let totalSolicitations = 0;
  let totalNotices = 0;
  let totalAmount = 0;
  let singleSum = 0;
  let compSum = 0;
  let frSum = 0;
  let frCnt = 0;

  const catTotals = {
    eng: [0, 0],
    goods: [0, 0],
    svc: [0, 0],
    other: [0, 0],
  };

  let peakDay = null;
  let troughDay = null;

  for (const r of list) {
    const aw = Number(r.aw || 0);
    const fail = Number(r.fail || 0);
    const sol = Number(r.sol || 0);
    const tot = Number(r.tot || 0);
    const amt = Number(r.amt || 0);

    totalAwards += aw;
    totalFailed += fail;
    totalSolicitations += sol;
    totalNotices += tot;
    totalAmount += amt;
    singleSum += Number(r.single || 0);
    compSum += Number(r.comp || 0);
    frSum += Number(r.fr_sum || 0);
    frCnt += Number(r.fr_cnt || 0);

    for (const key of ["eng", "goods", "svc", "other"]) {
      const pair = Array.isArray(r[key]) ? r[key] : [0, 0];
      catTotals[key][0] += Number(pair[0] || 0);
      catTotals[key][1] += Number(pair[1] || 0);
    }

    if (aw > 0) {
      if (!peakDay || amt > peakDay.amt) {
        peakDay = { d: r.d, amt, aw, max_a: Number(r.max_a || 0) };
      }
      if (aw >= 50 && (!troughDay || amt < troughDay.amt)) {
        troughDay = { d: r.d, amt, aw, max_a: Number(r.max_a || 0) };
      }
    }
  }

  const dailyAmounts = activeAwardDays.map((r) => Number(r.amt || 0));
  const avgDailyAmount = activeAwardDays.length > 0 ? totalAmount / activeAwardDays.length : 0;
  const medianDailyAmount = median(dailyAmounts);
  const p90DailyAmount = percentile(dailyAmounts, 0.9);
  const avgDailyAwards = activeAwardDays.length > 0 ? totalAwards / activeAwardDays.length : 0;

  const decidedTotal = totalAwards + totalFailed;
  const awardSuccessRate = decidedTotal > 0 ? (totalAwards / decidedTotal) * 100 : null;
  const awardNoticeShare = totalNotices > 0 ? (totalAwards / totalNotices) * 100 : 0;
  const solicitationNoticeShare = totalNotices > 0 ? (totalSolicitations / totalNotices) * 100 : 0;
  const failedNoticeShare = totalNotices > 0 ? (totalFailed / totalNotices) * 100 : 0;

  const singleBidRate = compSum > 0 ? (singleSum / compSum) * 100 : null;
  const avgFloorRatio = frCnt > 0 ? frSum / frCnt : null;

  const spikeThreshold = medianDailyAmount > 0 ? medianDailyAmount * 2 : Infinity;
  const spikeDays = activeAwardDays.filter((r) => Number(r.amt || 0) >= spikeThreshold);

  const categories = CATEGORY_META.map((meta) => {
    const [count, amount] = catTotals[meta.key];
    return {
      ...meta,
      count,
      amount,
      countPct: totalAwards > 0 ? (count / totalAwards) * 100 : 0,
      amountPct: totalAmount > 0 ? (amount / totalAmount) * 100 : 0,
      avgPerTender: count > 0 ? amount / count : 0,
    };
  });

  return {
    days: list.length,
    awardDays: activeAwardDays.length,
    totalAwards,
    totalFailed,
    totalSolicitations,
    totalNotices,
    totalAmount,
    avgDailyAmount,
    medianDailyAmount,
    p90DailyAmount,
    avgDailyAwards,
    peakDay,
    troughDay,
    awardSuccessRate,
    awardNoticeShare,
    solicitationNoticeShare,
    failedNoticeShare,
    singleBidRate,
    avgFloorRatio,
    floorSampleCount: frCnt,
    spikeDaysCount: spikeDays.length,
    spikeThreshold,
    categories,
  };
}

export function aggregateBuckets(rows, granularity = "day") {
  const list = Array.isArray(rows) ? rows : [];
  if (granularity === "day") {
    return list.map((r) => ({
      key: r.d,
      label: `${String(r.d).slice(4, 6)}/${String(r.d).slice(6, 8)}`,
      fullLabel: `${String(r.d).slice(0, 4)}-${String(r.d).slice(4, 6)}-${String(r.d).slice(6, 8)} (${WEEKDAY_LABELS[r.dow] || ""})`,
      dateForJump: r.d,
      days: 1,
      tot: Number(r.tot || 0),
      sol: Number(r.sol || 0),
      aw: Number(r.aw || 0),
      fail: Number(r.fail || 0),
      amt: Number(r.amt || 0),
      eng: [Number(r.eng?.[0] || 0), Number(r.eng?.[1] || 0)],
      goods: [Number(r.goods?.[0] || 0), Number(r.goods?.[1] || 0)],
      svc: [Number(r.svc?.[0] || 0), Number(r.svc?.[1] || 0)],
      other: [Number(r.other?.[0] || 0), Number(r.other?.[1] || 0)],
      single: Number(r.single || 0),
      comp: Number(r.comp || 0),
      fr_sum: Number(r.fr_sum || 0),
      fr_cnt: Number(r.fr_cnt || 0),
      max_a: Number(r.max_a || 0),
    }));
  }

  const bucketMap = new Map();
  for (const r of list) {
    const dStr = String(r.d || "");
    if (dStr.length !== 8) continue;
    let bKey;
    let bLabel;
    let bFull;
    if (granularity === "month") {
      bKey = dStr.slice(0, 6);
      bLabel = `${dStr.slice(2, 4)}/${dStr.slice(4, 6)}`;
      bFull = `${dStr.slice(0, 4)} 年 ${Number(dStr.slice(4, 6))} 月`;
    } else {
      // ISO week Monday anchor in UTC
      const dt = new Date(Date.UTC(Number(dStr.slice(0, 4)), Number(dStr.slice(4, 6)) - 1, Number(dStr.slice(6, 8))));
      const dow = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() - (dow - 1));
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
      const day = String(dt.getUTCDate()).padStart(2, "0");
      bKey = `${y}${m}${day}`;
      bLabel = `${m}/${day}`;
      bFull = `${y}-${m}-${day} 當週`;
    }
    if (!bucketMap.has(bKey)) {
      bucketMap.set(bKey, {
        key: bKey,
        label: bLabel,
        fullLabel: bFull,
        dateForJump: dStr,
        days: 0,
        tot: 0,
        sol: 0,
        aw: 0,
        fail: 0,
        amt: 0,
        eng: [0, 0],
        goods: [0, 0],
        svc: [0, 0],
        other: [0, 0],
        single: 0,
        comp: 0,
        fr_sum: 0,
        fr_cnt: 0,
        max_a: 0,
      });
    }
    const b = bucketMap.get(bKey);
    b.days += 1;
    b.dateForJump = dStr;
    b.tot += Number(r.tot || 0);
    b.sol += Number(r.sol || 0);
    b.aw += Number(r.aw || 0);
    b.fail += Number(r.fail || 0);
    b.amt += Number(r.amt || 0);
    for (const k of ["eng", "goods", "svc", "other"]) {
      b[k][0] += Number(r[k]?.[0] || 0);
      b[k][1] += Number(r[k]?.[1] || 0);
    }
    b.single += Number(r.single || 0);
    b.comp += Number(r.comp || 0);
    b.fr_sum += Number(r.fr_sum || 0);
    b.fr_cnt += Number(r.fr_cnt || 0);
    if (Number(r.max_a || 0) > b.max_a) {
      b.max_a = Number(r.max_a || 0);
    }
  }
  return [...bucketMap.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function enrichChartSeries(buckets, maPeriod = 7) {
  const amounts = buckets.filter((b) => b.aw > 0).map((b) => b.amt);
  const med = median(amounts);

  return buckets.map((b, idx) => {
    const start = Math.max(0, idx - maPeriod + 1);
    const slice = buckets.slice(start, idx + 1);
    const maAmt = slice.reduce((acc, x) => acc + x.amt, 0) / slice.length;
    const maAw = slice.reduce((acc, x) => acc + x.aw, 0) / slice.length;
    const decided = b.aw + b.fail;
    const successRate = decided > 0 ? (b.aw / decided) * 100 : null;
    const otherNotice = Math.max(0, b.tot - b.aw - b.sol - b.fail);
    const noticeDenom = b.aw + b.sol + b.fail + otherNotice;
    return {
      ...b,
      maAmt,
      maAw,
      successRate,
      otherNotice,
      noticePct: {
        aw: noticeDenom > 0 ? (b.aw / noticeDenom) * 100 : 0,
        sol: noticeDenom > 0 ? (b.sol / noticeDenom) * 100 : 0,
        fail: noticeDenom > 0 ? (b.fail / noticeDenom) * 100 : 0,
        other: noticeDenom > 0 ? (otherNotice / noticeDenom) * 100 : 0,
      },
      catAmtPct: {
        eng: b.amt > 0 ? (b.eng[1] / b.amt) * 100 : 0,
        goods: b.amt > 0 ? (b.goods[1] / b.amt) * 100 : 0,
        svc: b.amt > 0 ? (b.svc[1] / b.amt) * 100 : 0,
        other: b.amt > 0 ? (b.other[1] / b.amt) * 100 : 0,
      },
      catCntPct: {
        eng: b.aw > 0 ? (b.eng[0] / b.aw) * 100 : 0,
        goods: b.aw > 0 ? (b.goods[0] / b.aw) * 100 : 0,
        svc: b.aw > 0 ? (b.svc[0] / b.aw) * 100 : 0,
        other: b.aw > 0 ? (b.other[0] / b.aw) * 100 : 0,
      },
      singleRate: b.comp > 0 ? (b.single / b.comp) * 100 : null,
      floorAvg: b.fr_cnt > 0 ? b.fr_sum / b.fr_cnt : null,
      isSpike: med > 0 && b.amt >= med * 2,
    };
  });
}

export function computeWeekdayStats(rows) {
  const byDow = new Map();
  for (let d = 1; d <= 5; d += 1) {
    byDow.set(d, { dow: d, label: WEEKDAY_LABELS[d], days: 0, totalAmt: 0, totalAw: 0, amounts: [] });
  }
  for (const r of rows || []) {
    const dow = Number(r.dow || 0);
    if (!byDow.has(dow) || (r.aw || 0) === 0) continue;
    const entry = byDow.get(dow);
    entry.days += 1;
    entry.totalAmt += Number(r.amt || 0);
    entry.totalAw += Number(r.aw || 0);
    entry.amounts.push(Number(r.amt || 0));
  }
  return [...byDow.values()].map((e) => ({
    dow: e.dow,
    label: e.label,
    days: e.days,
    avgAmount: e.days > 0 ? e.totalAmt / e.days : 0,
    medianAmount: median(e.amounts),
    avgAwards: e.days > 0 ? e.totalAw / e.days : 0,
  }));
}

export function computeMonthlySeasonality(daily) {
  const yearSet = new Set();
  const byYearMonth = {};
  for (const r of daily || []) {
    const dStr = String(r.d || "");
    if (dStr.length !== 8) continue;
    const y = dStr.slice(0, 4);
    const m = Number(dStr.slice(4, 6));
    yearSet.add(y);
    const key = `${y}-${m}`;
    if (!byYearMonth[key]) {
      byYearMonth[key] = { year: y, month: m, days: 0, aw: 0, amt: 0, eng: 0, goods: 0, svc: 0 };
    }
    const cell = byYearMonth[key];
    if ((r.aw || 0) > 0) cell.days += 1;
    cell.aw += Number(r.aw || 0);
    cell.amt += Number(r.amt || 0);
    cell.eng += Number(r.eng?.[1] || 0);
    cell.goods += Number(r.goods?.[1] || 0);
    cell.svc += Number(r.svc?.[1] || 0);
  }
  const years = [...yearSet].sort();
  return {
    years,
    months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    byYearMonth,
  };
}

export function buildMarketInsights(summary, weekdayStats, breakdown) {
  const insights = [];
  if (!summary || summary.totalAwards === 0) return insights;

  // 1. Spike / Pareto explanation for daily volatility
  const megaBucket = (breakdown?.amount_buckets || []).find((b) => b.id === "ge_200m");
  if (megaBucket && summary.totalAmount > 0 && summary.totalAwards > 0) {
    const megaCntPct = (megaBucket.count / summary.totalAwards) * 100;
    const megaAmtPct = (megaBucket.amount / summary.totalAmount) * 100;
    const ratio = summary.medianDailyAmount > 0 ? summary.avgDailyAmount / summary.medianDailyAmount : 1;
    insights.push({
      tag: "為何每日金額起伏劇烈",
      text: `≥2 億巨額標案僅佔總件數 ${megaCntPct.toFixed(2)}%，卻貢獻了 ${megaAmtPct.toFixed(1)}% 的決標金額；導致日均金額為中位數的 ${ratio.toFixed(2)} 倍（共有 ${summary.spikeDaysCount} 天出現 ≥2 倍中位數尖峰）。`,
    });
  }

  // 2. Category structure contrast (Count leader vs Amount leader)
  const coreCats = (summary.categories || []).filter((c) => c.key !== "other");
  const byCnt = [...coreCats].sort((a, b) => b.count - a.count);
  const byAmt = [...coreCats].sort((a, b) => b.amount - a.amount);
  if (byCnt[0] && byAmt[0]) {
    if (byCnt[0].key !== byAmt[0].key) {
      insights.push({
        tag: "件數與金額結構背離",
        text: `件數以「${byCnt[0].label}」最多（佔 ${byCnt[0].countPct.toFixed(1)}%），但金額由「${byAmt[0].label}」主導（佔 ${byAmt[0].amountPct.toFixed(1)}%），單案均價差距明顯。`,
      });
    } else {
      insights.push({
        tag: "類別主力集中",
        text: `「${byAmt[0].label}」同時領先件數（${byAmt[0].countPct.toFixed(1)}%）與金額（${byAmt[0].amountPct.toFixed(1)}%），其次為${byAmt[1]?.label || "其他"}（金額佔 ${byAmt[1]?.amountPct.toFixed(1) || 0}%）。`,
      });
    }
  }

  // 3. Competition vs Floor Price compression
  const b1 = (breakdown?.bidder_buckets || []).find((b) => b.id === "1");
  const b6 = (breakdown?.bidder_buckets || []).find((b) => b.id === "6_plus");
  if (b1?.floor_avg != null && b6?.floor_avg != null) {
    const diff = (b1.floor_avg - b6.floor_avg).toFixed(1);
    insights.push({
      tag: "競爭家數壓價效應",
      text: `獨家投標（1 家）平均得標底價落點為 ${b1.floor_avg.toFixed(1)}%，當投標家數達 6 家以上時降至 ${b6.floor_avg.toFixed(1)}%（價差達 ${diff} 個百分點）。`,
    });
  }

  // 4. Weekday seasonality
  const validDays = (weekdayStats || []).filter((w) => w.days > 0);
  if (validDays.length >= 3) {
    const sorted = [...validDays].sort((a, b) => b.avgAmount - a.avgAmount);
    const hi = sorted[0];
    const lo = sorted[sorted.length - 1];
    if (lo.avgAmount > 0) {
      const pctMore = ((hi.avgAmount - lo.avgAmount) / lo.avgAmount) * 100;
      insights.push({
        tag: "星期公告節奏",
        text: `平日以「${hi.label}」日均決標金額最高、「${lo.label}」相對偏低，兩者相差約 ${pctMore.toFixed(0)}%。`,
      });
    }
  }

  return insights;
}
