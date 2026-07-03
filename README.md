# OpenCode Cowork Proxy

**Standard Node.js API proxy** — translates between Anthropic (`/v1/messages`) and OpenAI (`/v1/chat/completions`) formats.

Claude normally speaks the Anthropic API format. OpenCode Go mostly speaks OpenAI-compatible API format. This proxy sits in the middle and translates between them.

I covered how to set this up in Claude in [How to Use Claude Code for Free with OpenCode](https://vibestacklab.substack.com/p/how-to-use-claude-code-for-free-with).

### Image / Vision Support

When you attach an image in Claude Code and send it through this proxy, the request is automatically routed to **Qwen3.6 Plus** (`qwen3.6-plus`) — a vision-capable model available on both OpenCode Go and OpenCode Zen. This happens transparently: the proxy detects image blocks in your request, translates them to OpenAI's image format, and overrides the model to Qwen3.6 Plus so the model can actually see the image.

No configuration needed — it just works as long as you have an OpenCode Go or Zen subscription.

## Free Models

We support a pay-as-you-go model. Below are the prices per 1M tokens for completely free models available through OpenCode Zen.

| Model | Model ID | Input | Output | Cached Read |
|-------|----------|-------|--------|-------------|
| Big Pickle | `big-pickle` | Free | Free | Free |
| DeepSeek V4 Flash Free | `deepseek-v4-flash-free` | Free | Free | Free |
| MiMo-V2.5 Free | `mimo-v2.5-free` | Free | Free | Free |
| North Mini Code Free | `north-mini-code-free` | Free | Free | Free |
| Nemotron 3 Ultra Free | `nemotron-3-ultra-free` | Free | Free | Free |

These models are available at `https://opencode.ai/zen/v1/chat/completions` via the `/zen` prefix. For the full model list and latest pricing, see the [OpenCode Zen endpoint docs](https://opencode.ai/docs/zen/#endpoints).

## Set Up In Claude

If you want the fastest working setup, use `mimo-v2.5-free` as the first model.

1. Deploy this proxy to your server (see [Deploy as Standard Node.js App](#deploy-as-standard-nodejs-app)).
2. Copy your deployed proxy URL.
3. In Claude, open **Configure third-party Inference**.
4. Choose the gateway / third-party inference option.
5. Set the base URL to `YOUR_DEPLOYED_PROXY_URL/zen`.
6. Set the auth scheme to `x-api-key`.
7. Paste your OpenCode API key.
8. Add `mimo-v2.5-free` as the model name.

Important: do not add `/v1/messages` to the URL. Claude adds that path automatically.

## Quick Claude Configuration

Use these values in Claude's **Configure third-party Inference** screen:

| Setting | Value |
|---------|-------|
| Provider | Gateway / third-party inference gateway |
| Base URL | `YOUR_DEPLOYED_PROXY_URL/zen` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode API key |
| Models | Add manually, for example `mimo-v2.5-free` |

For the default example above, use `/zen` because `mimo-v2.5-free` is a Zen model. Use `/go` for OpenCode Go models instead. Do not add `/v1/messages` yourself. Claude adds the API path automatically.

## What This Does

The proxy accepts Claude's Anthropic-style requests at `/v1/messages`, converts them to OpenAI-style requests, and sends them to OpenCode Go by default.

You can choose an OpenCode upstream by adding a prefix to the proxy URL:

| Proxy URL suffix | Upstream |
|-------------------|----------|
| no suffix | OpenCode Go |
| `/go` | OpenCode Go |
| `/zen` | OpenCode Zen |

For example, use `YOUR_DEPLOYED_PROXY_URL/go` for Go models and `YOUR_DEPLOYED_PROXY_URL/zen` for Zen models.

It also handles tool calls, streaming, and DeepSeek reasoning output so coding-agent workflows work correctly.

Important: this proxy has been live-tested with `minimax-m3` and `minimax-m2.7`. Other OpenCode Go models are included from the public OpenCode Go model list, but provider behavior can vary, especially around streaming usage/token accounting.

## Important Zen Limitation

OpenCode Zen support is partial.

This proxy currently works with Zen models that use the OpenAI-compatible `/chat/completions` endpoint.

Known Zen model categories that should work through `/zen`:

| Zen model category | Examples |
|--------------------|----------|
| OpenAI-compatible chat models | `minimax-m2.7`, `minimax-m2.5`, `mimo-v2.5-free`, `glm-5.2`, `glm-5.1`, `glm-5`, `kimi-k2.5`, `kimi-k2.6`, `grok-build-0.1`, `big-pickle`, `deepseek-v4-pro`, `deepseek-v4-flash`, `deepseek-v4-flash-free`, `north-mini-code-free`, `nemotron-3-ultra-free` |

Known Zen model categories that do not work yet through this proxy:

| Zen model category | Why it does not work yet |
|--------------------|--------------------------|
| GPT models such as `gpt-5.5`, `gpt-5.5-pro`, `gpt-5.4`, `gpt-5.4-pro`, `gpt-5.3-codex`, `gpt-5.2` | Zen exposes these through `/responses`, and this proxy does not yet translate Anthropic Messages to OpenAI Responses API. |
| Claude models such as `claude-opus-4-8`, `claude-sonnet-4-6`, `claude-haiku-4-5` | Zen exposes these through `/messages`; this proxy's `/zen` Claude path currently translates to OpenAI-compatible `/chat/completions`. |
| Qwen models such as `qwen3.7-max`, `qwen3.7-plus`, `qwen3.6-plus`, `qwen3.5-plus` | Zen exposes these through `/messages` (Anthropic-compatible), not `/chat/completions`. |
| Gemini models such as `gemini-3.5-flash`, `gemini-3.1-pro`, `gemini-3-flash` | Zen exposes these through model-specific endpoints, not the generic chat-completions path used here. |

Use `/go` for OpenCode Go. Use `/zen` only for Zen models listed as OpenAI-compatible chat models in the [OpenCode Zen endpoint docs](https://opencode.ai/docs/zen/#endpoints).

## For Developers (OpenCode Cowork Proxy)

Technically, this is a standard Node.js API proxy that lets Anthropic/Claude clients talk to OpenAI-compatible APIs, and lets OpenAI clients talk to Anthropic-compatible APIs.

The default upstream is [OpenCode Go](https://opencode.ai/docs/go/#endpoints):

```text
https://opencode.ai/zen/go/v1
```

This means Claude can be configured to use OpenCode Go models through this proxy without additional server-side configuration.

```text
Claude / Anthropic SDK  ->  /v1/messages           ->  OpenAI-compatible upstream
OpenAI SDK              ->  /v1/chat/completions   ->  OpenAI-compatible upstream
OpenAI SDK              ->  /v1/chat/completions   ->  Anthropic upstream with x-upstream-format: anthropic
```

## Detailed Claude Setup

Use Claude's **Configure third-party Inference** flow and add the proxy as a custom gateway.

Configure the gateway like this:

| Setting | Value |
|---------|-------|
| Base URL | Your deployed proxy URL, or add `/go` or `/zen` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode Go API key |
| Model | Add manually, for example `deepseek-v4-pro` |

Do not include `/v1/messages` in the Claude base URL. Claude will call `/v1/messages`; the proxy handles that path.

Use `/go` for OpenCode Go subscription models. Use `/zen` only for OpenCode Zen models available through the OpenAI-compatible `/chat/completions` endpoint. Zen GPT `/responses`, Zen Claude `/messages`, and Zen Gemini model-specific endpoints are not supported yet.

### Manual Model Setup

Claude may not discover the OpenCode Go models automatically. Add the model manually in **Configure third-party Inference**.

Common OpenCode Go model IDs:

| Model | Model ID | Upstream API style |
|-------|----------|--------------------|
| GLM-5.2 | `glm-5.2` | OpenAI-compatible |
| GLM-5.1 | `glm-5.1` | OpenAI-compatible |
| Kimi K2.7 | `kimi-k2.7` | OpenAI-compatible |
| Kimi K2.6 | `kimi-k2.6` | OpenAI-compatible |
| DeepSeek V4 Pro | `deepseek-v4-pro` | OpenAI-compatible |
| DeepSeek V4 Flash | `deepseek-v4-flash` | OpenAI-compatible |
| MiMo-V2.5-Pro | `mimo-v2.5-pro` | OpenAI-compatible |
| MiMo-V2.5 | `mimo-v2.5` | OpenAI-compatible |
| MiniMax M3 | `minimax-m3` | Anthropic-compatible upstream |
| MiniMax M2.7 | `minimax-m2.7` | Anthropic-compatible upstream |
| MiniMax M2.5 | `minimax-m2.5` | Anthropic-compatible upstream |
| Qwen3.7 Max | `qwen3.7-max` | Anthropic-compatible upstream |
| Qwen3.7 Plus | `qwen3.7-plus` | Anthropic-compatible upstream |
| Qwen3.6 Plus | `qwen3.6-plus` | Anthropic-compatible upstream |

For the latest list, see the OpenCode Go endpoint docs:

```text
https://opencode.ai/docs/go/#endpoints
```

For OpenCode's own config files, model IDs use the `opencode-go/<model-id>` format. For Claude's third-party inference setup through this proxy, use the raw API model ID such as `deepseek-v4-pro`, `kimi-k2.6`, or `minimax-m3`.

### `claude.json` Example

You can also configure Claude with a `claude.json` gateway entry. Replace the proxy URL and API key with your own values.

```json
{
  "inferenceProvider": "gateway",
  "inferenceGatewayBaseUrl": "YOUR_DEPLOYED_PROXY_URL/go",
  "inferenceGatewayApiKey": "YOUR_OPENCODE_GO_API_KEY",
  "inferenceGatewayAuthScheme": "x-api-key",
  "inferenceModels": [
    {
      "name": "glm-5.2"
    },
    {
      "name": "glm-5.1"
    },
    {
      "name": "kimi-k2.7"
    },
    {
      "name": "kimi-k2.6"
    },
    {
      "name": "deepseek-v4-pro"
    },
    {
      "name": "deepseek-v4-flash"
    },
    {
      "name": "mimo-v2.5-pro"
    },
    {
      "name": "mimo-v2.5"
    },
    {
      "name": "minimax-m3"
    },
    {
      "name": "minimax-m2.7"
    },
    {
      "name": "minimax-m2.5"
    },
    {
      "name": "qwen3.7-max"
    },
    {
      "name": "qwen3.7-plus"
    },
    {
      "name": "qwen3.6-plus"
    }
  ]
}
```

## Deploy as Standard Node.js App

This is a standard Node.js project. Deploy it on any Node.js-compatible platform (VPS, Railway, Render, Fly.io, Docker).

### Quick start

```bash
# Install dependencies
npm install

# Development with hot reload
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

### Docker deployment

```bash
# Build image
docker build -t opencode-proxy .

# Run
docker run -d -p 3000:3000 opencode-proxy
```

| Setting | Value |
|---------|-------|
| Port | `3000` (configurable via `PORT` env) |
| Start command | `npm start` or `node dist/dev.js` |
| Build command | `npm run build` |

## Configuration

The proxy is zero-config by default. It forwards to OpenCode Go using OpenAI-compatible format. You can also route to OpenCode Zen by adding `/zen` to the proxy URL.

Optional request headers:

| Header | Default | Description |
|--------|---------|-------------|
| `x-upstream-url` | `https://opencode.ai/zen/go/v1` | Upstream API base URL |
| `x-upstream-format` | `openai` | Upstream format: `openai` or `anthropic` |
| `x-api-key` | required | Upstream API key |
| `authorization` | optional | `Bearer <key>` also works |
| `anthropic-version` | `2023-06-01` | Forwarded when calling Anthropic-compatible upstreams |
| `anthropic-beta` | unset | Forwarded when calling Anthropic-compatible upstreams |

The API key is validated locally before any upstream call. Missing or short keys receive a 401 response.

Prefix routes:

| Path prefix | Upstream base URL |
|-------------|-------------------|
| `/go` | `https://opencode.ai/zen/go/v1` |
| `/zen` | `https://opencode.ai/zen/v1` |

### Model Name Override

Claude Desktop may reject model names that don't look like Anthropic models (e.g. `claude-sonnet-4-5` or `anthropic/claude-*`). To work around this, embed the real model name in the URL path after the prefix:

```
YOUR_DEPLOYED_PROXY_URL/zen/mimo-v2.5-free   # free Zen models
YOUR_DEPLOYED_PROXY_URL/go/deepseek-v4-pro   # paid Go models
```

Claude appends `/v1/messages`, so the full request becomes `YOUR_PROXY_URL/zen/mimo-v2.5-free/v1/messages`. The proxy extracts the model from the path and uses it regardless of what Claude sends in the request body.

**Usage:**
1. Configure Claude with any Anthropic-looking model name (e.g. `claude-sonnet-4-5-20250514`) — this passes Claude's client-side validation.
2. Set the base URL to `YOUR_PROXY_URL/zen/REAL_MODEL_ID` (replace `REAL_MODEL_ID` with the actual OpenCode model).
3. The proxy silently maps the model for the upstream request.
4. The response uses the original model name you configured, so Claude sees consistency.

| Setting | Value |
|---------|-------|
| Base URL | `YOUR_PROXY_URL/zen/mimo-v2.5-free` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode API key |
| Model | `claude-sonnet-4-5-20250514` (any Anthropic-looking name) |

This works with all Go and Zen models.

## API Endpoints

| Path | Method | Purpose |
|------|--------|---------|
| `/v1/messages` | POST | Anthropic Messages API. Translates to OpenAI format by default. |
| `/v1/chat/completions` | POST | OpenAI Chat Completions API. Pass-through by default. |
| `/v1/models` | GET | Model discovery proxy. |

## OpenAI SDK Usage

Point any OpenAI-compatible client at the gateway. By default, `/v1/chat/completions` passes through to OpenCode Go.

```python
from openai import OpenAI

client = OpenAI(
    base_url="YOUR_DEPLOYED_PROXY_URL/v1",
    api_key="your-opencode-go-api-key",
)

response = client.chat.completions.create(
    model="deepseek-v4-pro",
    messages=[{"role": "user", "content": "Hello"}],
)
```

## OpenAI SDK To Anthropic

Set `x-upstream-format: anthropic` and point `x-upstream-url` at an Anthropic-compatible API.

```bash
curl YOUR_DEPLOYED_PROXY_URL/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_ANTHROPIC_KEY" \
  -H "x-upstream-url: https://api.anthropic.com" \
  -H "x-upstream-format: anthropic" \
  -d '{"model":"claude-sonnet-4-20250514","messages":[{"role":"user","content":"Hello"}]}'
```

## Translation Notes

The gateway handles:

- Anthropic Messages requests to OpenAI Chat Completions requests
- OpenAI Chat Completions responses to Anthropic Messages responses
- Tool calls and tool results in both directions
- Streaming SSE in both directions
- DeepSeek/OpenAI `reasoning_content` as Anthropic `thinking` blocks
- Prompt cache key injection for OpenAI-style prefix caching

## Prompt Caching

When translating Anthropic to OpenAI, the gateway injects a `prompt_cache_key` derived from a hash of the system prompt. This keeps requests with the same system prompt routed to the same backend node when the upstream supports OpenAI-style prefix caching.

Cache hit tokens from OpenAI-compatible usage metadata are mapped back to Anthropic's `cache_read_input_tokens` field.

## Development

```bash
npm install
npm run dev      # development with hot reload
npm test         # run tests
npm run build    # production build
```

Project structure:

```text
src/
├── index.ts                          Main proxy router and auth gate
├── auth.ts                           API key extraction and validation
├── cache.ts                          Prompt cache key utilities
└── translate/
    ├── request/                      Request translators
    ├── response/                     Response translators
    └── stream/                       SSE stream translators
test/
├── auth.test.ts
├── cache.test.ts
├── index.test.ts
├── request.test.ts
├── response.test.ts
└── stream.test.ts
```

## Community Resources

Community-maintained projects that complement this proxy. These are independently maintained by their respective authors.

- [claude-cowork-local](https://github.com/a-a-borodin/claude-cowork-local) - A local wrapper that helps avoid shared Cloudflare IP rate limits when using the free Zen tier.

## License

MIT. See [LICENSE](LICENSE).
