/**
 * Cloudflare Worker — proxy do OpenRouter AI + GAS klientów
 * Backend dla aplikacji ERP "Producent Serów" (SaaS).
 *
 * Sekrety (NIE wpisywać tu, użyć `wrangler secret put`):
 *   - OPENROUTER_KEY  : Twój klucz OpenRouter (sk-or-v1-...)
 *   - TENANTS_JSON    : mapa tenantów, np. {"klient1":{"webhook":"https://...","aktywny":true,"nazwa":"Serowarnia X"}}
 *
 * KV binding "KV" (rate limiting): utwórz przez `wrangler kv:namespace create RATE_LIMIT`,
 * potem wpisz returned ID do wrangler.toml.
 *
 * Endpoints:
 *   POST /ai?t=<tenant>     - body: OpenRouter chat payload → proxy z Twoim kluczem + rate limit
 *   POST /erp?t=<tenant>    - body: ERP payload {modul,...} → proxy do GAS klienta
 *   GET  /cfo?t=<tenant>&period=...&dateFrom=...&dateTo=...  - proxy do GAS klienta (analityka CFO)
 *   GET  /zdrowie?t=<tenant> - health check
 */

const RATE_LIMIT_AI_PER_DAY = 100;   // domyślny limit AI msg/tenant/dzień
const MAX_TOKENS_CAP = 1000;          // twardy limit na każdy request AI

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
};

export default {
    async fetch(req, env) {
        if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

        const url = new URL(req.url);
        const tenant = url.searchParams.get('t');

        // ── Walidacja tenanta ──
        let tenants;
        try {
            tenants = JSON.parse(env.TENANTS_JSON || '{}');
        } catch (e) {
            return json({ status: 'blad', message: 'TENANTS_JSON malformed' }, 500);
        }
        if (!tenant || !tenants[tenant]?.aktywny) {
            return json({ status: 'blad', message: 'Nieznany lub nieaktywny tenant' }, 403);
        }
        const tCfg = tenants[tenant];

        try {
            switch (url.pathname) {
                case '/ai':       return await proxyAi(req, env, tenant, tCfg);
                case '/erp':      return await proxyErp(req, tCfg);
                case '/cfo':      return await proxyCfo(url, tCfg);
                case '/zdrowie':  return json({ status: 'ok', tenant: tCfg.nazwa || tenant });
                default:          return json({ status: 'blad', message: 'Nieznany endpoint' }, 404);
            }
        } catch (e) {
            return json({ status: 'blad', message: e.message }, 500);
        }
    }
};

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { ...CORS, 'Content-Type': 'application/json' }
    });
}

async function proxyAi(req, env, tenant, tCfg) {
    if (req.method !== 'POST') return json({ status: 'blad', message: 'POST only' }, 405);

    // Rate limit: liczba requestów AI dziennie per tenant
    const today = new Date().toISOString().slice(0, 10);
    const rlKey = `rate:${tenant}:${today}`;
    const count = parseInt((await env.KV.get(rlKey)) || '0', 10);
    const limit = tCfg.rate_limit_ai || RATE_LIMIT_AI_PER_DAY;
    if (count >= limit) {
        return json({
            status: 'blad',
            message: `Dzienny limit AI wyczerpany (${limit} zapytań). Spróbuj jutro.`,
            limit, used: count
        }, 429);
    }
    await env.KV.put(rlKey, String(count + 1), { expirationTtl: 86400 });

    const body = await req.json();
    // Wymuś bezpieczne parametry — chroni przed cost runaway
    body.max_tokens = Math.min(body.max_tokens || 800, MAX_TOKENS_CAP);

    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${env.OPENROUTER_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://mdapp.pages.dev',
            'X-Title': `Producent Serów (${tenant})`,
        },
        body: JSON.stringify(body),
    });
    const text = await r.text();
    return new Response(text, {
        status: r.status,
        headers: { ...CORS, 'Content-Type': 'application/json' }
    });
}

async function proxyErp(req, tCfg) {
    if (req.method !== 'POST') return json({ status: 'blad', message: 'POST only' }, 405);
    if (!tCfg.webhook) return json({ status: 'blad', message: 'Brak webhook URL dla tenanta' }, 500);

    const body = await req.text();
    const r = await fetch(tCfg.webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        redirect: 'follow',
    });
    const text = await r.text();
    return new Response(text, {
        status: r.status,
        headers: { ...CORS, 'Content-Type': 'application/json' }
    });
}

async function proxyCfo(url, tCfg) {
    if (!tCfg.webhook) return json({ status: 'blad', message: 'Brak webhook URL dla tenanta' }, 500);

    // Forward tylko białą listę parametrów; NIE przekazujemy callback (GAS zwróci czysty JSON)
    const params = new URLSearchParams();
    ['period', 'dateFrom', 'dateTo'].forEach(k => {
        const v = url.searchParams.get(k);
        if (v) params.set(k, v);
    });
    const target = `${tCfg.webhook}?${params.toString()}`;
    const r = await fetch(target, { redirect: 'follow' });
    const text = await r.text();
    return new Response(text, {
        status: r.status,
        headers: { ...CORS, 'Content-Type': 'application/json' }
    });
}
