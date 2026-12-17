# OpenCode Cowork Proxy Worker

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cucoleadan/opencode-cowork-proxy)

This project lets Claude use OpenCode Go models, and some OpenCode Zen models.

Claude normally speaks the Anthropic API format. OpenCode Go mostly speaks OpenAI-compatible API format. This small Cloudflare Worker sits in the middle and translates between them.

I covered how to set this up in Claude in [How to Use Claude Code for Free with OpenCode](https://vibestacklab.substack.com/p/how-to-use-claude-code-for-free-with).

### Image / Vision Support

When you attach an image in Claude Code and send it through this proxy, the request is automatically routed to **DeepSeek V4.1 Flash 1214** (`deepseek-v4.1-flash`), a vision-capable model available on both OpenCode Go and OpenCode Zen. This happens transparently: the proxy detects image blocks in your request, translates them to OpenAI's image format, and overrides the model to DeepSeek V4.1 Flash so the model can actually see the image.

No configuration needed. It works as long as you have an OpenCode Go or Zen subscription.

## Free Models

OpenCode Zen keeps a rotating list of free chat models. These are the ones currently listed for `/zen`, checked against `https://opencode.ai/zen/v1/models` in December 2026.

| Model | Model ID | Input | Output | Cached Read |
|-------|----------|-------|--------|-------------|
| Big Pickle | `big-pickle` | Free | Free | Free |
| DeepSeek V4.1 Flash 1214 Free | `deepseek-v4.1-flash-free` | Free | Free | Free |
| Flint 1.1 Free | `flint-v1.1-free` | Free | Free | Free |
| Hy4 flash Free | `hy4-flash-free` | Free | Free | Free |
| Iceman Free | `iceman-free` | Free | Free | Free |
| MiMo-V2.6-Flash Free | `mimo-v2.6-flash-free` | Free | Free | Free |
| Nemotron 3.5 Lightning Free | `nemotron-3.5-lightning-free` | Free | Free | Free |
| Nemotron 3.5 Super VL Free | `nemotron-3.5-super-vl-free` | Free | Free | Free |

These models are available at `https://opencode.ai/zen/v1/chat/completions` via the `/zen` prefix. Free models are limited-time offers, so check the [OpenCode Zen endpoint docs](https://opencode.ai/docs/zen/#endpoints) before relying on one. Free Zen models that use the Responses API (`muse-ember-1.1-free`, `subq-savant-1.4-free`) do not work through this proxy yet.

OpenCode Go also lists two free models, `beam-contributor` and `iceman-contributor-free`. Both use the chat-completions path and work through `/go`.

## Set Up In Claude

If you want the fastest working setup, use `mimo-v2.6-flash-free` as the first model.

1. Deploy this Worker to Cloudflare.
2. Copy your deployed Worker URL.
3. In Claude, open **Configure third-party Inference**.
4. Choose the gateway / third-party inference option.
5. Set the base URL to `YOUR_DEPLOYED_WORKER_URL/zen`.
6. Set the auth scheme to `x-api-key`.
7. Paste your OpenCode API key.
8. Add `mimo-v2.6-flash-free` as the model name.

Important: do not add `/v1/messages` to the URL. Claude adds that path automatically.

## Quick Claude Configuration

Use these values in Claude's **Configure third-party Inference** screen:

| Setting | Value |
|---------|-------|
| Provider | Gateway / third-party inference gateway |
| Base URL | `YOUR_DEPLOYED_WORKER_URL/zen` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode API key |
| Models | Add manually, for example `mimo-v2.6-flash-free` |

For the default example above, use `/zen` because `mimo-v2.6-flash-free` is a Zen model. Use `/go` for OpenCode Go models instead. Do not add `/v1/messages` yourself. Claude adds the API path automatically.

## What This Does

The Worker accepts Claude's Anthropic-style requests at `/v1/messages`, converts them to OpenAI-style requests, and sends them to OpenCode Go by default.

You can choose an OpenCode upstream by adding a prefix to the Worker URL:

| Worker URL suffix | Upstream |
|-------------------|----------|
| no suffix | OpenCode Go |
| `/go` | OpenCode Go |
| `/zen` | OpenCode Zen |

For example, use `YOUR_DEPLOYED_WORKER_URL/go` for Go models and `YOUR_DEPLOYED_WORKER_URL/zen` for Zen models.

It also handles tool calls, streaming, and DeepSeek reasoning output so coding-agent workflows work correctly.

Important: this proxy has been live-tested with `minimax-m3`. Other OpenCode Go models are included from the public OpenCode Go model list, but provider behavior can vary, especially around streaming usage/token accounting.

## Important Zen Limitation

OpenCode Zen support is partial.

This proxy currently works with Zen models that use the OpenAI-compatible `/chat/completions` endpoint.

Known Zen model categories that should work through `/zen`:

| Zen model category | Examples |
|--------------------|----------|
| OpenAI-compatible chat models | `minimax-m3`, `minimax-m2.7`, `minimax-m2.5`, `glm-5.3`, `glm-5.3-flash`, `kimi-k3`, `kimi-k3.1-pro`, `deepseek-v4-pro`, `deepseek-v4.1-flash`, `deepseek-v4.1-flash-fast`, `deepseek-v4.1-flash-ultra-fast`, `qwen3.8-max`, `qwen3.8-omni-flash`, `mistral-large-4`, `amazon-ergo-1.0`, `big-pickle`, `deepseek-v4.1-flash-free`, `flint-v1.1-free`, `hy4-flash-free`, `iceman-free`, `mimo-v2.6-flash-free`, `nemotron-3.5-lightning-free`, `nemotron-3.5-super-vl-free` |

Known Zen model categories that do not work yet through this proxy:

| Zen model category | Why it does not work yet |
|--------------------|--------------------------|
| Responses-only models such as `gpt-6-luna`, `gpt-5.6-luna`, `grok-4.7`, `gpt-5.4` | Zen exposes these through `/responses`, and this proxy does not yet translate Anthropic Messages to OpenAI Responses API. |
| Claude models such as `claude-opus-5-5`, `claude-sonnet-5`, `claude-haiku-5-5` | Zen exposes these through `/messages`; this proxy's `/zen` Claude path currently translates to OpenAI-compatible `/chat/completions`. |
| Qwen models such as `qwen3.8-flash`, `qwen3.6-plus`, `qwen3.5-plus` | Zen exposes these through `/messages` (Anthropic-compatible), not `/chat/completions`. |
| Gemini models such as `gemini-4-argon`, `gemini-4-neon`, `gemini-3.8-flash` | Zen exposes these through model-specific endpoints, not the generic chat-completions path used here. |

Use `/go` for OpenCode Go. Use `/zen` only for Zen models listed as OpenAI-compatible chat models in the [OpenCode Zen endpoint docs](https://opencode.ai/docs/zen/#endpoints).

## For Developers (OpenCode Cowork Proxy Worker)

Technically, this is a Cloudflare Worker gateway that lets Anthropic/Claude clients talk to OpenAI-compatible APIs, and lets OpenAI clients talk to Anthropic-compatible APIs.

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

Use Claude's **Configure third-party Inference** flow and add the Worker as a custom gateway.

Configure the gateway like this:

| Setting | Value |
|---------|-------|
| Base URL | Your deployed Worker URL, or add `/go` or `/zen` |
| Auth scheme | `x-api-key` |
| API key | Your OpenCode Go API key |
| Model | Add manually, for example `deepseek-v4-pro` |

Do not include `/v1/messages` in the Claude base URL. Claude will call `/v1/messages`; the Worker handles that path.

Use `/go` for OpenCode Go subscription models. Use `/zen` only for OpenCode Zen models available through the OpenAI-compatible `/chat/completions` endpoint. Zen GPT `/responses`, Zen Claude `/messages`, and Zen Gemini model-specific endpoints are not supported yet.

### Manual Model Setup

Claude may not discover the OpenCode Go models automatically. Add the model manually in **Configure third-party Inference**.

Common OpenCode Go model IDs, checked against `https://opencode.ai/inference/go/v1/models` in December 2026:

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
| Beam Contributor | `beam-contributor` | Chat Completions (free) |
| Iceman Contributor Free | `iceman-contributor-free` | Chat Completions (free) |
| SubQ Savant 1.4 Free | `subq-savant-1.4-free` | Responses (free) |

The proxy sends translated requests to the Go `/chat/completions` endpoint. OpenCode's docs state that every Go text model also works through the other API formats via Console translation, so the Native API column shows each model's primary API. Go also lists embedding models and decision models (`systemone`), which this proxy does not expose.

For the latest list, see the OpenCode Go endpoint docs:

```text
https://opencode.ai/docs/go/#endpoints
```

For OpenCode's own config files, model IDs use the `opencode-go/<model-id>` format. For Claude's third-party inference setup through this proxy, use the raw API model ID such as `deepseek-v4-pro`, `kimi-k3.1-pro`, or `minimax-m3`.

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
    },
    {
      "name": "beam-contributor"
    },
    {
      "name": "iceman-contributor-free"
    },
    {
      "name": "subq-savant-1.4-free"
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

The Worker is zero-config by default. It forwards to OpenCode Go using OpenAI-compatible format. You can also route to OpenCode Zen by adding `/zen` to the Worker URL.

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
YOUR_DEPLOYED_WORKER_URL/zen/mimo-v2.6-flash-free   # free Zen models
YOUR_DEPLOYED_WORKER_URL/go/deepseek-v4-pro   # paid Go models
```

Claude appends `/v1/messages`, so the full request becomes `YOUR_WORKER_URL/zen/mimo-v2.6-flash-free/v1/messages`. The proxy extracts the model from the path and uses it regardless of what Claude sends in the request body.

**Usage:**
1. Configure Claude with any Anthropic-looking model name (e.g. `claude-sonnet-4-5-20250514`) — this passes Claude's client-side validation.
2. Set the base URL to `YOUR_WORKER_URL/zen/REAL_MODEL_ID` (replace `REAL_MODEL_ID` with the actual OpenCode model).
3. The proxy silently maps the model for the upstream request.
4. The response uses the original model name you configured, so Claude sees consistency.

| Setting | Value |
|---------|-------|
| Base URL | `YOUR_WORKER_URL/zen/mimo-v2.6-flash-free` |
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
    base_url="YOUR_DEPLOYED_WORKER_URL/v1",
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

## Prompt Caching

When translating Anthropic to OpenAI, the gateway injects a `prompt_cache_key` derived from a hash of the system prompt. This keeps requests with the same system prompt routed to the same backend node when the upstream supports OpenAI-style prefix caching.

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
