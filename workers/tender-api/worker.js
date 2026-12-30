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
  "https://raw.githubusercontent.com/tbdavid2019/pcc-actions-probe/main/data/listed_companies.json";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key, X-Device-Id, X-Admin-Secret",
  "Access-Control-Expose-Headers":
    "X-API-Mode, X-API-Key-Plan, X-Credits-Cost, X-Credits-Remaining, X-RateLimit-Limit, X-RateLimit-Remaining",
};

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

const ROUTE_METHODS = {
  "/": ["GET"],
  "/v1": ["GET"],
  "/v1/health": ["GET"],
  "/v1/keys/issue": ["POST"],
  "/v1/keys/me": ["GET"],
  "/v1/admin/topup": ["POST"],
  "/v1/awards/today": ["GET"],
  "/v1/awards/recent-listed": ["GET"],
  "/v1/listed-companies": ["GET"],
  "/v1/summary": ["GET"],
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

function parseStrictSafeInt(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function validateAwardQuery(params, { allowDays = false } = {}) {
  const listed = (params.get("listed") || "").trim().toLowerCase();
  if (listed && !["1", "true", "group", "direct"].includes(listed)) {
    return "listed 參數僅支援 group、direct、true 或 1";
  }
  const market = (params.get("market") || "").trim().toUpperCase();
  if (market && !["TWSE", "TPEX"].includes(market)) {
    return "market 參數僅支援 TWSE 或 TPEx";
  }
  const matchType = (params.get("match_type") || "").trim().toLowerCase();
  if (matchType && !["direct", "branch", "subsidiary"].includes(matchType)) {
    return "match_type 參數僅支援 direct、branch 或 subsidiary";
  }
  const taxIdRaw = (params.get("tax_id") || "").trim();
  if (taxIdRaw && !/^\d{1,8}$/.test(taxIdRaw)) {
    return "tax_id 參數必須為 1 至 8 位數字";
  }
  const minAmountRaw = (params.get("min_amount") || "").trim();
  if (minAmountRaw) {
    if (!/^\d+(\.\d+)?$/.test(minAmountRaw) || !Number.isFinite(Number(minAmountRaw))) {
      return "min_amount 參數必須為非負數字";
    }
  }
  const limitRaw = (params.get("limit") || "").trim();
  if (limitRaw) {
    if (!/^\d+$/.test(limitRaw)) {
      return "limit 參數必須為 1 至 5000 的正整數";
    }
    const n = Number(limitRaw);
    if (!Number.isSafeInteger(n) || n < 1 || n > 5000) {
      return "limit 參數必須介於 1 至 5000";
    }
  }
  if (allowDays) {
    const daysRaw = (params.get("days") || "").trim();
    if (daysRaw) {
      if (!/^\d+$/.test(daysRaw)) {
        return "days 參數必須為 1 至 60 的正整數";
      }
      const d = Number(daysRaw);
      if (!Number.isSafeInteger(d) || d < 1 || d > 60) {
        return "days 參數必須介於 1 至 60";
      }
    }
  }
  return null;
}

export function applyAwardFilters(items, params) {
  const listed = (params.get("listed") || "").trim().toLowerCase();
  const market = (params.get("market") || "").trim().toUpperCase();
  const matchType = (params.get("match_type") || "").trim().toLowerCase();
  const stockCode = (params.get("stock_code") || "").trim().toUpperCase();
  const taxIdRaw = (params.get("tax_id") || "").trim();
  const taxId = /^\d{1,8}$/.test(taxIdRaw) ? taxIdRaw.padStart(8, "0") : "";
  const minAmountRaw = (params.get("min_amount") || "").trim();
  const minAmount = minAmountRaw && Number.isFinite(Number(minAmountRaw)) ? Number(minAmountRaw) : 0;
  const category = (params.get("category") || "").trim();
  const limitStr = (params.get("limit") || "").trim();
  const limitRaw = /^\d+$/.test(limitStr) ? Number(limitStr) : NaN;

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

async function fetchUpstreamJson(targetUrl, cacheTtlSec = 300, ctx = null) {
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
    const putPromise = cache.put(cacheReq, toCache).catch(() => {});
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }
  return data;
}

function buildExistingKeyPayload(existing, today) {
  const dailyUsed = existing.daily_date === today ? Number(existing.daily_used || 0) : 0;
  const dailyLimit = Number(existing.daily_limit || 0);
  return {
    issued: false,
    already_exists: true,
    key_prefix: existing.key_prefix,
    plan: existing.plan,
    status: existing.status,
    credits_balance: existing.credits_balance,
    credits_used: existing.credits_used,
    daily_limit: dailyLimit,
    daily_used: dailyUsed,
    daily_remaining: Math.max(0, dailyLimit - dailyUsed),
    created_at: existing.created_at,
    last_used_at: existing.last_used_at,
    message: "此裝置已領取過 API Key（每裝置限領 1 組免費試用 Key）。請使用已保存的 Key，未來可直接對此 Key 儲值。",
  };
}

async function handleIssueKey(request, env) {
  let body = {};
  try {
    if (request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
      body = await request.json();
    }
  } catch {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為合法 JSON" }, 400, NO_STORE_HEADERS);
  }
  if (!isPlainObject(body)) {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為 JSON 物件" }, 400, NO_STORE_HEADERS);
  }

  const rawDeviceId = String(body.device_id || request.headers.get("X-Device-Id") || "").trim();
  if (rawDeviceId.length < 8 || rawDeviceId.length > 128) {
    return jsonResponse(
      {
        error: "invalid_device_id",
        message: "請提供有效的裝置識別碼 device_id（8–128 字元）",
      },
      400,
      NO_STORE_HEADERS,
    );
  }

  const pepper = String(env.KEY_PEPPER || "taiwan-tender-api-v1-salt");
  const deviceHash = await sha256Hex(`dev:${pepper}:${rawDeviceId}`);
  const ipHash = await sha256Hex(`ip:${pepper}:${getClientIp(request)}`);
  const today = taipeiDateString();

  const existing = await env.DB.prepare(
    `SELECT key_prefix, plan, status, credits_balance, credits_used, daily_limit, daily_used, daily_date, created_at, last_used_at
     FROM api_keys WHERE device_hash = ? LIMIT 1`,
  )
    .bind(deviceHash)
    .first();

  if (existing) {
    return jsonResponse(buildExistingKeyPayload(existing, today), 200, NO_STORE_HEADERS);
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
      NO_STORE_HEADERS,
    );
  }

  const rawKey = generateApiKey();
  const keyHash = await sha256Hex(rawKey);
  const keyPrefix = `${rawKey.slice(0, 14)}...`;
  const initialCredits = parseIntEnv(env.FREE_INITIAL_CREDITS, 1000);
  const dailyLimit = parseIntEnv(env.FREE_DAILY_LIMIT, 200);
  const nowIso = new Date().toISOString();

  try {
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
  } catch (err) {
    const msg = String(err?.message || err);
    if (/UNIQUE|constraint/i.test(msg)) {
      const raced = await env.DB.prepare(
        `SELECT key_prefix, plan, status, credits_balance, credits_used, daily_limit, daily_used, daily_date, created_at, last_used_at
         FROM api_keys WHERE device_hash = ? LIMIT 1`,
      )
        .bind(deviceHash)
        .first();
      if (raced) {
        return jsonResponse(buildExistingKeyPayload(raced, today), 200, NO_STORE_HEADERS);
      }
    }
    throw err;
  }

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
    NO_STORE_HEADERS,
  );
}

async function handleKeyMe(request, url, env) {
  const rawKey = extractApiKey(request, url);
  if (!rawKey) {
    return jsonResponse(
      { error: "api_key_required", message: "請於 Authorization: Bearer <key> 或 X-API-Key 帶入 API Key" },
      401,
      NO_STORE_HEADERS,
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
    return jsonResponse({ error: "invalid_api_key", message: "查無此 API Key" }, 401, NO_STORE_HEADERS);
  }

  const today = taipeiDateString();
  const dailyUsed = row.daily_date === today ? Number(row.daily_used || 0) : 0;
  const ledgerRes = await env.DB.prepare(
    `SELECT delta, balance_after, reason, reference_id, note, created_at
     FROM credit_ledger WHERE key_hash = ? ORDER BY id DESC LIMIT 10`,
  )
    .bind(keyHash)
    .all();

  return jsonResponse(
    {
      key_prefix: row.key_prefix,
      plan: row.plan,
      status: row.status,
      credits_balance: row.credits_balance,
      credits_used: row.credits_used,
      daily_limit: row.daily_limit,
      daily_used: dailyUsed,
      daily_remaining: Math.max(0, Number(row.daily_limit || 0) - dailyUsed),
      created_at: row.created_at,
      last_used_at: row.last_used_at,
      recent_ledger: ledgerRes?.results || [],
    },
    200,
    NO_STORE_HEADERS,
  );
}

async function handleAdminTopup(request, env) {
  const adminSecret = String(env.ADMIN_SECRET || "").trim();
  if (adminSecret.length < 16) {
    return jsonResponse({ error: "admin_not_configured", message: "ADMIN_SECRET 尚未設定或長度不足" }, 503, NO_STORE_HEADERS);
  }
  const supplied = request.headers.get("X-Admin-Secret") || "";
  if (!(await timingSafeEqualString(supplied, adminSecret))) {
    return jsonResponse({ error: "forbidden", message: "管理金鑰驗證失敗" }, 403, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為合法 JSON" }, 400, NO_STORE_HEADERS);
  }
  if (!isPlainObject(body)) {
    return jsonResponse({ error: "invalid_json", message: "請求內容須為 JSON 物件" }, 400, NO_STORE_HEADERS);
  }

  const credits = parseStrictSafeInt(body.credits);
  if (credits === null || credits === 0) {
    return jsonResponse({ error: "invalid_credits", message: "credits 必須為非零安全整數" }, 400, NO_STORE_HEADERS);
  }

  let explicitDailyLimit = null;
  if (body.daily_limit !== undefined && body.daily_limit !== null) {
    const parsedLimit = parseStrictSafeInt(body.daily_limit);
    if (parsedLimit === null || parsedLimit < 0) {
      return jsonResponse({ error: "invalid_daily_limit", message: "daily_limit 必須為非負整數" }, 400, NO_STORE_HEADERS);
    }
    explicitDailyLimit = parsedLimit;
  }

  const allowedStatuses = new Set(["active", "suspended", "revoked"]);
  let explicitStatus = null;
  if (body.status !== undefined && body.status !== null) {
    const s = String(body.status).trim().toLowerCase();
    if (!allowedStatuses.has(s)) {
      return jsonResponse({ error: "invalid_status", message: "status 僅支援 active、suspended 或 revoked" }, 400, NO_STORE_HEADERS);
    }
    explicitStatus = s;
  }

  let keyHash = String(body.key_hash || "").trim();
  if (!keyHash && body.api_key) {
    keyHash = await sha256Hex(String(body.api_key).trim());
  }
  if (!keyHash && body.key_prefix) {
    const prefixRes = await env.DB.prepare(`SELECT key_hash FROM api_keys WHERE key_prefix = ? LIMIT 2`)
      .bind(String(body.key_prefix).trim())
      .all();
    const matches = prefixRes?.results || [];
    if (matches.length > 1) {
      return jsonResponse(
        { error: "ambiguous_key_prefix", message: "符合此 key_prefix 的金鑰超過一筆，請改用 api_key 或 key_hash" },
        409,
        NO_STORE_HEADERS,
      );
    }
    keyHash = matches[0]?.key_hash || "";
  }
  if (!keyHash) {
    return jsonResponse(
      { error: "target_key_required", message: "請提供 api_key、key_hash 或 key_prefix" },
      400,
      NO_STORE_HEADERS,
    );
  }

  const target = await env.DB.prepare(
    `SELECT key_hash, key_prefix, plan, status, credits_balance, daily_limit FROM api_keys WHERE key_hash = ? LIMIT 1`,
  )
    .bind(keyHash)
    .first();
  if (!target) {
    return jsonResponse({ error: "key_not_found", message: "找不到對應的 API Key" }, 404, NO_STORE_HEADERS);
  }

  const referenceId = body.reference_id !== undefined && body.reference_id !== null
    ? String(body.reference_id).trim() || null
    : null;

  if (referenceId) {
    const existingLedger = await env.DB.prepare(
      `SELECT delta, balance_after, created_at FROM credit_ledger WHERE key_hash = ? AND reference_id = ? LIMIT 1`,
    )
      .bind(keyHash, referenceId)
      .first();
    if (existingLedger) {
      return jsonResponse(
        {
          ok: true,
          idempotent_replay: true,
          key_prefix: target.key_prefix,
          plan: target.plan,
          status: target.status,
          credits_added: existingLedger.delta,
          credits_balance: target.credits_balance,
          daily_limit: target.daily_limit,
          reference_id: referenceId,
        },
        200,
        NO_STORE_HEADERS,
      );
    }
  }

  const nextPlan = body.plan ? String(body.plan).trim() : credits > 0 ? "pro" : target.plan;
  const nextDailyLimit =
    explicitDailyLimit !== null
      ? explicitDailyLimit
      : credits > 0
        ? Math.max(Number(target.daily_limit || 0), 5000)
        : Number(target.daily_limit || 0);
  const nextStatus = explicitStatus !== null ? explicitStatus : credits > 0 ? "active" : target.status;
  const nowIso = new Date().toISOString();

  const updated = await env.DB.prepare(
    `UPDATE api_keys
     SET credits_balance = MAX(0, credits_balance + ?),
         plan = ?,
         daily_limit = ?,
         status = ?
     WHERE key_hash = ?
     RETURNING credits_balance, plan, daily_limit, status, key_prefix`,
  )
    .bind(credits, nextPlan, nextDailyLimit, nextStatus, keyHash)
    .first();

  if (!updated) {
    return jsonResponse({ error: "key_not_found", message: "找不到對應的 API Key" }, 404, NO_STORE_HEADERS);
  }

  await env.DB.prepare(
    `INSERT INTO credit_ledger (key_hash, delta, balance_after, reason, reference_id, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      keyHash,
      credits,
      updated.credits_balance,
      credits > 0 ? "topup" : "adjustment",
      referenceId,
      body.note ? String(body.note) : credits > 0 ? "Admin credit top-up" : "Admin credit adjustment",
      nowIso,
    )
    .run();

  return jsonResponse(
    {
      ok: true,
      idempotent_replay: false,
      key_prefix: updated.key_prefix,
      plan: updated.plan,
      status: updated.status,
      credits_added: credits,
      credits_balance: updated.credits_balance,
      daily_limit: updated.daily_limit,
      reference_id: referenceId,
    },
    200,
    NO_STORE_HEADERS,
  );
}

async function precheckAuth(request, url, env, cost = 1) {
  const rawKey = extractApiKey(request, url);
  const requireKey = String(env.REQUIRE_KEY || "false").toLowerCase() === "true";
  const today = taipeiDateString();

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
          NO_STORE_HEADERS,
        ),
      };
    }

    const effectiveDailyUsed = row.daily_date === today ? Number(row.daily_used || 0) : 0;
    const dailyLimit = Number(row.daily_limit || 0);
    if (dailyLimit <= 0 || effectiveDailyUsed >= dailyLimit) {
      return {
        errorResponse: jsonResponse(
          {
            error: "daily_rate_limit_exceeded",
            message: `今日呼叫次數已達方案上限（${dailyLimit} 次/日），明日重置或聯繫升級方案。`,
            daily_limit: dailyLimit,
            credits_balance: row.credits_balance,
          },
          429,
          {
            ...NO_STORE_HEADERS,
            "X-API-Key-Plan": row.plan,
            "X-RateLimit-Limit": String(dailyLimit),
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
            ...NO_STORE_HEADERS,
            "X-API-Key-Plan": row.plan,
            "X-Credits-Remaining": String(row.credits_balance),
          },
        ),
      };
    }

    return {
      mode: "keyed",
      keyHash,
      today,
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
        NO_STORE_HEADERS,
      ),
    };
  }

  const anonLimit = parseIntEnv(env.ANON_DAILY_LIMIT, 30);
  if (anonLimit <= 0) {
    return {
      errorResponse: jsonResponse(
        {
          error: "anonymous_limit_exceeded",
          message: "未帶 API Key 的試用呼叫目前已關閉，請至 https://taiwan-tender.david888.com/?tab=awards 領取本裝置專屬 Key。",
          daily_limit: 0,
        },
        429,
        {
          ...NO_STORE_HEADERS,
          "X-API-Mode": "trial-no-key",
          "X-RateLimit-Limit": "0",
          "X-RateLimit-Remaining": "0",
        },
      ),
    };
  }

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
          ...NO_STORE_HEADERS,
          "X-API-Mode": "trial-no-key",
          "X-RateLimit-Limit": String(anonLimit),
          "X-RateLimit-Remaining": "0",
        },
      ),
    };
  }

  return {
    mode: "anon",
    ipDateKey,
    anonLimit,
    today,
  };
}

async function commitMeter(authCtx, env, cost = 1) {
  const today = authCtx.today || taipeiDateString();
  const nowIso = new Date().toISOString();

  if (authCtx.mode === "keyed") {
    const updated = await env.DB.prepare(
      `UPDATE api_keys
       SET credits_balance = credits_balance - ?,
           credits_used = credits_used + ?,
           daily_used = CASE WHEN daily_date = ? THEN daily_used + 1 ELSE 1 END,
           daily_date = ?,
           last_used_at = ?
       WHERE key_hash = ?
         AND status = 'active'
         AND credits_balance >= ?
         AND (
           (daily_date != ? AND daily_limit > 0)
           OR (daily_date = ? AND daily_used < daily_limit)
         )
       RETURNING credits_balance, daily_used, daily_limit, plan`,
    )
      .bind(cost, cost, today, today, nowIso, authCtx.keyHash, cost, today, today)
      .first();

    if (!updated) {
      const latest = await env.DB.prepare(
        `SELECT key_prefix, plan, status, credits_balance, daily_limit, daily_used, daily_date
         FROM api_keys WHERE key_hash = ? LIMIT 1`,
      )
        .bind(authCtx.keyHash)
        .first();
      if (!latest || latest.status !== "active") {
        return {
          errorResponse: jsonResponse(
            { error: "invalid_api_key", message: "API Key 無效或已停用，請確認金鑰或重新至網站領取。" },
            401,
            NO_STORE_HEADERS,
          ),
        };
      }
      const used = latest.daily_date === today ? Number(latest.daily_used || 0) : 0;
      const limit = Number(latest.daily_limit || 0);
      if (limit <= 0 || used >= limit) {
        return {
          errorResponse: jsonResponse(
            {
              error: "daily_rate_limit_exceeded",
              message: `今日呼叫次數已達方案上限（${limit} 次/日），明日重置或聯繫升級方案。`,
              daily_limit: limit,
              credits_balance: latest.credits_balance,
            },
            429,
            {
              ...NO_STORE_HEADERS,
              "X-API-Key-Plan": latest.plan,
              "X-RateLimit-Limit": String(limit),
              "X-RateLimit-Remaining": "0",
              "X-Credits-Remaining": String(latest.credits_balance),
            },
          ),
        };
      }
      return {
        errorResponse: jsonResponse(
          {
            error: "insufficient_credits",
            message: "此 API Key 剩餘額度不足，請進行儲值以繼續呼叫。",
            key_prefix: latest.key_prefix,
            credits_balance: latest.credits_balance,
          },
          402,
          {
            ...NO_STORE_HEADERS,
            "X-API-Key-Plan": latest.plan,
            "X-Credits-Remaining": String(latest.credits_balance),
          },
        ),
      };
    }

    const remainingCredits = Math.max(0, Number(updated.credits_balance));
    const remainingDaily = Math.max(0, Number(updated.daily_limit) - Number(updated.daily_used));

    return {
      headers: {
        ...NO_STORE_HEADERS,
        "X-API-Mode": "keyed",
        "X-API-Key-Plan": updated.plan,
        "X-Credits-Cost": String(cost),
        "X-Credits-Remaining": String(remainingCredits),
        "X-RateLimit-Limit": String(updated.daily_limit),
        "X-RateLimit-Remaining": String(remainingDaily),
      },
    };
  }

  const updatedAnon = await env.DB.prepare(
    `INSERT INTO anon_usage (ip_date_key, count, updated_at) VALUES (?, 1, ?)
     ON CONFLICT(ip_date_key) DO UPDATE
     SET count = anon_usage.count + 1, updated_at = excluded.updated_at
     WHERE anon_usage.count < ?
     RETURNING count`,
  )
    .bind(authCtx.ipDateKey, nowIso, authCtx.anonLimit)
    .first();

  if (!updatedAnon) {
    return {
      errorResponse: jsonResponse(
        {
          error: "anonymous_limit_exceeded",
          message: `未帶 API Key 的試用呼叫已達今日上限（${authCtx.anonLimit} 次/日）。請至 https://taiwan-tender.david888.com/?tab=awards 領取本裝置免費 Key 以取得 1,000 次額度。`,
          daily_limit: authCtx.anonLimit,
        },
        429,
        {
          ...NO_STORE_HEADERS,
          "X-API-Mode": "trial-no-key",
          "X-RateLimit-Limit": String(authCtx.anonLimit),
          "X-RateLimit-Remaining": "0",
        },
      ),
    };
  }

  return {
    headers: {
      ...NO_STORE_HEADERS,
      "X-API-Mode": "trial-no-key",
      "X-API-Key-Plan": "anonymous_trial",
      "X-Credits-Cost": "0",
      "X-RateLimit-Limit": String(authCtx.anonLimit),
      "X-RateLimit-Remaining": String(Math.max(0, authCtx.anonLimit - Number(updatedAnon.count))),
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, "") || "/";

      const allowedMethods = ROUTE_METHODS[pathname];
      if (!allowedMethods) {
        return jsonResponse({ error: "not_found", message: `找不到端點 ${pathname}` }, 404, NO_STORE_HEADERS);
      }
      if (!allowedMethods.includes(request.method)) {
        return jsonResponse(
          { error: "method_not_allowed", message: `端點 ${pathname} 不支援 ${request.method}` },
          405,
          { ...NO_STORE_HEADERS, Allow: [...allowedMethods, "OPTIONS"].join(", ") },
        );
      }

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

      if (pathname === "/v1/keys/issue") {
        return handleIssueKey(request, env);
      }

      if (pathname === "/v1/keys/me") {
        return handleKeyMe(request, url, env);
      }

      if (pathname === "/v1/admin/topup") {
        return handleAdminTopup(request, env);
      }

      if (pathname === "/v1/awards/today" || pathname === "/v1/awards/recent-listed") {
        const queryErr = validateAwardQuery(url.searchParams, {
          allowDays: pathname === "/v1/awards/recent-listed",
        });
        if (queryErr) {
          return jsonResponse({ error: "invalid_query", message: queryErr }, 400, NO_STORE_HEADERS);
        }
      }

      const authCtx = await precheckAuth(request, url, env, 1);
      if (authCtx.errorResponse) {
        return authCtx.errorResponse;
      }

      const intelBase = String(env.UPSTREAM_INTEL_BASE || DEFAULT_UPSTREAM_INTEL).replace(/\/+$/, "");
      const listedUrl = String(env.UPSTREAM_LISTED_URL || DEFAULT_UPSTREAM_LISTED);

      let payload;
      try {
        if (pathname === "/v1/awards/today") {
          const upstream = await fetchUpstreamJson(`${intelBase}/daily_awards_today.json`, 300, ctx);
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
          ].some((k) => Boolean((url.searchParams.get(k) || "").trim()));

          payload = {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            date: upstream.date,
            is_today: upstream.is_today,
            stats: upstream.stats,
            listed_winners_summary: upstream.listed_winners_summary || [],
            filtered: hasFilter,
            count: filteredItems.length,
            items: filteredItems,
          };
        } else if (pathname === "/v1/awards/recent-listed") {
          const upstream = await fetchUpstreamJson(`${intelBase}/recent_listed_awards.json`, 300, ctx);
          const daysStr = (url.searchParams.get("days") || "").trim();
          const daysParam = daysStr ? Number(daysStr) : NaN;
          let items = upstream.items || [];
          let dates = upstream.dates || [];
          let dailyStats = upstream.daily_stats || [];
          if (Number.isFinite(daysParam) && daysParam > 0 && daysParam < dates.length) {
            dates = dates.slice(0, daysParam);
            const allowed = new Set(dates.map(String));
            items = items.filter((it) => allowed.has(String(it.date)));
            dailyStats = dailyStats.filter((d) => allowed.has(String(d.date)));
          }
          const filteredItems = applyAwardFilters(items, url.searchParams);
          payload = {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            dates,
            daily_stats: dailyStats,
            count: filteredItems.length,
            items: filteredItems,
          };
        } else if (pathname === "/v1/listed-companies") {
          payload = await fetchUpstreamJson(listedUrl, 1800, ctx);
        } else if (pathname === "/v1/summary") {
          const upstream = await fetchUpstreamJson(`${intelBase}/summary.json`, 300, ctx);
          payload = {
            schema_version: upstream.schema_version ?? 1,
            generated_at: upstream.generated_at,
            date_range: upstream.date_range,
            total_tender_records: upstream.total_tender_records,
            competitive_award_tenders: upstream.competitive_award_tenders,
            total_companies: upstream.total_companies,
            open_tenders_count: upstream.open_tenders_count,
            latest_awards_date: upstream.latest_awards_date,
            latest_awards_stats: upstream.latest_awards_stats,
          };
        }
      } catch (err) {
        console.error(JSON.stringify({ event: "upstream_error", pathname, error: String(err?.message || err) }));
        return jsonResponse(
          { error: "upstream_unavailable", message: "資料源暫時無法連線，請稍後再試" },
          502,
          NO_STORE_HEADERS,
        );
      }

      const meter = await commitMeter(authCtx, env, 1);
      if (meter.errorResponse) {
        return meter.errorResponse;
      }

      return jsonResponse(payload, 200, meter.headers);
    } catch (err) {
      console.error(JSON.stringify({ event: "internal_error", error: String(err?.message || err) }));
      return jsonResponse({ error: "internal_error", message: "伺服器內部錯誤，請稍後重試" }, 500, NO_STORE_HEADERS);
    }
  },
};
