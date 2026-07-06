/**
 * Netlify Functions v2 entry point.
 *
 * Netlify Functions v2 accept a standard Web API `Request` and return a
 * `Response` — exactly what Hono's `app.fetch()` expects. No adapter needed.
 *
 * This handler passes every incoming request straight through to the Hono app,
 * which handles routing, auth, protocol translation, and streaming (SSE).
 *
 * Limitations (per Netlify Functions v2 streaming):
 *   - 10s timeout for streaming responses
 *   - 20 MB response size limit for streaming
 */

import app from '../../src/index';

export default async function handler(request: Request) {
  try {
    return await app.fetch(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }
}
