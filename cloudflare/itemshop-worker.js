const API = "https://itemshop.gg/api/v1";
const GAME = "rocket-league";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/stats/view" || url.pathname === "/stats/ping" || url.pathname === "/stats") {
      if (!env.SITE_STATS) return json({ error: { code: "stats_not_configured", message: "Add a SITE_STATS KV namespace binding in Cloudflare." } }, 503);
      if (url.pathname === "/stats/view") {
        if (request.method !== "POST") return json({ error: { code: "method_not_allowed", message: "Use POST." } }, 405);
        const total = Number(await env.SITE_STATS.get("total-views") || 0) + 1;
        await env.SITE_STATS.put("total-views", String(total));
        return json({ totalViews: total });
      }
      if (url.pathname === "/stats/ping") {
        if (request.method !== "POST") return json({ error: { code: "method_not_allowed", message: "Use POST." } }, 405);
        let body = {};
        try { body = await request.json(); } catch {}
        const visitor = String(body.visitor || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
        if (!visitor) return json({ error: { code: "invalid_visitor", message: "A visitor ID is required." } }, 400);
        await env.SITE_STATS.put("active:" + visitor, String(Date.now()), { expirationTtl: 3900 });
        return json({ ok: true });
      }
      if (request.method !== "GET") return json({ error: { code: "method_not_allowed", message: "Use GET." } }, 405);
      const totalViews = Number(await env.SITE_STATS.get("total-views") || 0);
      let activeVisitors = 0, cursor;
      do {
        const page = await env.SITE_STATS.list({ prefix: "active:", cursor, limit: 1000 });
        activeVisitors += page.keys.length;
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return json({ totalViews, activeVisitors });
    }

    if (request.method !== "GET") {
      return json({ error: { code: "method_not_allowed", message: "Use GET." } }, 405);
    }

    if (url.pathname === "/health") {
      return json({ ok: true, service: "RaZe Rocket League Item Shop API" });
    }

    let upstreamUrl;
    let cacheSeconds = 120;
    let needsKey = false;

    if (url.pathname === "/shop") {
      const date = url.searchParams.get("date");

      if (date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return json({ error: { code: "invalid_date", message: "Use YYYY-MM-DD." } }, 400);
        }
        upstreamUrl = API + "/history/" + GAME + "/" + encodeURIComponent(date);
        needsKey = true;
        cacheSeconds = 3600;
      } else {
        upstreamUrl = API + "/shop/" + GAME;
      }
    } else if (url.pathname === "/history") {
      upstreamUrl = API + "/history/" + GAME;
      needsKey = true;
      cacheSeconds = 3600;
    } else {
      return json({ error: { code: "not_found", message: "Use /health, /shop, /shop?date=YYYY-MM-DD, or /history." } }, 404);
    }

    if (needsKey && !env.ITEMSHOP_API_KEY) {
      return json({
        error: {
          code: "history_key_missing",
          message: "Historical shop access is not configured. Add ITEMSHOP_API_KEY as a Cloudflare secret."
        }
      }, 503);
    }

    const cache = caches.default;
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const cacheUrl = new URL(url);
    cacheUrl.searchParams.delete("refresh");
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    if (!forceRefresh) {
      const cached = await cache.match(cacheKey);
      if (cached) return new Response(cached.body, cached);
    }

    const headers = {
      "Accept": "application/json",
      "User-Agent": "RaZeIsHere-ItemShop/1.0"
    };
    if (env.ITEMSHOP_API_KEY) {
      headers.Authorization = "Bearer " + env.ITEMSHOP_API_KEY;
    }

    try {
      const upstream = await fetch(upstreamUrl, { headers });
      const body = await upstream.text();
      const responseHeaders = new Headers(CORS_HEADERS);
      responseHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "application/json; charset=utf-8");
      responseHeaders.set("Cache-Control", forceRefresh ? "no-store" : "public, max-age=" + cacheSeconds);
      const etag = upstream.headers.get("ETag");
      if (etag) responseHeaders.set("ETag", etag);
      const retryAfter = upstream.headers.get("Retry-After");
      if (retryAfter) responseHeaders.set("Retry-After", retryAfter);

      const response = new Response(body, {
        status: upstream.status,
        headers: responseHeaders
      });

      if (upstream.ok && !forceRefresh) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
      return response;
    } catch (error) {
      return json({
        error: {
          code: "upstream_unavailable",
          message: "Could not reach itemshop.gg. Please try again shortly."
        }
      }, 502);
    }
  }
};