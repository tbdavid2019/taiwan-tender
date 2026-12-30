/**
 * Taiwan Tender API Gateway (Cloudflare Workers + D1)
 *
 * Jina-style device-bound API key architecture:
 * - Each device can mint 1 free API key (tt_live_*) with starter credits (default 1,000).
 * - Currently runs in transition/trial mode (REQUIRE_KEY=false): unauthenticated requests
 *   are allowed under a strict per-IP daily quota (default 30/day), while keyed requests
 *   unlock higher daily limits and per-key credit tracking.
 * - Flipping REQUIRE_KEY=true enforces mandatory API keys without code changes.
 * - Ready for future credit top-up via POST /v1/admin/topup (D1 credit_ledger audit log).
 */

const DEFAULT_UPSTREAM_INTEL =
  "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/intel-latest/data/intel";
const DEFAULT_UPSTREAM_LISTED =
  "https://taiwan-company-network.david888.com/api/v1/listed-by-tax-id.json";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key, X-Device-Id, X-Admin-Secret",
  "Access-Control-Expose-Headers":
    "X-API-Mode, X-API-Key-Plan, X-Credits-Cost, X-Credits-Remaining, X-RateLimit-Limit, X-RateLimit-Remaining",
};

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function taipeiDateString(now = new Date()) {
  const utcMs = now.getTime() + 8 * 60 * 60 * 1000;
  return new Date(utcMs).toISOString().slice(0, 10);
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function generateApiKey() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `tt_live_${hex}`;
}

async function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ha = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(a)));
  const hb = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(b)));
  let diff = 0;
  for (let i = 0; i < ha.length; i += 1) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

export function extractApiKey(request, url) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerKey = (request.headers.get("X-API-Key") || "").trim();
  if (headerKey) return headerKey;
  const queryKey = (url.searchParams.get("api_key") || "").trim();
  if (queryKey) return queryKey;
  return "";
}

function getClientIp(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "0.0.0.0"
  );
}

function parseIntEnv(val, fallback) {
  const n = Number.parseInt(String(val ?? ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function applyAwardFilters(items, params) {
  const listed = (params.get("listed") || "").trim().toLowerCase();
  const market = (params.get("market") || "").trim().toUpperCase();
  const matchType = (params.get("match_type") || "").trim().toLowerCase();
  const stockCode = (params.get("stock_code") || "").trim().toUpperCase();
  const taxIdRaw = (params.get("tax_id") || "").replace(/\D/g, "");
  const taxId = taxIdRaw ? taxIdRaw.padStart(8, "0") : "";
  const minAmount = Number(params.get("min_amount") || 0) || 0;
  const category = (params.get("category") || "").trim();
  const limitRaw = Number.parseInt(params.get("limit") || "", 10);

  let out = (items || []).filter((item) => {
    if (listed === "direct" && !item.is_listed) return false;
    if ((listed === "1" || listed === "true" || listed === "group") && !item.is_listed_group) {
      return false;
    }
    if (market && String(item.stock_market || "").toUpperCase() !== market) return false;
    if (matchType && String(item.listed_match_type || "").toLowerCase() !== matchType) return false;
    if (stockCode && String(item.stock_code || "").toUpperCase() !== stockCode) return false;
    if (taxId && String(item.tax_id || "") !== taxId) return false;
    if (category && String(item.category || "") !== category) return false;
    if (minAmount > 0) {
      const amt = Number(item.exclusive_amount ?? item.winner_amount ?? item.award_amount ?? 0);
      if (amt < minAmount) return false;
    }
    return true;
  });

  if (Number.isFinite(limitRaw) && limitRaw > 0) {
    out = out.slice(0, Math.min(limitRaw, 5000));
  }
  return out;
}

async function fetchUpstreamJson(targetUrl, cacheTtlSec = 300) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheReq = new Request(targetUrl, { method: "GET" });
  if (cache) {
    const hit = await cache.match(cacheReq);
    if (hit) {
      return hit.json();
    }
  }
  const upstreamRes = await fetch(targetUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": "taiwan-tender-api/1.0",
    },
  });
  if (!upstreamRes.ok) {
    throw new Error(`Upstream HTTP ${upstreamRes.status}`);
  }
  const text = await upstreamRes.text();
  const data = JSON.parse(text);
  if (cache) {
    const toCache = new Response(text, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${cacheTtlSec}`,
      },
    });
    await cache.put(cacheReq, toCache);
  }
  return data;
}

async function handleIssueKey(request, env) {
  let body = {};
  try {
    if (request.headers.get("Content-Type")?.includes("application/json")) {
      body = await request.json();
    }
  } catch {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為合法 JSON" }, 400);
  }

  const rawDeviceId = String(body.device_id || request.headers.get("X-Device-Id") || "").trim();
  if (rawDeviceId.length < 8 || rawDeviceId.length > 128) {
    return jsonResponse(
      {
        error: "invalid_device_id",
        message: "請提供有效的裝置識別碼 device_id（8–128 字元）",
      },
      400,
    );
  }

  const pepper = String(env.KEY_PEPPER || "taiwan-tender-api-v1-salt");
  const deviceHash = await sha256Hex(`dev:${pepper}:${rawDeviceId}`);
  const ipHash = await sha256Hex(`ip:${pepper}:${getClientIp(request)}`);

  const existing = await env.DB.prepare(
    `SELECT key_prefix, plan, status, credits_balance, credits_used, daily_limit, daily_used, daily_date, created_at, last_used_at
     FROM api_keys WHERE device_hash = ? LIMIT 1`,
  )
    .bind(deviceHash)
    .first();

  const today = taipeiDateString();
  if (existing) {
    const dailyUsed = existing.daily_date === today ? existing.daily_used : 0;
    return jsonResponse({
      issued: false,
      already_exists: true,
      key_prefix: existing.key_prefix,
      plan: existing.plan,
      status: existing.status,
      credits_balance: existing.credits_balance,
      credits_used: existing.credits_used,
      daily_limit: existing.daily_limit,
      daily_used: dailyUsed,
      daily_remaining: Math.max(0, existing.daily_limit - dailyUsed),
      created_at: existing.created_at,
      last_used_at: existing.last_used_at,
      message: "此裝置已領取過 API Key（每裝置限領 1 組免費試用 Key）。請使用已保存的 Key，未來可直接對此 Key 儲值。",
    });
  }

  const maxPerIpPerDay = parseIntEnv(env.MAX_KEYS_PER_IP_PER_DAY, 3);
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const ipCountRow = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM api_keys WHERE ip_hash = ? AND created_at >= ?`,
  )
    .bind(ipHash, since24h)
    .first();

  if (Number(ipCountRow?.cnt || 0) >= maxPerIpPerDay) {
    return jsonResponse(
      {
        error: "ip_key_limit_reached",
        message: "此網路位址於 24 小時內領取 Key 次數已達上限，請稍後再試或使用既有 Key。",
      },
      429,
    );
  }

  const rawKey = generateApiKey();
  const keyHash = await sha256Hex(rawKey);
  const keyPrefix = `${rawKey.slice(0, 14)}...`;
  const initialCredits = parseIntEnv(env.FREE_INITIAL_CREDITS, 1000);
  const dailyLimit = parseIntEnv(env.FREE_DAILY_LIMIT, 200);
  const nowIso = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO api_keys (
        key_hash, key_prefix, device_hash, ip_hash, plan, status,
        credits_balance, credits_used, daily_limit, daily_used, daily_date, created_at
      ) VALUES (?, ?, ?, ?, 'free_device', 'active', ?, 0, ?, 0, ?, ?)`,
    ).bind(keyHash, keyPrefix, deviceHash, ipHash, initialCredits, dailyLimit, today, nowIso),
    env.DB.prepare(
      `INSERT INTO credit_ledger (key_hash, delta, balance_after, reason, note, created_at)
       VALUES (?, ?, ?, 'initial_grant', 'Free device key starter credits', ?)`,
    ).bind(keyHash, initialCredits, initialCredits, nowIso),
  ]);

  return jsonResponse(
    {
      issued: true,
      already_exists: false,
      api_key: rawKey,
      key_prefix: keyPrefix,
      plan: "free_device",
      status: "active",
      credits_balance: initialCredits,
      credits_used: 0,
      daily_limit: dailyLimit,
      daily_used: 0,
      daily_remaining: dailyLimit,
      created_at: nowIso,
      message: "已簽發此裝置專屬 API Key（僅顯示一次，請妥善保存）。未來額度用畢可直接對此 Key 儲值。",
    },
    201,
  );
}

async function handleKeyMe(request, url, env) {
  const rawKey = extractApiKey(request, url);
  if (!rawKey) {
    return jsonResponse(
      { error: "api_key_required", message: "請於 Authorization: Bearer <key> 或 X-API-Key 帶入 API Key" },
      401,
    );
  }
  const keyHash = await sha256Hex(rawKey);
  const row = await env.DB.prepare(
    `SELECT key_prefix, plan, status, credits_balance, credits_used, daily_limit, daily_used, daily_date, created_at, last_used_at
     FROM api_keys WHERE key_hash = ? LIMIT 1`,
  )
    .bind(keyHash)
    .first();

  if (!row) {
    return jsonResponse({ error: "invalid_api_key", message: "查無此 API Key" }, 401);
  }

  const today = taipeiDateString();
  const dailyUsed = row.daily_date === today ? row.daily_used : 0;
  const ledgerRes = await env.DB.prepare(
    `SELECT delta, balance_after, reason, reference_id, note, created_at
     FROM credit_ledger WHERE key_hash = ? ORDER BY id DESC LIMIT 10`,
  )
    .bind(keyHash)
    .all();

  return jsonResponse({
    key_prefix: row.key_prefix,
    plan: row.plan,
    status: row.status,
    credits_balance: row.credits_balance,
    credits_used: row.credits_used,
    daily_limit: row.daily_limit,
    daily_used: dailyUsed,
    daily_remaining: Math.max(0, row.daily_limit - dailyUsed),
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    recent_ledger: ledgerRes?.results || [],
  });
}

async function handleAdminTopup(request, env) {
  const adminSecret = String(env.ADMIN_SECRET || "");
  if (!adminSecret) {
    return jsonResponse({ error: "admin_not_configured", message: "ADMIN_SECRET 尚未設定" }, 503);
  }
  const supplied = request.headers.get("X-Admin-Secret") || "";
  if (!(await timingSafeEqualString(supplied, adminSecret))) {
    return jsonResponse({ error: "forbidden", message: "管理金鑰驗證失敗" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為合法 JSON" }, 400);
  }

  const credits = Number.parseInt(String(body.credits ?? ""), 10);
  if (!Number.isFinite(credits) || credits === 0) {
    return jsonResponse({ error: "invalid_credits", message: "credits 必須為非零整數" }, 400);
  }

  let keyHash = String(body.key_hash || "").trim();
  if (!keyHash && body.api_key) {
    keyHash = await sha256Hex(String(body.api_key).trim());
  }
  if (!keyHash && body.key_prefix) {
    const found = await env.DB.prepare(`SELECT key_hash FROM api_keys WHERE key_prefix = ? LIMIT 1`)
      .bind(String(body.key_prefix).trim())
      .first();
    keyHash = found?.key_hash || "";
  }
  if (!keyHash) {
    return jsonResponse({ error: "target_key_required", message: "請提供 api_key、key_hash 或 key_prefix" }, 400);
  }

  const target = await env.DB.prepare(
    `SELECT key_hash, key_prefix, plan, credits_balance, daily_limit FROM api_keys WHERE key_hash = ? LIMIT 1`,
  )
    .bind(keyHash)
    .first();
  if (!target) {
    return jsonResponse({ error: "key_not_found", message: "找不到對應的 API Key" }, 404);
  }

  const nextPlan = body.plan ? String(body.plan).trim() : credits > 0 ? "pro" : target.plan;
  const nextDailyLimit = body.daily_limit ? parseIntEnv(body.daily_limit, target.daily_limit) : Math.max(target.daily_limit, 5000);
  const nextBalance = Math.max(0, Number(target.credits_balance) + credits);
  const nowIso = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE api_keys SET credits_balance = ?, plan = ?, daily_limit = ?, status = 'active' WHERE key_hash = ?`,
    ).bind(nextBalance, nextPlan, nextDailyLimit, keyHash),
    env.DB.prepare(
      `INSERT INTO credit_ledger (key_hash, delta, balance_after, reason, reference_id, note, created_at)
       VALUES (?, ?, ?, 'topup', ?, ?, ?)`,
    ).bind(
      keyHash,
      credits,
      nextBalance,
      body.reference_id ? String(body.reference_id) : null,
      body.note ? String(body.note) : "Admin credit top-up",
      nowIso,
    ),
  ]);

  return jsonResponse({
    ok: true,
    key_prefix: target.key_prefix,
    plan: nextPlan,
    credits_added: credits,
    credits_balance: nextBalance,
    daily_limit: nextDailyLimit,
  });
}

async function authorizeAndMeter(request, url, env, cost = 1) {
  const rawKey = extractApiKey(request, url);
  const requireKey = String(env.REQUIRE_KEY || "false").toLowerCase() === "true";
  const today = taipeiDateString();
  const nowIso = new Date().toISOString();

  if (rawKey) {
    const keyHash = await sha256Hex(rawKey);
    const row = await env.DB.prepare(
      `SELECT key_hash, key_prefix, plan, status, credits_balance, credits_used, daily_limit, daily_used, daily_date
       FROM api_keys WHERE key_hash = ? LIMIT 1`,
    )
      .bind(keyHash)
      .first();

    if (!row || row.status !== "active") {
      return {
        errorResponse: jsonResponse(
          { error: "invalid_api_key", message: "API Key 無效或已停用，請確認金鑰或重新至網站領取。" },
          401,
        ),
      };
    }

    const effectiveDailyUsed = row.daily_date === today ? Number(row.daily_used) : 0;
    if (effectiveDailyUsed >= Number(row.daily_limit)) {
      return {
        errorResponse: jsonResponse(
          {
            error: "daily_rate_limit_exceeded",
            message: `今日呼叫次數已達方案上限（${row.daily_limit} 次/日），明日重置或聯繫升級方案。`,
            daily_limit: row.daily_limit,
            credits_balance: row.credits_balance,
          },
          429,
          {
            "X-API-Key-Plan": row.plan,
            "X-RateLimit-Limit": String(row.daily_limit),
            "X-RateLimit-Remaining": "0",
            "X-Credits-Remaining": String(row.credits_balance),
          },
        ),
      };
    }

    if (Number(row.credits_balance) < cost) {
      return {
        errorResponse: jsonResponse(
          {
            error: "insufficient_credits",
            message: "此 API Key 剩餘額度不足，請進行儲值以繼續呼叫。",
            key_prefix: row.key_prefix,
            credits_balance: row.credits_balance,
          },
          402,
          {
            "X-API-Key-Plan": row.plan,
            "X-Credits-Remaining": String(row.credits_balance),
          },
        ),
      };
    }

    const updateRes = await env.DB.prepare(
      `UPDATE api_keys
       SET credits_balance = credits_balance - ?,
           credits_used = credits_used + ?,
           daily_used = CASE WHEN daily_date = ? THEN daily_used + 1 ELSE 1 END,
           daily_date = ?,
           last_used_at = ?
       WHERE key_hash = ? AND status = 'active' AND credits_balance >= ?`,
    )
      .bind(cost, cost, today, today, nowIso, keyHash, cost)
      .run();

    const changed = updateRes?.meta?.changes ?? 1;
    if (changed === 0) {
      return {
        errorResponse: jsonResponse(
          { error: "insufficient_credits", message: "額度不足，請進行儲值。" },
          402,
        ),
      };
    }

    const remainingCredits = Math.max(0, Number(row.credits_balance) - cost);
    const remainingDaily = Math.max(0, Number(row.daily_limit) - (effectiveDailyUsed + 1));

    return {
      headers: {
        "X-API-Mode": "keyed",
        "X-API-Key-Plan": row.plan,
        "X-Credits-Cost": String(cost),
        "X-Credits-Remaining": String(remainingCredits),
        "X-RateLimit-Limit": String(row.daily_limit),
        "X-RateLimit-Remaining": String(remainingDaily),
      },
    };
  }

  if (requireKey) {
    return {
      errorResponse: jsonResponse(
        {
          error: "api_key_required",
          message:
            "此端點需要 API Key（Authorization: Bearer <key>）。請至 https://taiwan-tender.david888.com/?tab=awards 領取本裝置專屬 Key。",
        },
        401,
      ),
    };
  }

  // Transition / trial mode: allow anonymous calls up to ANON_DAILY_LIMIT per IP per Taipei day
  const anonLimit = parseIntEnv(env.ANON_DAILY_LIMIT, 30);
  const pepper = String(env.KEY_PEPPER || "taiwan-tender-api-v1-salt");
  const ipHash = await sha256Hex(`ip:${pepper}:${getClientIp(request)}`);
  const ipDateKey = `${ipHash}:${today}`;

  const anonRow = await env.DB.prepare(`SELECT count FROM anon_usage WHERE ip_date_key = ? LIMIT 1`)
    .bind(ipDateKey)
    .first();
  const currentAnonCount = Number(anonRow?.count || 0);

  if (currentAnonCount >= anonLimit) {
    return {
      errorResponse: jsonResponse(
        {
          error: "anonymous_limit_exceeded",
          message: `未帶 API Key 的試用呼叫已達今日上限（${anonLimit} 次/日）。請至 https://taiwan-tender.david888.com/?tab=awards 領取本裝置免費 Key 以取得 1,000 次額度。`,
          daily_limit: anonLimit,
        },
        429,
        {
          "X-API-Mode": "trial-no-key",
          "X-RateLimit-Limit": String(anonLimit),
          "X-RateLimit-Remaining": "0",
        },
      ),
    };
  }

  await env.DB.prepare(
    `INSERT INTO anon_usage (ip_date_key, count, updated_at) VALUES (?, 1, ?)
     ON CONFLICT(ip_date_key) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
  )
    .bind(ipDateKey, nowIso)
    .run();

  return {
    headers: {
      "X-API-Mode": "trial-no-key",
      "X-API-Key-Plan": "anonymous_trial",
      "X-Credits-Cost": "0",
      "X-RateLimit-Limit": String(anonLimit),
      "X-RateLimit-Remaining": String(Math.max(0, anonLimit - (currentAnonCount + 1))),
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/" || pathname === "/v1" || pathname === "/v1/health") {
      return jsonResponse({
        service: "taiwan-tender-api",
        status: "ok",
        mode: String(env.REQUIRE_KEY || "false").toLowerCase() === "true" ? "key_required" : "trial_with_optional_key",
        portal: "https://taiwan-tender.david888.com/?tab=awards",
        endpoints: {
          issue_device_key: "POST /v1/keys/issue",
          key_balance: "GET /v1/keys/me",
          awards_today: "GET /v1/awards/today",
          awards_recent_listed: "GET /v1/awards/recent-listed",
          listed_companies: "GET /v1/listed-companies",
          summary: "GET /v1/summary",
        },
      });
    }

    if (pathname === "/v1/keys/issue" && request.method === "POST") {
      return handleIssueKey(request, env);
    }

    if (pathname === "/v1/keys/me" && request.method === "GET") {
      return handleKeyMe(request, url, env);
    }

    if (pathname === "/v1/admin/topup" && request.method === "POST") {
      return handleAdminTopup(request, env);
    }

    if (request.method !== "GET") {
      return jsonResponse({ error: "method_not_allowed", message: "不支援的 HTTP 方法" }, 405);
    }

    const intelBase = String(env.UPSTREAM_INTEL_BASE || DEFAULT_UPSTREAM_INTEL).replace(/\/+$/, "");
    const listedUrl = String(env.UPSTREAM_LISTED_URL || DEFAULT_UPSTREAM_LISTED);

    if (
      pathname !== "/v1/awards/today" &&
      pathname !== "/v1/awards/recent-listed" &&
      pathname !== "/v1/listed-companies" &&
      pathname !== "/v1/summary"
    ) {
      return jsonResponse({ error: "not_found", message: `找不到端點 ${pathname}` }, 404);
    }

    const auth = await authorizeAndMeter(request, url, env, 1);
    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    try {
      if (pathname === "/v1/awards/today") {
        const upstream = await fetchUpstreamJson(`${intelBase}/daily_awards_today.json`, 300);
        const filteredItems = applyAwardFilters(upstream.items || [], url.searchParams);
        const hasFilter = [
          "listed",
          "market",
          "match_type",
          "stock_code",
          "tax_id",
          "min_amount",
          "category",
          "limit",
        ].some((k) => url.searchParams.has(k));

        return jsonResponse(
          {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            date: upstream.date,
            is_today: upstream.is_today,
            stats: upstream.stats,
            listed_winners_summary: upstream.listed_winners_summary || [],
            filtered: hasFilter,
            count: filteredItems.length,
            items: filteredItems,
          },
          200,
          auth.headers,
        );
      }

      if (pathname === "/v1/awards/recent-listed") {
        const upstream = await fetchUpstreamJson(`${intelBase}/recent_listed_awards.json`, 300);
        const daysParam = Number.parseInt(url.searchParams.get("days") || "", 10);
        let items = upstream.items || [];
        let dates = upstream.dates || [];
        if (Number.isFinite(daysParam) && daysParam > 0 && daysParam < dates.length) {
          dates = dates.slice(0, daysParam);
          const allowed = new Set(dates.map(String));
          items = items.filter((it) => allowed.has(String(it.date)));
        }
        const filteredItems = applyAwardFilters(items, url.searchParams);
        return jsonResponse(
          {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            dates,
            daily_stats: upstream.daily_stats || [],
            count: filteredItems.length,
            items: filteredItems,
          },
          200,
          auth.headers,
        );
      }

      if (pathname === "/v1/listed-companies") {
        const upstream = await fetchUpstreamJson(listedUrl, 1800);
        return jsonResponse(upstream, 200, auth.headers);
      }

      if (pathname === "/v1/summary") {
        const upstream = await fetchUpstreamJson(`${intelBase}/summary.json`, 300);
        return jsonResponse(
          {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            date_range: upstream.date_range,
            total_tender_records: upstream.total_tender_records,
            competitive_award_tenders: upstream.competitive_award_tenders,
            total_companies: upstream.total_companies,
            open_tenders_count: upstream.open_tenders_count,
            latest_awards_date: upstream.latest_awards_date,
            latest_awards_stats: upstream.latest_awards_stats,
          },
          200,
          auth.headers,
        );
      }
    } catch (err) {
      console.error(JSON.stringify({ event: "upstream_error", pathname, error: String(err?.message || err) }));
      return jsonResponse({ error: "upstream_unavailable", message: "資料源暫時無法連線，請稍後再試" }, 502);
    }

    return jsonResponse({ error: "not_found" }, 404);
  },
};
