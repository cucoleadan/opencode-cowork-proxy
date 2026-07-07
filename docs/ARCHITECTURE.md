# 架构文档

> **最后验证:** 2026-07-03

## 概述

opencode-vercel-proxy 是一个**双向 AI API 协议翻译网关**。它位于客户端与 AI 提供商上游之间，负责在 Anthropic Messages API 和 OpenAI Chat Completions API 两种协议格式之间进行实时互转。

```
┌─────────────┐     Anthropic/OpenAI 格式     ┌──────────────────┐    转发/转换后格式    ┌──────────────┐
│  AI 客户端   │ ────────────────────────────▶ │   opencode-proxy  │ ──────────────────▶ │  AI 上游服务  │
│ (Claude等)   │ ◀──────────────────────────── │ (Hono on Bun)   │ ◀────────────────── │ (OpenCode等)  │
└─────────────┘     SSE 流 / JSON 响应        └──────────────────┘                      └──────────────┘
```

## 请求流转

### 1. 路由分发 (`src/index.ts`)

所有请求进入 `app.all('*')` 后，由 `routeConfig()` 函数解析路径并决定上游目标:

```
请求路径 → routeConfig()
  ├─ /go/v1/...   → upstream = "opencode.ai/zen/go/v1"   (路径剥离 /go)
  ├─ /zen/v1/...  → upstream = "opencode.ai/zen/v1"      (路径剥离 /zen)
  ├─ /{model}/v1/... → 提取 model 作为 modelOverride       (默认上游)
  └─ /v1/...      → 默认上游 (无模型覆盖)
```

路径中的模型名段（例如 `/qwen3.6-plus/v1/messages` 中的 `qwen3.6-plus`）会被提取为 `modelOverride`，覆盖请求体中的 `model` 字段。

### 2. 协议检测

`upstreamFormat()` 根据请求头 `X-Upstream-Format` 决定上游的协议格式:

| 头值 | 含义 |
|------|------|
| `openai` (默认) | 上游是 OpenAI 格式 → 入站 Anthropic 需转 OpenAI |
| `anthropic` | 上游是 Anthropic 格式 → 入站 OpenAI 需转 Anthropic |

`X-Upstream-Url` 头可覆盖上游地址，用于调试或自定义路由。

### 3. 请求处理

```
handleRequest(request)
  ├─ /v1/messages POST ─── Anthropic 入站
  │   ├─ fmt=openai    → 转 OpenAI 请求 → 取上游 → 非流式转响应 / 流式转 SSE
  │   └─ fmt=anthropic → 透传到上游 /v1/messages
  │
  ├─ /v1/chat/completions POST ─── OpenAI 入站
  │   ├─ fmt=anthropic → 转 Anthropic 请求 → 取上游 → 非流式转响应 / 流式转 SSE
  │   └─ fmt=openai    → 透传到上游 /v1/chat/completions
  │
  ├─ /v1/models GET ─── 模型列表代理
  │
  └─ 根路径/ → 返回服务状态 JSON
      其他路径 → 404
```

### 4. 认证

`src/auth.ts` — 纯函数，无外部依赖:

```text
请求头 → extractApiKey()
  ├─ X-Api-Key 头 (优先)
  ├─ Authorization: Bearer xxx (回退)
  └─ 无 key → 401

validateApiKey(key)
  ├─ key 为空 → 401
  ├─ key < 32 字符 → 401
  └─ 合法 → 放行
```

## 翻译层

### 请求翻译

将请求体格式在 Anthropic 和 OpenAI 之间互转:

| 文件 | 翻译内容 |
|------|---------|
| `anthropic-to-openai.ts` | Anthropic Messages → OpenAI Chat Completions (含 tool_use → function, thinking, images 转 URL/base64, cache_control 保留) |
| `openai-to-anthropic.ts` | OpenAI Chat Completions → Anthropic Messages (含 function → tool_use, tool 消息合并, system 分离) |

**关键处理:**
- **图片:** Anthropic `image` block → OpenAI `image_url`; OpenAI `image_url` → Anthropic `image` (base64/URL 双支持)
- **工具调用:** `tool_use` ↔ `function` 双向映射
- **思考块:** `thinking` block 保留为 `reasoning_content`
- **系统提示:** Anthropic array-of-blocks ↔ OpenAI singular string 互转

### 响应翻译

将上游响应体从上游格式转为客户端格式:

| 文件 | 翻译内容 |
|------|---------|
| `anthropic-to-openai.ts` | Anthropic Message → OpenAI Chat Completion (含 token 用量映射) |
| `openai-to-anthropic.ts` | OpenAI Chat Completion → Anthropic Message (含缓存 token 分离) |

**关键处理:**
- **finish_reason:** `tool_use` ↔ `tool_calls`, `max_tokens` ↔ `length`, `end_turn` ↔ `stop`
- **usage:** 缓存 token (`cache_read_input_tokens`) 从常规 input_tokens 中分离
- **thinking:** `reasoning_content` → `thinking` block

### 流式翻译

将上游 SSE 流实时转换为客户端 SSE 流:

#### OpenAI SSE → Anthropic SSE (`src/translate/stream/openai-to-anthropic.ts`)

```
OpenAI SSE 事件                          Anthropic SSE 事件
─────────────────                       ─────────────────
{choices[0].delta}  → 逐个块解码
  delta.content          → content_block_start (text)
                          → content_block_delta (text_delta)
  delta.reasoning_content → content_block_start (thinking)
                          → content_block_delta (thinking_delta)
  delta.tool_calls       → content_block_start (tool_use)
                          → content_block_delta (input_json_delta)
  [DONE]                 → content_block_stop
                           message_delta (stop_reason)
                           message_stop
```

- 自动插入 `message_start` (首次 content block 开始前)
- 管理 content block 生命周期 (start/delta/stop)
- 从尾部 `usage` 块提取输入/输出/cache token 数

#### Anthropic SSE → OpenAI SSE (`src/translate/stream/anthropic-to-openai.ts`)

```
Anthropic SSE 事件                        OpenAI SSE 事件
─────────────────                        ────────────────
message_start           → (跳过，无对应)
content_block_start
  type=text             → 首次 delta: {content: ""}
  type=tool_use         → {tool_calls: [{id, name, arguments:""}]}
content_block_delta
  text_delta            → {delta: {content: "..."}}
  thinking_delta        → {delta: {reasoning_content: "..."}}
  input_json_delta      → {tool_calls: [{function: {arguments: "..."}}]}
content_block_stop      → (跳过)
message_delta
  stop_reason           → {delta: {}}, finish_reason
message_stop            → [DONE]
```

## 缓存架构 (`src/cache.ts`)

缓存系统解决的是 **Anthropic 显式缓存标记**与 **OpenAI 自动前缀缓存**之间的桥梁问题:

| 函数 | 作用 |
|------|------|
| `hashSystemPrompt()` | djb2 哈希系统提示文本 → `prompt_cache_key` (OpenAI 节点亲和性) |
| `hasCacheControl()` | 检测 Anthropic `cache_control` 标记 |
| `extractCachedTokens()` | 从多种 usage 格式提取缓存 token 数 |
| `extractUncachedInputTokens()` | 从输入 token 中减去缓存 token (避免重复计数) |
| `extractInputTokens()` / `extractOutputTokens()` | 兼容多种格式的 token 数提取 |

## 数据流示例

### 场景: Claude Desktop → OpenAI 上游 (带流式)

```
Claude Desktop           opencode-proxy               OpenAI 上游
     │                        │                           │
     │ POST /v1/messages      │                           │
     │ (Anthropic 格式)        │                           │
     │───────────────────────▶│                           │
     │                        │ 提取 model, 图片检测       │
     │                        │ 格式化请求 → OpenAI        │
     │                        │ POST /chat/completions     │
     │                        │ (stream: true)             │
     │                        │──────────────────────────▶│
     │                        │                           │
     │                        │    SSE 流 (OpenAI 格式)     │
     │                        │◀──────────────────────────│
     │                        │                           │
     │                        │ 逐个块: delta → SSE 事件    │
     │                        │ message_start              │
     │                        │ content_block_start(text)  │
     │  SSE (Anthropic 格式)   │ content_block_delta(text) │
     │◀───────────────────────│ content_block_stop         │
     │                        │ message_delta              │
     │                        │ message_stop               │
```

## 部署拓扑

### Docker (推荐生产)

```text
Dockerfile: 单阶段 oven/bun
  bun install → bun run src/index.ts (直接运行 TS，无构建步骤)
```

### Vercel

```text
vercel.json: { "installCommand": "npm ci" }
→ Vercel 零配置自动检测 Hono，直接运行 src/index.ts 作为 serverless function
```
