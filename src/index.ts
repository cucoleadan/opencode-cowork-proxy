import { Hono } from 'hono';
import { extractApiKey, validateApiKey, authErrorResponse } from './auth';
import { hashConversation } from './cache';
import { formatAnthropicToOpenAI } from './translate/request/anthropic-to-openai';
import { formatOpenAIToAnthropic } from './translate/request/openai-to-anthropic';
import { formatOpenAIToAnthropic as toAnthropicResponse } from './translate/response/openai-to-anthropic';
import { formatAnthropicToOpenAI as toOpenAIResponse } from './translate/response/anthropic-to-openai';
import { streamOpenAIToAnthropic } from './translate/stream/openai-to-anthropic';
import { streamAnthropicToOpenAI } from './translate/stream/anthropic-to-openai';

const GO_UPSTREAM = "https://opencode.ai/inference/go";
const CONSOLE_UPSTREAM = "https://opencode.ai/inference";
const DEFAULT_UPSTREAM = GO_UPSTREAM;
const VISION_MODEL = "deepseek-v4.1-flash";
const USER_AGENT = "opencode-cowork-proxy/3.0";

const OPENCODE_CHAT_PATH = "/openai/v1/chat/completions";
const OPENCODE_MESSAGES_PATH = "/anthropic/v1/messages";
const OPENCODE_MODELS_PATH = "/openai/v1/models";

const API_START_PATHS = new Set(['v1', 'v2']);

type RouteConfig = {
  path: string;
  upstream: string;
  modelOverride: string | null;
};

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

function routeConfig(request: Request): RouteConfig {
  const path = new URL(request.url).pathname;
  const goPath = stripPrefix(path, "/go");
  if (goPath) {
    const { path: remaining, model } = extractModelSegment(goPath);
    return { path: remaining, upstream: GO_UPSTREAM, modelOverride: model };
  }

  const zenPath = stripPrefix(path, "/zen");
  if (zenPath) {
    const { path: remaining, model } = extractModelSegment(zenPath);
    return { path: remaining, upstream: CONSOLE_UPSTREAM, modelOverride: model };
  }

  const consolePath = stripPrefix(path, "/console");
  if (consolePath) {
    const { path: remaining, model } = extractModelSegment(consolePath);
    return { path: remaining, upstream: CONSOLE_UPSTREAM, modelOverride: model };
  }

  const { path: remaining, model } = extractModelSegment(path);
  return { path: remaining, upstream: DEFAULT_UPSTREAM, modelOverride: model };
}

function getUpstream(request: Request, routeUpstream: string): string {
  return request.headers.get("X-Upstream-Url") || routeUpstream;
}

function normalizeUpstream(upstream: string): string {
  return upstream.replace(/\/+$/, '');
}

function isOpenCodeUpstream(upstream: string): boolean {
  const normalized = normalizeUpstream(upstream);
  return normalized === GO_UPSTREAM || normalized === CONSOLE_UPSTREAM;
}

function endpointFor(upstream: string, openCodePath: string, genericPath: string): string {
  const base = normalizeUpstream(upstream);
  return `${base}${isOpenCodeUpstream(base) ? openCodePath : genericPath}`;
}

function chatEndpoint(upstream: string): string {
  return endpointFor(upstream, OPENCODE_CHAT_PATH, '/chat/completions');
}

function messagesEndpoint(upstream: string): string {
  return endpointFor(upstream, OPENCODE_MESSAGES_PATH, '/v1/messages');
}

function modelsEndpoint(upstream: string, format: "openai" | "anthropic"): string {
  if (isOpenCodeUpstream(upstream)) {
    return endpointFor(upstream, format === "anthropic" ? '/v1/models' : OPENCODE_MODELS_PATH, '/models');
  }
  return endpointFor(upstream, '/models', format === "anthropic" ? '/v1/models' : '/models');
}

function upstreamFormat(request: Request): "openai" | "anthropic" {
  const fmt = (request.headers.get("X-Upstream-Format") || "openai").toLowerCase();
  return fmt === "anthropic" ? "anthropic" : "openai";
}

function resolveSessionId(request: Request, body?: any): string {
  const inbound = request.headers.get("x-opencode-session")?.trim();
  if (inbound) return inbound;

  const derived = body ? hashConversation(body?.system, body?.messages) : null;
  if (derived) return derived;

  return `ses_${crypto.randomUUID()}`;
}

function openaiHeaders(key: string, sessionId: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${key}`,
    "x-opencode-session": sessionId,
    "User-Agent": USER_AGENT,
  };
}

function anthropicHeaders(request: Request, key: string, sessionId: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-Key": key,
    "Anthropic-Version": request.headers.get("Anthropic-Version") || "2023-06-01",
    "x-opencode-session": sessionId,
    "User-Agent": USER_AGENT,
  };
  const beta = request.headers.get("Anthropic-Beta");
  if (beta) headers["Anthropic-Beta"] = beta;
  return headers;
}

function parseJsonBody(rawBody: string): any {
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

function hasImages(body: any): boolean {
  const messages = body?.messages;
  if (!Array.isArray(messages)) return false;
  return messages.some((msg: any) =>
    Array.isArray(msg.content) && msg.content.some((part: any) => part.type === "image")
  );
}

function upstreamErrorResponse(res: Response, body: string): Response {
  const headers = new Headers();
  for (const name of ["Content-Type", "Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"]) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(body, { status: res.status, headers });
}

async function handleRequest(request: Request): Promise<Response> {
  const route = routeConfig(request);
  const upstream = getUpstream(request, route.upstream);
  const fmt = upstreamFormat(request);

  // Anthropic → OpenAI (for Claude Desktop/Cowork → any OpenAI API)
  if (route.path === '/v1/messages' && request.method === 'POST') {
      const key = extractApiKey(request.headers);
      const err = validateApiKey(key);
      if (err) return authErrorResponse(err);

      if (fmt === "openai") {
        const req = await request.json();
        const originalModel = req.model;
        if (route.modelOverride) req.model = route.modelOverride;
        if (hasImages(req)) {
          req.model = VISION_MODEL;
        }
        const openaiReq = formatAnthropicToOpenAI(req);
        const sessionId = resolveSessionId(request, req);
        const res = await fetch(chatEndpoint(upstream), {
          method: "POST",
          headers: openaiHeaders(key!, sessionId),
          body: JSON.stringify(openaiReq),
        });
        if (!res.ok) return upstreamErrorResponse(res, await res.text());

        if (openaiReq.stream) {
          return new Response(streamOpenAIToAnthropic(res.body as ReadableStream, originalModel), {
            headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive" },
          });
        }
        const data: any = await res.json();
        return new Response(JSON.stringify(toAnthropicResponse(data, originalModel)), {
          headers: { "Content-Type": "application/json" },
        });
      }

      // Pass-through to Anthropic upstream
      const rawBody = await request.text();
      const sessionId = resolveSessionId(request, parseJsonBody(rawBody));
      const res = await fetch(messagesEndpoint(upstream), {
        method: "POST",
        headers: anthropicHeaders(request, key!, sessionId),
        body: rawBody,
      });
      return res;
  }

  // OpenAI → Anthropic (or pass-through)
  if (route.path === '/v1/chat/completions' && request.method === 'POST') {
      const key = extractApiKey(request.headers);
      const err = validateApiKey(key);
      if (err) return authErrorResponse(err);

      if (fmt === "anthropic") {
        const req = await request.json();
        const anthReq = formatOpenAIToAnthropic(req);
        const sessionId = resolveSessionId(request, req);
        const res = await fetch(messagesEndpoint(upstream), {
          method: "POST",
          headers: anthropicHeaders(request, key!, sessionId),
          body: JSON.stringify(anthReq),
        });
        if (!res.ok) return upstreamErrorResponse(res, await res.text());

        if (anthReq.stream) {
          return new Response(streamAnthropicToOpenAI(res.body as ReadableStream, anthReq.model), {
            headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive" },
          });
        }
        const data: any = await res.json();
        return new Response(JSON.stringify(toOpenAIResponse(data, anthReq.model)), {
          headers: { "Content-Type": "application/json" },
        });
      }

      // Pass-through to OpenAI upstream
      const rawBody = await request.text();
      const sessionId = resolveSessionId(request, parseJsonBody(rawBody));
      const res = await fetch(chatEndpoint(upstream), {
        method: "POST",
        headers: openaiHeaders(key!, sessionId),
        body: rawBody,
      });
      return res;
  }

  // Model discovery
  if (route.path === '/v1/models' && request.method === 'GET') {
      const key = extractApiKey(request.headers);
      const err = validateApiKey(key);
      if (err) return authErrorResponse(err);

      const sessionId = resolveSessionId(request);
      const res = fmt === "anthropic"
        ? await fetch(modelsEndpoint(upstream, "anthropic"), {
            method: "GET",
            headers: anthropicHeaders(request, key!, sessionId),
          })
        : await fetch(modelsEndpoint(upstream, "openai"), {
            method: "GET",
            headers: openaiHeaders(key!, sessionId),
      });
      if (!res.ok) return upstreamErrorResponse(res, await res.text());
      return new Response(await res.text(), { headers: { "Content-Type": "application/json" } });
  }

  return new Response(JSON.stringify({
    name: "opencode-cowork-proxy",
    upstream,
    routes: {
      "/go": GO_UPSTREAM,
      "/zen": CONSOLE_UPSTREAM,
      "/console": CONSOLE_UPSTREAM,
    },
    endpoints: {
      "/v1/messages": "Anthropic → upstream (translated if upstream=openai)",
      "/v1/chat/completions": "OpenAI → upstream (translated if upstream=anthropic)",
      "/v1/models": "Model discovery proxy",
    },
  }, null, 2), {
    headers: { "Content-Type": "application/json" },
    status: route.path === '/' ? 200 : 404,
  });
}

const app = new Hono();
app.all('*', (c) => handleRequest(c.req.raw));

export default app;
