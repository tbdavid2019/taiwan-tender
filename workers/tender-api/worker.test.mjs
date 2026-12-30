import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

function createMockDb() {
  const apiKeys = new Map(); // key_hash -> row
  const ledger = [];
  const anonUsage = new Map(); // ip_date_key -> { count, updated_at }

  function prepare(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    return {
      bind(...args) {
        return {
          _sql: normalized,
          _args: args,
          async first() {
            if (normalized.includes("FROM api_keys WHERE device_hash = ?")) {
              const target = args[0];
              for (const row of apiKeys.values()) {
                if (row.device_hash === target) return { ...row };
              }
              return null;
            }
            if (normalized.includes("SELECT COUNT(*) AS cnt FROM api_keys WHERE ip_hash = ?")) {
              const [ipHash, since] = args;
              let cnt = 0;
              for (const row of apiKeys.values()) {
                if (row.ip_hash === ipHash && row.created_at >= since) cnt += 1;
              }
              return { cnt };
            }
            if (normalized.includes("FROM api_keys WHERE key_hash = ?")) {
              const row = apiKeys.get(args[0]);
              return row ? { ...row } : null;
            }
            if (normalized.includes("FROM credit_ledger WHERE key_hash = ? AND reference_id = ?")) {
              const [keyHash, refId] = args;
              const hit = ledger.find((r) => r.key_hash === keyHash && r.reference_id === refId);
              return hit ? { ...hit } : null;
            }
            if (normalized.includes("FROM anon_usage WHERE ip_date_key = ?")) {
              return anonUsage.get(args[0]) ? { ...anonUsage.get(args[0]) } : null;
            }
            if (normalized.startsWith("UPDATE api_keys SET credits_balance = credits_balance - ?")) {
              const [cost1, cost2, today1, today2, nowIso, keyHash, minCredits, today3, today4] = args;
              const row = apiKeys.get(keyHash);
              if (!row || row.status !== "active" || row.credits_balance < minCredits) {
                return null;
              }
              const withinDaily =
                (row.daily_date !== today3 && row.daily_limit > 0) ||
                (row.daily_date === today4 && row.daily_used < row.daily_limit);
              if (!withinDaily) return null;
              row.credits_balance -= cost1;
              row.credits_used += cost2;
              row.daily_used = row.daily_date === today1 ? row.daily_used + 1 : 1;
              row.daily_date = today2;
              row.last_used_at = nowIso;
              return {
                credits_balance: row.credits_balance,
                daily_used: row.daily_used,
                daily_limit: row.daily_limit,
                plan: row.plan,
              };
            }
            if (normalized.startsWith("UPDATE api_keys SET credits_balance = MAX(0, credits_balance + ?)")) {
              const [delta, nextPlan, nextDailyLimit, nextStatus, keyHash] = args;
              const row = apiKeys.get(keyHash);
              if (!row) return null;
              row.credits_balance = Math.max(0, Number(row.credits_balance) + Number(delta));
              row.plan = nextPlan;
              row.daily_limit = nextDailyLimit;
              row.status = nextStatus;
              return {
                credits_balance: row.credits_balance,
                plan: row.plan,
                daily_limit: row.daily_limit,
                status: row.status,
                key_prefix: row.key_prefix,
              };
            }
            if (normalized.startsWith("INSERT INTO anon_usage")) {
              const [ipDateKey, nowIso, limit] = args;
              const cur = anonUsage.get(ipDateKey);
              if (!cur) {
                const fresh = { count: 1, updated_at: nowIso };
                anonUsage.set(ipDateKey, fresh);
                return { count: 1 };
              }
              if (cur.count >= limit) return null;
              cur.count += 1;
              cur.updated_at = nowIso;
              return { count: cur.count };
            }
            return null;
          },
          async all() {
            if (normalized.includes("FROM api_keys WHERE key_prefix = ?")) {
              const matches = [];
              for (const row of apiKeys.values()) {
                if (row.key_prefix === args[0]) matches.push({ key_hash: row.key_hash });
              }
              return { results: matches.slice(0, 2) };
            }
            if (normalized.includes("FROM credit_ledger WHERE key_hash = ?")) {
              const target = args[0];
              return {
                results: ledger
                  .filter((r) => r.key_hash === target)
                  .slice(-10)
                  .reverse(),
              };
            }
            return { results: [] };
          },
          async run() {
            if (normalized.startsWith("INSERT INTO api_keys")) {
              const [key_hash, key_prefix, device_hash, ip_hash, credits_balance, daily_limit, daily_date, created_at] =
                args;
              for (const existing of apiKeys.values()) {
                if (existing.device_hash === device_hash) {
                  throw new Error("UNIQUE constraint failed: api_keys.device_hash");
                }
              }
              apiKeys.set(key_hash, {
                key_hash,
                key_prefix,
                device_hash,
                ip_hash,
                plan: "free_device",
                status: "active",
                credits_balance,
                credits_used: 0,
                daily_limit,
                daily_used: 0,
                daily_date,
                created_at,
                last_used_at: null,
              });
              return { meta: { changes: 1 } };
            }
            if (normalized.startsWith("INSERT INTO credit_ledger")) {
              if (args.length === 4) {
                ledger.push({
                  key_hash: args[0],
                  delta: args[1],
                  balance_after: args[2],
                  reason: "initial_grant",
                  reference_id: null,
                  created_at: args[3],
                });
              } else {
                ledger.push({
                  key_hash: args[0],
                  delta: args[1],
                  balance_after: args[2],
                  reason: args[3],
                  reference_id: args[4],
                  note: args[5],
                  created_at: args[6],
                });
              }
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
      },
    };
  }

  return {
    prepare,
    async batch(stmts) {
      const results = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
    _apiKeys: apiKeys,
    _ledger: ledger,
  };
}

const MOCK_TODAY = {
  schema_version: 1,
  generated_at: "2026-12-30T17:00:00+08:00",
  date: "20261230",
  is_today: true,
  stats: { award_tenders_count: 2, listed_group_winners_count: 1 },
  listed_winners_summary: [{ stock_code: "2412", stock_symbol: "2412.TW" }],
  items: [
    {
      date: "20261230",
      tax_id: "96979933",
      company_name: "中華電信股份有限公司",
      is_listed: true,
      is_listed_group: true,
      listed_match_type: "direct",
      stock_code: "2412",
      stock_market: "TWSE",
      stock_symbol: "2412.TW",
      award_amount: 50000000,
    },
    {
      date: "20261230",
      tax_id: "12345678",
      company_name: "一般公司",
      is_listed: false,
      is_listed_group: false,
      listed_match_type: null,
      award_amount: 100000,
    },
  ],
};

const MOCK_RECENT = {
  schema_version: 1,
  generated_at: "2026-12-30T17:00:00+08:00",
  dates: ["20261230", "20261229", "20261228"],
  daily_stats: [
    { date: "20261230", listed_group_winners_count: 10 },
    { date: "20261229", listed_group_winners_count: 8 },
    { date: "20261228", listed_group_winners_count: 5 },
  ],
  items: [
    { date: "20261230", stock_code: "2412", is_listed_group: true },
    { date: "20261229", stock_code: "2330", is_listed_group: true },
    { date: "20261228", stock_code: "1605", is_listed_group: true },
  ],
};

test("Jina-style device key lifecycle: issue once per device, meter credits, enforce 402, topup, and anonymous trial cap", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    const body = s.includes("recent_listed_awards") ? MOCK_RECENT : MOCK_TODAY;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const db = createMockDb();
    const env = {
      DB: db,
      REQUIRE_KEY: "false",
      FREE_INITIAL_CREDITS: "2",
      FREE_DAILY_LIMIT: "10",
      ANON_DAILY_LIMIT: "2",
      MAX_KEYS_PER_IP_PER_DAY: "3",
      ADMIN_SECRET: "super-secret-admin-token",
    };

    // 1. Anonymous trial works up to ANON_DAILY_LIMIT=2, then 429
    const anon1 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today?listed=group", {
        headers: { "CF-Connecting-IP": "1.2.3.4" },
      }),
      env,
      {},
    );
    assert.equal(anon1.status, 200);
    assert.equal(anon1.headers.get("X-API-Mode"), "trial-no-key");
    assert.equal(anon1.headers.get("Cache-Control"), "no-store");
    const anon1Body = await anon1.json();
    assert.equal(anon1Body.count, 1);
    assert.equal(anon1Body.items[0].stock_code, "2412");

    const anon2 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today?listed=", {
        headers: { "CF-Connecting-IP": "1.2.3.4" },
      }),
      env,
      {},
    );
    assert.equal(anon2.status, 200);
    const anon2Body = await anon2.json();
    assert.equal(anon2Body.filtered, false);

    const anon3 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { "CF-Connecting-IP": "1.2.3.4" },
      }),
      env,
      {},
    );
    assert.equal(anon3.status, 429);

    // 2. Issue a device key (1 device -> 1 key)
    const issue1 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" },
        body: JSON.stringify({ device_id: "device-abc-12345678" }),
      }),
      env,
      {},
    );
    assert.equal(issue1.status, 201);
    const issuedData = await issue1.json();
    assert.equal(issuedData.issued, true);
    assert.ok(issuedData.api_key.startsWith("tt_live_"));
    assert.equal(issuedData.credits_balance, 2);

    // Re-issuing for the same device must NOT mint a second free key
    const issueDup = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.2.3.4" },
        body: JSON.stringify({ device_id: "device-abc-12345678" }),
      }),
      env,
      {},
    );
    assert.equal(issueDup.status, 200);
    const dupData = await issueDup.json();
    assert.equal(dupData.already_exists, true);
    assert.equal(dupData.api_key, undefined);

    // 3. Keyed calls deduct credits until 402 Payment Required
    const k1 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today?stock_code=2412", {
        headers: { Authorization: `Bearer ${issuedData.api_key}` },
      }),
      env,
      {},
    );
    assert.equal(k1.status, 200);
    assert.equal(k1.headers.get("X-Credits-Remaining"), "1");

    const k2 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/recent-listed?days=2", {
        headers: { "X-API-Key": issuedData.api_key },
      }),
      env,
      {},
    );
    assert.equal(k2.status, 200);
    assert.equal(k2.headers.get("X-Credits-Remaining"), "0");
    const recentBody = await k2.json();
    assert.equal(recentBody.dates.length, 2);
    assert.equal(recentBody.daily_stats.length, 2);

    const k3 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { Authorization: `Bearer ${issuedData.api_key}` },
      }),
      env,
      {},
    );
    assert.equal(k3.status, 402);

    // 4. Admin top-up restores credits, upgrades plan, and is idempotent on reference_id
    const topupRes = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/admin/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Secret": "super-secret-admin-token",
        },
        body: JSON.stringify({ api_key: issuedData.api_key, credits: 5000, reference_id: "order_001" }),
      }),
      env,
      {},
    );
    assert.equal(topupRes.status, 200);
    const topupData = await topupRes.json();
    assert.equal(topupData.credits_balance, 5000);
    assert.equal(topupData.plan, "pro");
    assert.equal(topupData.idempotent_replay, false);

    const replayRes = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/admin/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Secret": "super-secret-admin-token",
        },
        body: JSON.stringify({ api_key: issuedData.api_key, credits: 5000, reference_id: "order_001" }),
      }),
      env,
      {},
    );
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.equal(replayData.idempotent_replay, true);
    assert.equal(replayData.credits_balance, 5000);

    // 5. Key works again & /v1/keys/me shows ledger
    const k4 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { Authorization: `Bearer ${issuedData.api_key}` },
      }),
      env,
      {},
    );
    assert.equal(k4.status, 200);
    assert.equal(k4.headers.get("X-Credits-Remaining"), "4999");

    const meRes = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/me", {
        headers: { Authorization: `Bearer ${issuedData.api_key}` },
      }),
      env,
      {},
    );
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.credits_balance, 4999);
    assert.equal(meData.plan, "pro");
    assert.equal(meData.recent_ledger.length, 2);

    // 6. Flipping REQUIRE_KEY=true blocks unauthenticated calls with 401
    const strictRes = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today"),
      { ...env, REQUIRE_KEY: "true" },
      {},
    );
    assert.equal(strictRes.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Hardening: 502 upstream errors do NOT charge credits, 405 returns Allow, query validation rejects bad params, negative topup preserves daily_limit & status", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const db = createMockDb();
    const env = {
      DB: db,
      REQUIRE_KEY: "false",
      FREE_INITIAL_CREDITS: "5",
      FREE_DAILY_LIMIT: "10",
      ANON_DAILY_LIMIT: "5",
      MAX_KEYS_PER_IP_PER_DAY: "3",
      ADMIN_SECRET: "super-secret-admin-token",
    };

    // Wrong HTTP method returns 405 + Allow
    const wrongMethod = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/issue", { method: "GET" }),
      env,
      {},
    );
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("Allow"), "POST, OPTIONS");

    // Issue a key
    const issueRes = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "9.9.9.9" },
        body: JSON.stringify({ device_id: "device-hardening-999" }),
      }),
      env,
      {},
    );
    const { api_key: key } = await issueRes.json();

    // Invalid query param fails with 400 and does NOT charge
    const badQuery = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today?listed=bogus", {
        headers: { Authorization: `Bearer ${key}` },
      }),
      env,
      {},
    );
    assert.equal(badQuery.status, 400);

    // Upstream 500 -> Gateway 502 and MUST NOT charge credits
    globalThis.fetch = async () => new Response("upstream boom", { status: 500 });
    const upstreamFail = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { Authorization: `Bearer ${key}` },
      }),
      env,
      {},
    );
    assert.equal(upstreamFail.status, 502);

    const meAfter502 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/keys/me", {
        headers: { Authorization: `Bearer ${key}` },
      }),
      env,
      {},
    );
    const meData = await meAfter502.json();
    assert.equal(meData.credits_balance, 5);
    assert.equal(meData.daily_used, 0);

    // Negative clawback preserves daily_limit (does not bump to 5000) and supports explicit daily_limit=0 / status=suspended
    const clawback = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/admin/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Secret": "super-secret-admin-token",
        },
        body: JSON.stringify({ api_key: key, credits: -2, status: "suspended" }),
      }),
      env,
      {},
    );
    assert.equal(clawback.status, 200);
    const cbBody = await clawback.json();
    assert.equal(cbBody.credits_balance, 3);
    assert.equal(cbBody.daily_limit, 10);
    assert.equal(cbBody.status, "suspended");

    // Second clawback must NOT reactivate suspended key
    const clawback2 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/admin/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Secret": "super-secret-admin-token",
        },
        body: JSON.stringify({ api_key: key, credits: -1, daily_limit: 0 }),
      }),
      env,
      {},
    );
    assert.equal(clawback2.status, 200);
    const cb2Body = await clawback2.json();
    assert.equal(cb2Body.credits_balance, 2);
    assert.equal(cb2Body.daily_limit, 0);
    assert.equal(cb2Body.status, "suspended");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
