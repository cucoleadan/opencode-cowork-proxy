import { Hono, Context, Next } from 'hono';
import { extractApiKey, validateApiKey } from './auth.js';
import { formatAnthropicToOpenAI } from './translate/request/anthropic-to-openai.js';
import { formatOpenAIToAnthropic } from './translate/request/openai-to-anthropic.js';
import { formatOpenAIToAnthropic as toAnthropicResponse } from './translate/response/openai-to-anthropic.js';
import { formatAnthropicToOpenAI as toOpenAIResponse } from './translate/response/anthropic-to-openai.js';
import { streamOpenAIToAnthropic } from './translate/stream/openai-to-anthropic.js';
import { streamAnthropicToOpenAI } from './translate/stream/anthropic-to-openai.js';

const GO_UPSTREAM = "https://opencode.ai/zen/go/v1";
const ZEN_UPSTREAM = "https://opencode.ai/zen/v1";
const DEFAULT_UPSTREAM = GO_UPSTREAM;
const VISION_MODEL = "qwen3.6-plus";
const API_START_PATHS = new Set(['v1', 'v2']);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type RouteInfo = {
  /** Normalized API path (e.g. /v1/messages) — prefix and model segment stripped */
  apiPath: string;
  /** Resolved upstream URL based on /go or /zen prefix */
  upstream: string;
  /** Model name extracted from URL path, if present */
  modelOverride: string | null;
};

type AppEnv = {
  Variables: {
    route: RouteInfo;
    apiKey: string;
  };
};

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

function stripPrefix(path: string, prefix: string): string | null {
  if (path === prefix) return "/";
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
  return null;
}

function extractModelSegment(path: string): { path: string; model: string | null } {
  const segments = path.replace(/^\/+/, '').split('/');
  if (segments.length > 0 && segments[0] && !API_START_PATHS.has(segments[0])) {
    return { path: '/' + segments.slice(1).join('/'), model: segments[0] };
  }
  return { path, model: null };
}

function resolveRoute(requestPath: string): RouteInfo {
  const goPath = stripPrefix(requestPath, '/go');
  if (goPath) {
    const { path: apiPath, model: modelOverride } = extractModelSegment(goPath);
    return { apiPath, upstream: GO_UPSTREAM, modelOverride };
  }

  const zenPath = stripPrefix(requestPath, '/zen');
  if (zenPath) {
    const { path: apiPath, model: modelOverride } = extractModelSegment(zenPath);
    return { apiPath, upstream: ZEN_UPSTREAM, modelOverride };
  }

  const { path: apiPath, model: modelOverride } = extractModelSegment(requestPath);
  return { apiPath, upstream: DEFAULT_UPSTREAM, modelOverride };
}

// ---------------------------------------------------------------------------
// Request / response helpers
// ---------------------------------------------------------------------------

function hasImages(body: any): boolean {
  if (!Array.isArray(body?.messages)) return false;
  return body.messages.some((msg: any) =>
    Array.isArray(msg.content) && msg.content.some((part: any) => part.type === 'image'),
  );
}

function buildAnthropicHeaders(c: Context<AppEnv>): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Api-Key': c.var.apiKey,
    'Anthropic-Version': c.req.header('Anthropic-Version') || '2023-06-01',
    ...(c.req.header('Anthropic-Beta')
      ? { 'Anthropic-Beta': c.req.header('Anthropic-Beta')! }
      : {}),
  };
}

/**
 * Return `"anthropic"` when the caller explicitly requests Anthropic-format
 * translation via the `X-Upstream-Format: anthropic` header, or `"openai"`
 * otherwise.
 */
function upstreamFormat(c: Context<AppEnv>): 'openai' | 'anthropic' {
  const fmt = (c.req.header('X-Upstream-Format') || 'openai').toLowerCase();
  return fmt === 'anthropic' ? 'anthropic' : 'openai';
}

/** Forward select upstream headers that matter for rate-limit / error diagnosis. */
function forwardUpstreamHeaders(upstreamRes: Response): Headers {
  const names = [
    'Content-Type',
    'Retry-After',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
  ] as const;
  const headers = new Headers();
  for (const name of names) {
    const value = upstreamRes.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

/** Resolve route info (upstream target, normalized API path, model override)
 *  from the request path and set it on the Hono context. */
async function routeMiddleware(c: Context<AppEnv>, next: Next) {
  c.set('route', resolveRoute(c.req.path));
  await next();
}

/** Extract and validate the API key. Returns 401 early on failure. */
async function authMiddleware(c: Context<AppEnv>, next: Next) {
  const key = extractApiKey(c.req.raw.headers);
  const err = validateApiKey(key);
  if (err) return c.json({ error: err }, 401);
  c.set('apiKey', key!);
  await next();
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

const app = new Hono<AppEnv>();

// ---- Global: resolve route info on every request ----
app.use('*', routeMiddleware);

// ---- Info / status (no auth required) ----
app.get('/', (c) => {
  const route = c.var.route;
  const upstream = c.req.header('X-Upstream-Url') || route.upstream;
  return c.json({
    name: 'opencode-cowork-proxy',
    upstream,
    routes: {
      '/go': GO_UPSTREAM,
      '/zen': ZEN_UPSTREAM,
    },
    endpoints: {
      '/v1/messages': 'Anthropic → upstream (translated if upstream=openai)',
      '/v1/chat/completions': 'OpenAI → upstream (translated if upstream=anthropic)',
      '/v1/models': 'Model discovery proxy',
    },
  });
});

// ---- API endpoints (auth required) ----
app.all('*', authMiddleware, async (c) => {
  const route = c.var.route;
  const upstream = c.req.header('X-Upstream-Url') || route.upstream;
  const fmt = upstreamFormat(c);

  // ── POST /v1/messages (Anthropic-style request) ──────────────────────
  if (route.apiPath === '/v1/messages' && c.req.method === 'POST') {
    if (fmt === 'openai') {
      // Anthropic → OpenAI translation → upstream OpenAI endpoint
      const body: any = await c.req.json();
      const originalModel = body.model;
      if (route.modelOverride) body.model = route.modelOverride;
      if (hasImages(body)) body.model = VISION_MODEL;

      const openaiBody = formatAnthropicToOpenAI(body);
      const res = await fetch(`${upstream}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${c.var.apiKey}`,
        },
        body: JSON.stringify(openaiBody),
      });
      if (!res.ok) {
        return new Response(await res.text(), {
          status: res.status,
          headers: forwardUpstreamHeaders(res),
        });
      }

      if (openaiBody.stream) {
        const stream = streamOpenAIToAnthropic(
          res.body as ReadableStream,
          originalModel,
        );
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          },
        });
      }

      const data: any = await res.json();
      return c.json(toAnthropicResponse(data, originalModel));
    }

    // Pass-through to Anthropic upstream
    const res = await fetch(`${upstream}/v1/messages`, {
      method: 'POST',
      headers: buildAnthropicHeaders(c),
      body: await c.req.text(),
    });
    return res;
  }

  // ── POST /v1/chat/completions (OpenAI-style request) ──────────────────
  if (route.apiPath === '/v1/chat/completions' && c.req.method === 'POST') {
    if (fmt === 'anthropic') {
      // OpenAI → Anthropic translation → upstream Anthropic endpoint
      const body: any = await c.req.json();
      const anthBody = formatOpenAIToAnthropic(body);

      const res = await fetch(`${upstream}/v1/messages`, {
        method: 'POST',
        headers: buildAnthropicHeaders(c),
        body: JSON.stringify(anthBody),
      });
      if (!res.ok) {
        return new Response(await res.text(), {
          status: res.status,
          headers: forwardUpstreamHeaders(res),
        });
      }

      if (anthBody.stream) {
        const stream = streamAnthropicToOpenAI(
          res.body as ReadableStream,
          anthBody.model,
        );
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          },
        });
      }

      const data: any = await res.json();
      return c.json(toOpenAIResponse(data, anthBody.model));
    }

    // Pass-through to OpenAI upstream
    const res = await fetch(`${upstream}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${c.var.apiKey}`,
      },
      body: await c.req.text(),
    });
    return res;
  }

  // ── GET /v1/models (model discovery) ─────────────────────────────────
  if (route.apiPath === '/v1/models' && c.req.method === 'GET') {
    const res =
      fmt === 'anthropic'
        ? await fetch(`${upstream}/v1/models`, {
            method: 'GET',
            headers: buildAnthropicHeaders(c),
          })
        : await fetch(`${upstream}/models`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${c.var.apiKey}` },
          });

    if (!res.ok) {
      return new Response(await res.text(), {
        status: res.status,
        headers: forwardUpstreamHeaders(res),
      });
    }
    return new Response(await res.text(), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Fallback: info on `/` or 404 on unknown paths ─────────────────────
  return c.json(
    {
      name: 'opencode-cowork-proxy',
      upstream,
      routes: {
        '/go': GO_UPSTREAM,
        '/zen': ZEN_UPSTREAM,
      },
      endpoints: {
        '/v1/messages': 'Anthropic → upstream (translated if upstream=openai)',
        '/v1/chat/completions':
          'OpenAI → upstream (translated if upstream=anthropic)',
        '/v1/models': 'Model discovery proxy',
      },
    },
    route.apiPath === '/' ? 200 : 404,
  );
});

export default app;

