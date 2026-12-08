---
name: ui-visual-audit
description: 前端 UI 视觉自动验收工具。在修改前端样式、布局、组件或页面渲染逻辑后准备交付前，或用户主动要求检查页面视觉问题时使用，用于检测裂图、文字重叠、对比度异常、横向溢出和悬浮层裁切等纯视觉缺陷。
---

# UI 视觉自动验收工作流

## 1. 触发时机与模式区分

- **开发交付前自动验收（携带 `--check-diff`）**：完成前端样式、布局、组件或页面渲染修改，且编译与类型检查通过后，在向用户汇报完成前执行一次验收。
- **用户主动发起视觉巡检（不携带 `--check-diff`）**：当用户明确要求检查某个现有页面或线上/本地 URL 的视觉表现（当前可能无 git 变更）时，去掉 `--check-diff` 直接执行。
- **禁止触发**：纯后端逻辑、API 接口、工具函数、测试脚本或文档改动，不要执行本 Skill。

## 2. 执行命令

确认目标页面（或本地 Dev Server）可访问且已配置 `GEMINI_API_KEY`（环境变量或项目根目录 `.env`）后，在终端运行：

```bash
# 开发交付前验收（自动按 git diff 跳过非 UI 改动）
ui-audit --url <目标页面URL> --viewport desktop --check-diff --json

# 同时验收桌面端与移动端视口（复用单个浏览器实例）
ui-audit --url <目标页面URL> --viewport desktop,mobile --check-diff --json

# 多主题（浅色/深色）与多语言巡检
ui-audit --url <目标页面URL> --viewport desktop --color-scheme light,dark --locale en-US,de-DE --json

# 长落地页智能分屏滚动验收（自动避开长图压缩失真）
ui-audit --url <目标页面URL> --viewport desktop --scroll-slices --slice-overlap 100 --json

# 设计稿还原度比对（自动生成 Design / Actual 左右拼接图）
ui-audit compare --design <设计稿本地路径> --url <目标页面URL> --viewport desktop --json

# 用户主动巡检或聚焦特定组件
ui-audit --url <目标页面URL> --selector "<CSS选择器>" --viewport desktop --json
```

常用扩展参数：

- `--custom-check "<问题>"`：正向验收规则（回答“是”且概率达到阈值则通过，可重复传入）。
- `--custom-defect "<问题>"`：自定义缺陷检测规则（回答“是”且概率达到阈值则阻断，可重复传入）。
- `--color-scheme <schemes>`：主题模式（`light`、`dark` 或 `light,dark`）。
- `--locale <locales>`：浏览器语言环境（如 `en-US,de-DE,ar-SA`）。
- `--local-storage <k=v>` / `--cookie <k=v>` / `--query <k=v>`：在页面加载前注入主题或语言状态（均可重复传入）。
- `--scroll-slices` / `--slice-overlap <px>` / `--max-slices <n>`：长页面分屏滚动截图（不可与 `--selector` 同用）。
- `--threshold <0~1>`：调整 `noul` 规则概率阈值（默认 `0.8`）。
- `--browser-channel chrome`：显式复用本机已安装的 Google Chrome（未指定时也会在缺少 Playwright Chromium 时自动回退复用）。
- `--base-ref <ref>`：CI 环境下对比基准分支（如 `origin/main`）。

如果当前仓库尚未全局 link `ui-audit`，可用 `node dist/cli/index.js` 或 `pnpm exec ui-audit` 替代。

## 3. 结果处理 SOP

严格根据 CLI 退出码和 JSON 输出处理结果：

- **退出码 `0`（`passed: true` 或 `status: "skipped"`）**：
  - 验收通过或未命中 UI 文件变更。如果 `warnings` 非空（如 `layout_alignment` 评分偏低），可在交付说明中附带提示，然后直接向用户汇报完成。
- **退出码 `1`（`passed: false`，存在 `blocker` 失败项）**：
  1. 解析 JSON 中的 `failures`（单视口在顶层，多视口在 `results[].failures`），确认失败规则 ID、`probability` 与 `confidence`。
  2. 结合 JSON 中的 `domHints`（失效图片 `brokenImages`、横向溢出像素 `horizontalOverflowPx`、控制台报错 `consoleErrors`）快速缩小范围。
  3. 读取 `screenshotPath`（或在 `compare` 模式下读取 `comparisonImagePath`）指向的本地失败截图，对照刚刚修改的前端样式或组件代码定位具体视觉问题。
  4. 修复对应样式或布局代码，重新运行相同命令**复测一次**。
  5. **防死循环限制**：最多自动修复并复测 2 轮；如果第 2 轮复测仍未通过，停止自动修复循环，将失败规则、概率、诊断提示和 `screenshotPath` 直接汇报给用户。
- **退出码 `2`（运行期错误）**：
  - 查看 stderr 中的 JSON 错误信息，排查目标 URL / Dev Server 是否启动、`GEMINI_API_KEY` 是否配置正确、CSS 选择器是否匹配可见元素或浏览器是否可用，不要将其误判为视觉缺陷。
