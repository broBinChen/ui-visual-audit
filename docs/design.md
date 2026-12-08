# UI Visual Audit (`ui-visual-audit`) 技术设计方案（修订版）

## 1. 项目概述

本项目是一个基于 `gemini-decision-1`（Gemini Decisions API）和 Playwright 的前端视觉自动验收工具。
核心目标是填补传统 DOM 断言（难以发现纯视觉错乱）与像素比对（过于脆弱、易受动态内容干扰）之间的空白，利用 `gemini-decision-1` 原生多模态、单次请求并发评估多条结构化规则、零输出 token 低延迟、返回校准概率与置信度的特性，实现高速前端视觉质检。

### 架构原则：CLI 驱动 + Skill 封装

* **Core Engine**：封装 Playwright 截图与 DOM 诊断采集、Git Diff 路径过滤、`gemini-decision-1` 并发请求与阈值判定逻辑。
* **CLI 入口 (`ui-audit`)**：统一的命令行执行入口，供本地 Coding Agent（通过终端）以及 CI/PR 流水线直接调用，输出标准 JSON 与退出码（`0` 通过 / `1` 失败 / `2` 运行期错误）。
* **Agent Skill (`SKILL.md`)**：采用渐进式加载的 Skill 规范，将 CLI 用法、触发时机、两段式排错 SOP 打包在一起。平时写非 UI 代码时不占上下文，仅在涉及前端视觉改动或用户主动巡检时按需激活。

## 2. 技术栈选型与官方 SDK 规格

* **语言与运行时**：TypeScript / Node.js (>= 20)
* **浏览器自动化**：`playwright`（仅需 Chromium）
* **AI 模型接入**：`@google/genai`（要求 `>= 3.2.0`），使用 `new GoogleGenAI({ apiVersion: 'v1beta' })` 调用 `ai.decisions.create`（底层对应 `POST /v1beta/decisions`），模型固定为 `gemini-decision-1`。
* **CLI 解析**：`commander`

### `gemini-decision-1` 关键接口规格（已核对 `@google/genai@3.8.0` 类型定义）

* **上下文与并发**：支持最高 262,144 tokens 的多模态共享上下文，单次请求可并发评估最多 1,000 条独立规则，输出 token 恒为 0（仅按输入 token 计费）。
* **多模态输入**：`input` 支持内容块数组，截图通过 `ImageContent` 平铺字段传入（`{ type: "image", data: "<base64>", mime_type: "image/png", resolution: "high" }`，单次内联上限 100 MB），并可附加 `TextContent`（`{ type: "text", text: "..." }`）传入 DOM 诊断上下文。
* **支持题型**：
  * `noul`（二元是非）：接受 `instructions` 与可选 `criteria`（`true_description` / `false_description`），返回校准概率 `noul`（`0.01` ~ `0.99`）与 `confidence`（等于 `max(noul, 1 - noul)`）。
  * `score`（有序量表）：接受 `instructions` 与有序分档字符串数组 `criteria: string[]`（0-based 索引 `i` 对应数值分值 `i`），返回概率加权连续期望分 `score`、各档概率 `probabilities`、`legend` 与 `confidence`。
  * `choice`（互斥单选）：支持 2 ~ 255 个选项，可用于后续扩展多分类检查。

## 3. 目录结构

```text
ui-visual-audit/
├── package.json
├── tsconfig.json
├── .gitignore
├── .env.example              # GEMINI_API_KEY 等环境变量模板
├── SKILL.md                  # Agent Skill 定义文件（Phase 3）
├── docs/
│   └── design.md             # 本文档
└── src/
    ├── core/
    │   ├── capture.ts        # Playwright 视口/组件截图 + 轻量 DOM 诊断采集
    │   ├── diff-filter.ts    # Git diff + untracked 文件路径过滤（Phase 2）
    │   ├── decision.ts       # @google/genai gemini-decision-1 调用与结果解析
    │   ├── rules.ts          # 内置默认规则集（含 criteria）与自定义规则合并
    │   └── auditor.ts        # 核心编排入口（串联截图 -> 判定 -> 汇总）
    ├── cli/
    │   └── index.ts          # CLI 入口，处理参数、JSON 输出与退出码（Phase 2）
    └── types.ts              # 统一类型定义
```

## 4. 核心流程与关键设计

### 4.1 频率控制：Skill 按需激活 + Git Diff 路径过滤

通过双层机制避免非 UI 改动频繁触发浏览器截图：

1. **Skill 声明层**：在 `SKILL.md` 中区分两种场景：开发交付前自动验收（携带 `--check-diff`）与用户主动发起的视觉巡检（不携带 `--check-diff`）。
2. **CLI 硬过滤层**：支持 `--check-diff` 与可选 `--base-ref <ref>` 参数：
   * 本地工作区模式：同时采集 `git diff --name-only HEAD`、未暂存变更以及 `git ls-files --others --exclude-standard`（覆盖新建但尚未 `git add` 的文件），并兼容尚未产生任何 commit（无 `HEAD`）的新仓库场景。
   * CI / PR 模式：传入 `--base-ref origin/main` 时对比 `git diff --name-only <base-ref>...HEAD`，避免干净工作区误跳过。
   * 仅当变更文件命中 UI 相关后缀/路径（默认：`*.css`, `*.scss`, `*.less`, `*.tsx`, `*.jsx`, `*.vue`, `*.html`, `src/components/**`, `src/pages/**`）时执行检测；否则返回 `status: "skipped"` 且退出码为 `0`。

### 4.2 截图策略与轻量 DOM 诊断

* **禁止默认 `fullPage: true`**：长图压缩会导致小字号重叠、边框错位等细节模糊，降低模型判定准确率。
* **标准视口预设与多视口复用**：
  * `desktop`: `1440x900`
  * `mobile`: `390x844`
  * 支持单次命令传入多个视口（如 `--viewport desktop,mobile`），复用同一个 Chromium 实例连续截图，降低浏览器冷启动开销。
* **区域聚焦**：支持传入 CSS `selector`，截图前自动调用 `scrollIntoViewIfNeeded()`，仅截取目标组件。
* **稳健等待与动画冻结**：
  * 不将 `networkidle` 作为硬性阻塞条件（避免 HMR WebSocket、轮询或埋点长连接导致超时）。
  * 默认等待 `load`、`document.fonts.ready` 以及图片解码完成，再叠加可配置的短暂稳定等待（`--wait-ms`，默认 `300ms`）；可选带短超时兜底的 `networkidle`。
  * 截图调用开启 `animations: 'disabled'`，避免截取到淡入淡出中间帧引发误报。
* **轻量 DOM 诊断 (`domHints`)**：
  * 截图同时通过 `page.evaluate` 采集确定性事实：裂图列表（`img.complete && img.naturalWidth === 0`）、横向溢出像素（`documentElement.scrollWidth - window.innerWidth`）、页面 console error 与 pageerror 摘要。
  * 该诊断信息既作为辅助文本块传入 `gemini-decision-1` 提升判定准确度，也输出到最终 JSON 报告的 `domHints` 字段中，弥补模型不返回坐标框的短板。
* **临时截图清理策略**：
  * `.audit-tmp/` 默认加入 `.gitignore`。
  * 验收通过时自动删除本次临时截图；验收失败时保留截图并返回绝对路径供 Coding Agent 排查；支持 `--keep-screenshot` 和 `--output-dir` 覆盖默认行为。

### 4.3 规则分层、极性控制与判定逻辑

单次请求将截图（及可选 DOM 诊断文本）作为共享上下文，并发发送所有规则。规则数据结构包含 `failWhen` 极性字段以消除正向/反向提问歧义：

1. **硬性否决项 (`blocker`，`noul` 模式)**：
   * 判定依据为校准概率 `answer.noul`（而非仅看 `answer.confidence`），同时在报告中完整输出 `probability` 和 `confidence`。
   * 缺陷检测类内置规则的 `failWhen` 为 `"true"`：当 `probability >= threshold`（默认 `0.8`）时判定失败。
   * 正向验收类自定义规则（如 `--custom-check "价格数字是否清晰突出显示？"`）默认 `failWhen` 为 `"false"`：当 `probability < threshold` 时判定失败（可显式指定 `failWhen: "true"` 改为缺陷检测）。
2. **参考评分项 (`warning`，`score` 模式)**：
   * 为每个分档提供清晰的 `criteria` 评分标准。
   * 读取连续期望分 `answer.score`：当 `score <= warningScoreThreshold`（默认 `2.0`）时记入 `warnings`，不阻断流程。

#### 内置默认规则集 (`src/core/rules.ts`)

| 规则 ID | 类型 | 级别 | `failWhen` | 核心检测目标（完整规则含 `criteria` 边界定义） | 异常触发条件 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `broken_image` | `noul` | `blocker` | `true` | 页面中是否存在加载失败的图片、裂图图标或异常空白图片占位符（排除正常骨架屏与设计装饰色块） | `probability >= 0.8` |
| `text_overlap` | `noul` | `blocker` | `true` | 页面中是否存在文字相互重叠、文字溢出容器边界或非预期的硬裁切（排除正常的单行省略号 `...`） | `probability >= 0.8` |
| `horizontal_overflow` | `noul` | `blocker` | `true` | 页面主布局是否出现内容超出右侧视口或意外横向截断（排除有意设计的横向滚动轮播/标签栏） | `probability >= 0.8` |
| `low_contrast` | `noul` | `blocker` | `true` | 是否存在正文或关键交互文字颜色与背景过于接近导致难以辨认（排除刻意弱化的禁用态/水印） | `probability >= 0.8` |
| `modal_clipping` | `noul` | `blocker` | `true` | 若页面存在弹窗、下拉菜单或悬浮层，是否被父容器错误裁切或遮挡 | `probability >= 0.8` |
| `layout_alignment` | `score` | `warning` | - | 依据 1-5 分量表评估页面元素对齐工整度、间距一致性与视觉层级清晰度 | `score <= 2.0` |

### 4.4 两段式定位（弥补无坐标短板）

当 `passed: false` 时，CLI 必须返回：

* 触发失败的规则 ID、`probability`、`confidence` 与 `question`
* 截图保存的本地绝对路径（如 `/abs/path/to/.audit-tmp/audit-desktop-1700000000.png`）
* `domHints`（裂图 URL、横向溢出像素、控制台报错摘要）

Coding Agent 按 `SKILL.md` 中的 SOP 读取失败截图、结合失败规则 ID 与 `domHints` 快速定位并修复组件代码。

## 5. 接口与输出规范

### 5.1 CLI 接口（Phase 2 实现）

```bash
# 基础用法
ui-audit --url http://localhost:3000 --viewport desktop --json

# 多视口 + 指定组件 + 正向自定义规则 + diff 过滤
ui-audit \
  --url http://localhost:3000/dashboard \
  --selector "#pricing-card" \
  --viewport desktop,mobile \
  --check-diff \
  --custom-check "价格数字是否清晰突出显示？" \
  --threshold 0.8 \
  --json
```

**退出码规范**：

* `0`：验收通过（或被 diff 过滤跳过）
* `1`：验收不通过（存在 blocker 级别失败项）
* `2`：运行期错误（URL 无法访问、API Key 缺失、Playwright 启动失败、选择器未找到等）

### 5.2 标准 JSON 输出结构

```json
{
  "status": "failed",
  "passed": false,
  "url": "http://localhost:3000/dashboard",
  "viewport": "mobile",
  "screenshotPath": "/abs/path/to/.audit-tmp/audit-mobile-1733620000.png",
  "domHints": {
    "brokenImages": [],
    "horizontalOverflowPx": 0,
    "consoleErrors": []
  },
  "summary": {
    "totalChecks": 6,
    "blockersFailed": 1,
    "warnings": 0
  },
  "failures": [
    {
      "id": "text_overlap",
      "level": "blocker",
      "type": "noul",
      "question": "页面中是否存在文字相互重叠、文字溢出容器边界或被异常截断的情况？",
      "failWhen": "true",
      "probability": 0.94,
      "confidence": 0.92
    }
  ],
  "warnings": [],
  "usage": {
    "totalInputTokens": 1280
  },
  "latencyMs": 1420
}
```

## 6. 开发里程碑

1. **Phase 1 — 跑通核心链路**：初始化 TypeScript 项目，安装并核对 `@google/genai`（`>= 3.2.0`）与 `playwright`，完成 `types.ts`、`rules.ts`、`capture.ts`、`decision.ts` 与 `auditor.ts`，验证编译与截图、决策调用链路。
2. **Phase 2 — 封装 CLI 与 Diff 过滤**：完成 `cli/index.ts` 与 `diff-filter.ts`，完善退出码、多视口汇总、JSON 输出与截图清理机制。
3. **Phase 3 — 封装与调试 Skill**：编写并微调 `SKILL.md`，在本地 Antigravity 环境中实测端到端闭环。
