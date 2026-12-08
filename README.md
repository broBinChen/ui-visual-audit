# ui-visual-audit

English | [简体中文](README.zh-CN.md)

An automated frontend UI visual audit tool powered by `gemini-decision-1` (Gemini Decisions API) and Playwright. It evaluates multiple visual quality rules in a single forward pass (broken images, text overlap, horizontal overflow, low contrast, modal clipping, and layout alignment scoring), returning calibrated probabilities and DOM diagnostics with zero output tokens and low latency.

## Quick Start

### 1. Install Dependencies and Build

```bash
pnpm install
pnpm run build
```

### 2. Browser Setup (Choose One)

- **Reuse local Google Chrome (recommended for local development, zero extra download)**: If Google Chrome is already installed on your machine, `ui-audit` automatically falls back to `channel: 'chrome'` when Playwright Chromium is not installed. You can also pass `--browser-channel chrome` explicitly.
- **Install Playwright Chromium Headless Shell (recommended for CI)**:

```bash
pnpm exec playwright install chromium --only-shell
```

### 3. Configure API Key

Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (the CLI automatically loads `.env` from the current working directory):

```bash
cp .env.example .env
```

## CLI Usage

```bash
# Basic single-viewport audit
node dist/cli/index.js --url http://localhost:3000 --viewport desktop --json

# Multi-viewport in a single browser + Git diff filter + custom positive assertion
node dist/cli/index.js \
  --url http://localhost:3000/dashboard \
  --selector "#pricing-card" \
  --viewport desktop,mobile \
  --check-diff \
  --custom-check "Is the pricing number clearly highlighted?" \
  --threshold 0.8 \
  --json

# Multi-theme (light/dark) and multi-locale (i18n) audit
node dist/cli/index.js \
  --url http://localhost:3000 \
  --viewport desktop \
  --color-scheme light,dark \
  --locale en-US,de-DE \
  --local-storage theme=dark \
  --query lang=de \
  --json

# Long landing page scroll-slice audit (default 100px overlap, max 8 slices)
node dist/cli/index.js \
  --url http://localhost:3000 \
  --viewport desktop \
  --scroll-slices \
  --slice-overlap 100 \
  --max-slices 8 \
  --json

# Side-by-side design mockup comparison (Design vs Actual)
node dist/cli/index.js compare \
  --design ./mockups/pricing-desktop.png \
  --url http://localhost:3000/pricing \
  --viewport desktop \
  --json
```

To expose `ui-audit` globally on your machine, run the following command in the repository root:

```bash
pnpm link --global
```

### Exit Codes

- `0`: Audit passed, or skipped by `--check-diff` because no UI-related files changed
- `1`: Audit failed (one or more `blocker` rules triggered)
- `2`: Runtime or configuration error (invalid flags, unreachable URL, missing `GEMINI_API_KEY`, selector not found, etc.)

## Coding Agent Skill Integration

Copy or symlink [SKILL.md](SKILL.md) into your Coding Agent's skills directory (for example `.agents/skills/ui-visual-audit/SKILL.md` at project level or `~/.agents/skills/ui-visual-audit/SKILL.md` globally). The agent will load the skill on demand before delivering frontend UI changes and follow the two-step visual debugging SOP.

## GitHub Actions CI Example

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
