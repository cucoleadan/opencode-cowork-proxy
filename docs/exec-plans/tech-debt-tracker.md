# Tech Debt Tracker

> 从 `QUALITY_SCORE.md` 的「待改善」清单派生的可追踪技术债务项。每项包含状态、优先级和验收标准。

| 项 | 优先级 | 状态 | 创建日期 | 完成日期 | 相关文件 | 备注 |
|----|--------|------|----------|----------|----------|------|
| 确认测试文件适配 Bun/Vitest | 高 | 🟢 已完成 | 2026-07-03 | 2026-07-06 | `test/*.test.ts` | 94 测试全部通过，0 失败，192 expect |
| `cache.ts` 职责拆分 | 中 | 🟢 已完成 | 2026-07-03 | 2026-07-06 | `src/cache.ts` → `src/utils/tokens.ts` | token 数提取移至 `src/utils/tokens.ts`，新建 `test/tokens.test.ts` |
| 清理冗余 lock 文件 | 低 | 🟢 已完成 | 2026-07-03 | 2026-07-06 | `bun.lock` / `package-lock.json` | `package-lock.json` 已删除并加入 `.gitignore`，Netlify 改用 `bun install`，仅保留 `bun.lock` |
| 运行覆盖率报告 | 中 | 🟢 已完成 | 2026-07-03 | 2026-07-06 | `test/` | 90.86% 行覆盖率 / 94.94% 函数覆盖率，已更新 QUALITY_SCORE |

---

## 操作说明

- **🔵 待处理**: 已确认需要做但尚未开始
- **⚪ 待评估**: 需要进一步调研再决定是否执行
- **🟢 已完成**: 已解决
- **🔴 已放弃**: 经评估决定不做

## 新增技术债务

发现新的技术债务时，在此追加一行并更新 QUALITY_SCORE.md 对应项。
