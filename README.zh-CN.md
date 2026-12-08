# ui-visual-audit

[English](README.md) | 简体中文

基于 `gemini-decision-1`（Gemini Decisions API）与 Playwright 的前端 UI 视觉自动验收工具。在单次请求中并发评估多项视觉规则（裂图、文字重叠、横向溢出、低对比度、悬浮层裁切与布局对齐评分），零输出 token 低延迟返回校准概率与诊断提示。

## 快速开始

### 1. 安装依赖与构建

```bash
pnpm install
pnpm run build
```

### 2. 浏览器准备（二选一）

- **复用本机 Google Chrome（推荐本地开发，零额外下载）**：如果本机已安装 Google Chrome，运行 `ui-audit` 时若未检测到 Playwright Chromium 会自动回退复用本机 Chrome，也可显式传入 `--browser-channel chrome`。
- **安装 Playwright Chromium Headless Shell（推荐 CI 环境）**：

```bash
pnpm exec playwright install chromium --only-shell
```

### 3. 配置 API Key

复制 `.env.example` 为 `.env` 并填入 `GEMINI_API_KEY`（CLI 会自动读取当前工作目录的 `.env`）：

```bash
cp .env.example .env
```

## CLI 用法

```bash
# 基础单视口验收
node dist/cli/index.js --url http://localhost:3000 --viewport desktop --json

# 多视口复用单浏览器 + Git diff 过滤 + 自定义正向验收规则
node dist/cli/index.js \
  --url http://localhost:3000/dashboard \
  --selector "#pricing-card" \
  --viewport desktop,mobile \
  --check-diff \
  --custom-check "价格数字是否清晰突出显示？" \
  --threshold 0.8 \
  --json

# 多主题（浅色/深色）与多语言（i18n）自动化巡检
node dist/cli/index.js \
  --url http://localhost:3000 \
  --viewport desktop \
  --color-scheme light,dark \
  --locale en-US,de-DE \
  --local-storage theme=dark \
  --query lang=de \
  --json

# 长页面智能分屏滚动验收（默认 100px 重叠区，上限 8 屏）
node dist/cli/index.js \
  --url http://localhost:3000 \
  --viewport desktop \
  --scroll-slices \
  --slice-overlap 100 \
  --max-slices 8 \
  --json

# 设计稿还原度比对（左右拼接 Design / Actual）
node dist/cli/index.js compare \
  --design ./mockups/pricing-desktop.png \
  --url http://localhost:3000/pricing \
  --viewport desktop \
  --json
```

如需全局直接使用 `ui-audit` 命令，可在项目根目录执行：

```bash
pnpm link --global
```

### 退出码规范

- `0`：验收通过，或命中 `--check-diff` 过滤跳过
- `1`：验收不通过（存在 `blocker` 级别失败项）
- `2`：运行期错误（参数非法、URL 不可达、缺少 `GEMINI_API_KEY`、选择器未找到等）

## 接入 Coding Agent Skill

将根目录的 [SKILL.md](SKILL.md) 复制或软链接到 Agent 的 Skills 目录（例如项目级 `.agents/skills/ui-visual-audit/SKILL.md` 或全局 `~/.agents/skills/ui-visual-audit/SKILL.md`），Agent 即可在前端样式与组件改动交付前按需加载并执行两段式定位修复 SOP。

## GitHub Actions CI 示例

```yaml
name: UI Visual Audit
on:
  pull_request:
    paths:
      - 'src/components/**'
      - 'src/pages/**'
      - '**.css'
      - '**.tsx'

jobs:
  visual-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec playwright install chromium --only-shell
      - name: Build preview & Run Visual Audit
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
        run: |
          pnpm run build
          pnpm run preview -- --port 3000 &
          SERVER_PID=$!
          trap "kill $SERVER_PID 2>/dev/null || true" EXIT
          npx wait-on http://localhost:3000
          npx ui-audit --url http://localhost:3000 --viewport desktop,mobile --check-diff --base-ref origin/${{ github.base_ref }} --json
```
