# OpenCode Cowork Proxy Worker

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cucoleadan/opencode-cowork-proxy)

This project lets Claude Desktop, Claude Code, and OpenAI-compatible clients use OpenCode Go and OpenCode Console (pay-as-you-go) models.

Claude normally speaks the Anthropic API format. OpenCode exposes OpenAI, Anthropic, and Gemini-style endpoints. This small Cloudflare Worker sits in the middle and translates between them so one gateway URL works with any client.

### Image / Vision Support

When you attach an image in Claude Code and send it through this proxy, the request is automatically routed to **DeepSeek V4.1 Flash 1214** (`deepseek-v4.1-flash`), a vision-capable model available on both OpenCode Go and OpenCode Console. This happens transparently: the proxy detects image blocks in your request, translates them to OpenAI's image format, and overrides the model to DeepSeek V4.1 Flash so the model can actually see the image.

No configuration needed. It works with either an OpenCode Go or Console subscription.

## Free Models

Free chat models on OpenCode only work inside the OpenCode client. Requests to the OpenCode API from other clients, including this proxy, return `429 FreeUsageLimitError` or `403` depending on the model and plan.

Use OpenCode Go or paid Console models with this proxy. If you want the free models, run the OpenCode CLI directly.

## Set Up In Claude

If you want a quick working setup, use `glm-5.3-flash` on OpenCode Go.

1. Deploy this Worker to Cloudflare.
2. Copy your deployed Worker URL.
3. In Claude, open **Configure third-party Inference**.
4. Choose the gateway / third-party inference option.
5. Set the base URL to `YOUR_DEPLOYED_WORKER_URL/go`.
6. Set the auth scheme to `x-api-key`.
7. Paste your OpenCode Go API key.
8. Add `glm-5.3-flash` as the model name.

Important: do not add `/v1/messages` to the URL. Claude adds that path automatically.

## Quick Claude Configuration

Use these values in Claude's **Configure third-party Inference** screen:

| Setting | Value |
|---------|-------|
| Provider | Gateway / third-party inference gateway |
| Base URL | `YOUR_DEPLOYED_WORKER_URL/go` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode Go API key |
| Models | Add manually, for example `glm-5.3-flash` |

Use `/go` for OpenCode Go models. Use `/zen` or `/console` for OpenCode Console models, with a Console API key and workspace balance. Do not add `/v1/messages` yourself. Claude adds the API path automatically.

## What This Does

The Worker accepts Claude's Anthropic-style requests at `/v1/messages`, converts them to OpenAI-style requests, and sends them to OpenCode Go by default.

You can choose an OpenCode upstream by adding a prefix to the Worker URL:

| Worker URL suffix | Upstream |
|-------------------|----------|
| no suffix | OpenCode Go |
| `/go` | OpenCode Go |
| `/zen` | OpenCode Console (pay-as-you-go) |
| `/console` | OpenCode Console (pay-as-you-go) |

For example, use `YOUR_DEPLOYED_WORKER_URL/go` for Go models and `YOUR_DEPLOYED_WORKER_URL/zen` for Console models.

It also handles tool calls, streaming, and DeepSeek reasoning output so coding-agent workflows work correctly.

This proxy has been live-tested against OpenCode Go with `glm-5.3-flash`, `deepseek-v4.1-flash`, `kimi-k3.1-pro`, `minimax-m3`, `qwen3.8-flash`, `gpt-6-luna`, `claude-haiku-5-5`, `gemini-4-argon`, `grok-4.7`, and `muse-ember-1.1`. Vision routing was verified with `deepseek-v4.1-flash`.

## Model Support

All OpenCode Go and Console text models work through the OpenAI `/chat/completions` path. OpenCode translates each request to the model's native API, so GPT, Claude, Qwen, Gemini, Grok, and Muse models are supported through the same route.

The Native API column in the model table below shows each model's primary API. That is not a restriction on the proxy. OpenCode handles the translation.

OpenCode Go requires an `x-opencode-session` header on every request. The Worker sends one on all upstream calls. It forwards the incoming `x-opencode-session` header when present, and otherwise derives a stable session ID from the system prompt and first user message.

Free models are not supported through the proxy. OpenCode Go also lists `beam-contributor`, `iceman-contributor-free`, and `subq-savant-1.4-free` as free models. They need workspace privacy settings that allow training on request data, and return `400` without that setting.

## For Developers (OpenCode Cowork Proxy Worker)

Technically, this is a Cloudflare Worker gateway that lets Anthropic/Claude clients talk to OpenAI-compatible APIs, and lets OpenAI clients talk to Anthropic-compatible APIs.

The default upstream is [OpenCode Go](https://opencode.ai/docs/go/#endpoints):

```text
https://opencode.ai/inference/go
```

OpenCode request paths used by this Worker:

| API | Path |
|-----|------|
| OpenAI Chat Completions | `/openai/v1/chat/completions` |
| Anthropic Messages | `/anthropic/v1/messages` |
| Model discovery | `/openai/v1/models` |

```text
Claude / Anthropic SDK  ->  /v1/messages           ->  OpenAI-compatible upstream
OpenAI SDK              ->  /v1/chat/completions   ->  OpenAI-compatible upstream
OpenAI SDK              ->  /v1/chat/completions   ->  Anthropic upstream with x-upstream-format: anthropic
```

## Detailed Claude Setup

Use Claude's **Configure third-party Inference** flow and add the Worker as a custom gateway.

Configure the gateway like this:

| Setting | Value |
|---------|-------|
| Base URL | Your deployed Worker URL, or add `/go`, `/zen`, or `/console` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode Go or Console API key |
| Model | Add manually, for example `glm-5.3-flash` |

Do not include `/v1/messages` in the Claude base URL. Claude will call `/v1/messages`; the Worker handles that path.

Use `/go` for OpenCode Go subscription models. Use `/zen` or `/console` for paid OpenCode Console models from a workspace with balance.

### Manual Model Setup

Claude may not discover the OpenCode Go models automatically. Add the model manually in **Configure third-party Inference**.

Common OpenCode Go model IDs, checked against `https://opencode.ai/inference/go/openai/v1/models` in December 2026:

| Model | Model ID | Native API |
|-------|----------|------------|
| GLM-5.4 | `glm-5.4` | Chat Completions |
| GLM-5.3 | `glm-5.3` | Chat Completions |
| GLM-5.3-Flash | `glm-5.3-flash` | Chat Completions |
| Kimi K3.1 Pro | `kimi-k3.1-pro` | Chat Completions |
| Kimi K3 | `kimi-k3` | Chat Completions |
| DeepSeek V4 Pro | `deepseek-v4-pro` | Chat Completions |
| DeepSeek V4.1 Flash 1214 | `deepseek-v4.1-flash` | Chat Completions |
| DeepSeek V4.1 Flash 1214 Fast | `deepseek-v4.1-flash-fast` | Chat Completions |
| MiMo-V2.6-Pro | `mimo-v2.6-pro` | Chat Completions |
| MiMo-V2.6-Flash | `mimo-v2.6-flash` | Chat Completions |
| MiniMax M4 | `minimax-m4` | Chat Completions |
| MiniMax M3.1 Flash | `minimax-m3.1-flash` | Chat Completions |
| MiniMax M3 | `minimax-m3` | Messages |
| Qwen4 Max | `qwen4-max` | Messages |
| Qwen3.8 Max | `qwen3.8-max` | Messages |
| Qwen3.8 Flash | `qwen3.8-flash` | Messages |
| Qwen3.7 Plus | `qwen3.7-plus` | Messages |
| Hy4 | `hy4` | Chat Completions |
| Hy4 flash | `hy4-flash` | Chat Completions |
| LongCat-2.5 | `longcat-2.5` | Chat Completions |
| Step 5 | `step-5` | Chat Completions |
| Claude Haiku 5.5 | `claude-haiku-5-5` | Messages |
| GPT-6 Luna | `gpt-6-luna` | Responses |
| GPT-5.6 Luna | `gpt-5.6-luna` | Responses |
| Grok 4.7 | `grok-4.7` | Responses |
| Muse Ember 1.1 | `muse-ember-1.1` | Responses |
| Gemini 4 Argon | `gemini-4-argon` | Generate Content |

The proxy sends translated requests to the Go `/openai/v1/chat/completions` endpoint. OpenCode's docs state that every Go text model also works through the other API formats via Console translation, so the Native API column shows each model's primary API. Go also lists embedding models and decision models (`systemone`), which this proxy does not expose.

For the latest list, see the OpenCode Go endpoint docs:

```text
https://opencode.ai/docs/go/#endpoints
```

For OpenCode's own config files, model IDs use the `opencode-go/<model-id>` format. For Claude's third-party inference setup through this proxy, use the raw API model ID such as `glm-5.3-flash`, `deepseek-v4.1-flash`, or `minimax-m3`.

### `claude.json` Example

You can also configure Claude with a `claude.json` gateway entry. Replace the Worker URL and API key with your own values.

```json
{
  "inferenceProvider": "gateway",
  "inferenceGatewayBaseUrl": "YOUR_DEPLOYED_WORKER_URL/go",
  "inferenceGatewayApiKey": "YOUR_OPENCODE_GO_API_KEY",
  "inferenceGatewayAuthScheme": "x-api-key",
  "inferenceModels": [
    {
      "name": "glm-5.4"
    },
    {
      "name": "glm-5.3"
    },
    {
      "name": "glm-5.3-flash"
    },
    {
      "name": "kimi-k3.1-pro"
    },
    {
      "name": "kimi-k3"
    },
    {
      "name": "deepseek-v4-pro"
    },
    {
      "name": "deepseek-v4.1-flash"
    },
    {
      "name": "deepseek-v4.1-flash-fast"
    },
    {
      "name": "mimo-v2.6-pro"
    },
    {
      "name": "mimo-v2.6-flash"
    },
    {
      "name": "minimax-m4"
    },
    {
      "name": "minimax-m3.1-flash"
    },
    {
      "name": "minimax-m3"
    },
    {
      "name": "qwen4-max"
    },
    {
      "name": "qwen3.8-max"
    },
    {
      "name": "qwen3.8-flash"
    },
    {
      "name": "qwen3.7-plus"
    },
    {
      "name": "hy4"
    },
    {
      "name": "hy4-flash"
    },
    {
      "name": "longcat-2.5"
    },
    {
      "name": "step-5"
    },
    {
      "name": "claude-haiku-5-5"
    },
    {
      "name": "gpt-6-luna"
    },
    {
      "name": "gpt-5.6-luna"
    },
    {
      "name": "grok-4.7"
    },
    {
      "name": "muse-ember-1.1"
    },
    {
      "name": "gemini-4-argon"
    }
  ]
}
```

## Deploy On Cloudflare

This project is intended to run as a Cloudflare Worker. Deploy it to Cloudflare using either the deploy button above or Cloudflare's Git-based Worker deployment flow.

Use these settings when connecting the repository in Cloudflare:

| Setting | Value |
|---------|-------|
| Build command | empty |
| Deploy command | `npm run deploy` |
| Production branch | `main` |

Do not deploy this as a normal Node.js web app. `wrangler deploy` builds and publishes the Worker from `wrangler.toml`.

## Configuration

The Worker is zero-config by default. It forwards to OpenCode Go at `https://opencode.ai/inference/go` using OpenAI-compatible format. You can also route to OpenCode Console by adding `/zen` or `/console` to the Worker URL.

Optional request headers:

| Header | Default | Description |
|--------|---------|-------------|
| `x-upstream-url` | `https://opencode.ai/inference/go` | Upstream base URL. OpenCode bases use per-API paths. Custom non-OpenCode URLs use `/chat/completions`, `/v1/messages`, or `/models`. |
| `x-upstream-format` | `openai` | Upstream format: `openai` or `anthropic` |
| `x-api-key` | required | Upstream API key |
| `authorization` | optional | `Bearer <key>` also works |
| `x-opencode-session` | derived | Forwarded to OpenCode Go. If missing, the Worker derives a stable session ID from the system prompt and first user message. |
| `anthropic-version` | `2023-06-01` | Forwarded when calling Anthropic-compatible upstreams |
| `anthropic-beta` | unset | Forwarded when calling Anthropic-compatible upstreams |

The API key is validated locally before any upstream call. Missing or short keys receive a 401 response.

Prefix routes:

| Path prefix | Upstream base URL |
|-------------|-------------------|
| `/go` | `https://opencode.ai/inference/go` |
| `/zen` | `https://opencode.ai/inference` |
| `/console` | `https://opencode.ai/inference` |

### Model Name Override

Claude Desktop may reject model names that don't look like Anthropic models (e.g. `claude-sonnet-4-5` or `anthropic/claude-*`). To work around this, embed the real model name in the URL path after the prefix:

```
YOUR_DEPLOYED_WORKER_URL/go/glm-5.3-flash   # paid Go models
YOUR_DEPLOYED_WORKER_URL/zen/claude-haiku-5-5   # paid Console models
```

Claude appends `/v1/messages`, so the full request becomes `YOUR_WORKER_URL/go/glm-5.3-flash/v1/messages`. The proxy extracts the model from the path and uses it regardless of what Claude sends in the request body.

**Usage:**
1. Configure Claude with any Anthropic-looking model name (e.g. `claude-sonnet-4-5-20250514`). This passes Claude's client-side validation.
2. Set the base URL to `YOUR_WORKER_URL/go/REAL_MODEL_ID` (replace `REAL_MODEL_ID` with the actual OpenCode model).
3. The proxy silently maps the model for the upstream request.
4. The response uses the original model name you configured, so Claude sees consistency.

| Setting | Value |
|---------|-------|
| Base URL | `YOUR_WORKER_URL/go/glm-5.3-flash` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode Go API key |
| Model | `claude-sonnet-4-5-20250514` (any Anthropic-looking name) |

This works with all Go and Console models.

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
    base_url="YOUR_DEPLOYED_WORKER_URL/v1",
    api_key="your-opencode-go-api-key",
)

response = client.chat.completions.create(
    model="glm-5.3-flash",
    messages=[{"role": "user", "content": "Hello"}],
)
```

## OpenAI SDK To Anthropic

Set `x-upstream-format: anthropic` and point `x-upstream-url` at an Anthropic-compatible API.

```bash
curl YOUR_DEPLOYED_WORKER_URL/v1/chat/completions \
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
- Stable `x-opencode-session` headers for OpenCode Go

## Prompt Caching

When translating Anthropic to OpenAI, the gateway injects a `prompt_cache_key` derived from a hash of the system prompt. The same system prompt also produces a stable session ID when the client does not send `x-opencode-session`. This keeps requests with the same system prompt routed to the same backend node when the upstream supports OpenAI-style prefix caching.

Cache hit tokens from OpenAI-compatible usage metadata are mapped back to Anthropic's `cache_read_input_tokens` field.

## Development

```bash
npm install
npm test
npm run deploy -- --dry-run
```

Project structure:

```text
src/
├── index.ts                          Main Worker router and auth gate
├── auth.ts                           API key extraction and validation
├── cache.ts                          Prompt cache key and session ID utilities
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

## License

MIT. See [LICENSE](LICENSE).
