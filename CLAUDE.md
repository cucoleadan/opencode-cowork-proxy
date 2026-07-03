# opencode-vercel-proxy — 地图

> **这是项目地图。** 从这里开始了解仓库的顶层结构。详细内容下沉到 `docs/` 目录——本文件只保留快速定位所需的最小信息量。

双向 AI API 协议翻译网关，将 Anthropic Messages API 与 OpenAI Chat Completions API 互转，支持流式和非流式。

**进一步了解:**
- [架构文档](docs/ARCHITECTURE.md) — 请求流转、路由、翻译层、缓存、数据流
- [参考文档](docs/references/) — 外部 API 规范、配置示例、设计决策记录
- [生成内容](docs/generated/) — 截图、图表等自动生成输出

## 技术栈

- **框架:** Hono (轻量 HTTP 框架)
- **运行时:** Bun (直接运行 TypeScript，内置 HTTP 服务器)
- **语言:** TypeScript (strict mode, NodeNext module)
- **测试:** Vitest
- **部署:** Docker (oven/bun) / Vercel (零配置，自动检测 Hono)

## 目录结构

```
.
├── src/
│   ├── index.ts                          # 主入口: Hono app + 路由分发 + Bun.serve 自启动
│   ├── auth.ts                           # API key 提取与验证 (纯函数)
│   ├── cache.ts                          # 缓存键生成 + token 数提取工具
│   └── translate/
│       ├── request/
│       │   ├── anthropic-to-openai.ts    # Anthropic 请求 → OpenAI 格式
│       │   └── openai-to-anthropic.ts    # OpenAI 请求 → Anthropic 格式
│       ├── response/
│       │   ├── anthropic-to-openai.ts    # Anthropic 响应 → OpenAI 格式
│       │   └── openai-to-anthropic.ts    # OpenAI 响应 → Anthropic 格式
│       └── stream/
│           ├── anthropic-to-openai.ts    # Anthropic SSE 流 → OpenAI SSE 流
│           └── openai-to-anthropic.ts    # OpenAI SSE 流 → Anthropic SSE 流
├── test/                                 # 测试目录 (bun test)
├── Dockerfile                            # 单阶段 oven/bun Docker 构建
├── vercel.json                           # Vercel 部署配置
└── tsconfig.json                         # TypeScript 配置 (NodeNext)
```

## 核心概念

### 路由

请求按路径前缀分发到两个上游 OpenCode 端点:

| 路径前缀 | 上游端点 | 说明 |
|-----------|----------|------|
| `/go` 或无前缀 | `https://opencode.ai/zen/go/v1` | 默认上游 (OpenAI 格式) |
| `/zen` | `https://opencode.ai/zen/v1` | Zen 上游 (Anthropic 格式) |

路径中可嵌入模型名: `/{model}/v1/...` (例如 `/qwen3.6-plus/v1/messages`)

### 协议转换

| 方向 | 触发条件 | 说明 |
|------|----------|------|
| Anthropic → OpenAI | 路径 `/v1/messages` + `X-Upstream-Format: openai` | Claude Desktop/Cowork 发 Anthropic 请求 → 转 OpenAI 调上游 |
| OpenAI → Anthropic | 路径 `/v1/chat/completions` + `X-Upstream-Format: anthropic` | OpenAI 客户端请求 → 转 Anthropic 调上游 |
| 透传 | 无转换头或格式匹配 | 直接转发请求到上游 |

### 流式处理

- 非流式: 完整响应体解析 → 格式转换 → 返回
- 流式: `ReadableStream` → SSE 事件流实时互转 (逐 token 转换)
- 流中支持: `text_delta`、`thinking_delta`、`input_json_delta` (tool calls)

### 缓存

- 系统 prompt 通过 djb2 哈希生成 `prompt_cache_key`，用于 OpenAI 节点亲和性缓存
- Anthropic `cache_control` 标记会被检测但不需要转换 (只在传到 Anthropic 上游时起作用)
- token 数提取兼容多种使用数据格式 (OpenAI、Anthropic、兼容格式)

## 常用命令

| 命令 | 说明 |
|------|------|
| `bun dev` | 开发模式 (bun --watch 热重载) |
| `bun start` | 生产模式运行 |
| `bun run build` | TypeScript 类型检查 (tsc) |
| `bun test` | 运行测试 (Bun 原生测试运行器) |

## 部署

- **Docker:** `docker build -t opencode-proxy . && docker run -p 3000:3000 opencode-proxy`
- **Railway:** 连接仓库，自动检测 Bun
- **Vercel:** 推送仓库 → 零配置自动部署 (Hono 自动检测)

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3000` | HTTP 服务器端口 |

## 设计原则

- 遵循 opencode.go 和 opencode.zen 的模型列表同步
- 图片请求自动路由到视觉模型 (`qwen3.6-plus`)
- API key 验证: 最小 32 字符，支持 `X-Api-Key` 和 `Authorization: Bearer` 两种方式
