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
            if (normalized.includes("FROM api_keys WHERE key_prefix = ?")) {
              for (const row of apiKeys.values()) {
                if (row.key_prefix === args[0]) return { ...row };
              }
              return null;
            }
            if (normalized.includes("FROM anon_usage WHERE ip_date_key = ?")) {
              return anonUsage.get(args[0]) ? { ...anonUsage.get(args[0]) } : null;
            }
            return null;
          },
          async all() {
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
                ledger.push({ key_hash: args[0], delta: args[1], balance_after: args[2], reason: "initial_grant", created_at: args[3] });
              } else {
                ledger.push({
                  key_hash: args[0],
                  delta: args[1],
                  balance_after: args[2],
                  reason: "topup",
                  reference_id: args[3],
                  note: args[4],
                  created_at: args[5],
                });
              }
              return { meta: { changes: 1 } };
            }
            if (normalized.startsWith("UPDATE api_keys SET credits_balance = credits_balance - ?")) {
              const [cost1, cost2, today1, today2, nowIso, keyHash, minCredits] = args;
              const row = apiKeys.get(keyHash);
              if (!row || row.status !== "active" || row.credits_balance < minCredits) {
                return { meta: { changes: 0 } };
              }
              row.credits_balance -= cost1;
              row.credits_used += cost2;
              row.daily_used = row.daily_date === today1 ? row.daily_used + 1 : 1;
              row.daily_date = today2;
              row.last_used_at = nowIso;
              return { meta: { changes: 1 } };
            }
            if (normalized.startsWith("UPDATE api_keys SET credits_balance = ?")) {
              const [nextBalance, nextPlan, nextDailyLimit, keyHash] = args;
              const row = apiKeys.get(keyHash);
              if (!row) return { meta: { changes: 0 } };
              row.credits_balance = nextBalance;
              row.plan = nextPlan;
              row.daily_limit = nextDailyLimit;
              row.status = "active";
              return { meta: { changes: 1 } };
            }
            if (normalized.startsWith("INSERT INTO anon_usage")) {
              const [ipDateKey, nowIso] = args;
              const cur = anonUsage.get(ipDateKey) || { count: 0, updated_at: nowIso };
              cur.count += 1;
              cur.updated_at = nowIso;
              anonUsage.set(ipDateKey, cur);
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

test("Jina-style device key lifecycle: issue once per device, meter credits, enforce 402, topup, and anonymous trial cap", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(MOCK_TODAY), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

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
    const anon1Body = await anon1.json();
    assert.equal(anon1Body.count, 1);
    assert.equal(anon1Body.items[0].stock_code, "2412");

    const anon2 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { "CF-Connecting-IP": "1.2.3.4" },
      }),
      env,
      {},
    );
    assert.equal(anon2.status, 200);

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
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { "X-API-Key": issuedData.api_key },
      }),
      env,
      {},
    );
    assert.equal(k2.status, 200);
    assert.equal(k2.headers.get("X-Credits-Remaining"), "0");

    const k3 = await worker.fetch(
      new Request("https://tender-api.david888.com/v1/awards/today", {
        headers: { Authorization: `Bearer ${issuedData.api_key}` },
      }),
      env,
      {},
    );
    assert.equal(k3.status, 402);

    // 4. Admin top-up restores credits and upgrades plan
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
