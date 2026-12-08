#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { runMultiViewportAudit, runVisualAudit } from '../core/auditor.js';
import type {
  AuditResult,
  BrowserChannel,
  CustomCheckInput,
  ImageResolution,
  MultiViewportAuditResult,
  ViewportPreset,
} from '../types.js';

loadLocalEnvFile();

const program = new Command();

program
  .name('ui-audit')
  .description('Automated frontend UI visual audit tool powered by gemini-decision-1 and Playwright')
  .version('0.1.0')
  .requiredOption('--url <url>', 'Target page URL to audit')
  .option('--viewport <presets>', 'Viewport preset(s): desktop, mobile, or desktop,mobile', 'desktop')
  .option('--selector <css>', 'CSS selector to capture and audit a specific component')
  .option('--check-diff', 'Skip audit if no UI-related files changed in git diff', false)
  .option('--base-ref <ref>', 'Git base ref for CI diff comparison (e.g. origin/main)')
  .option(
    '--custom-check <question>',
    'Positive custom check (passes when Yes >= threshold); repeatable',
    collectRepeatable,
    [],
  )
  .option(
    '--custom-defect <question>',
    'Defect custom check (fails when Yes >= threshold); repeatable',
    collectRepeatable,
    [],
  )
  .option('--no-default-rules', 'Disable built-in visual audit rules')
  .option('--threshold <number>', 'Probability threshold for noul rules (0 to 1)', '0.8')
  .option('--wait-ms <ms>', 'Extra wait time in milliseconds after page load', '300')
  .option('--output-dir <dir>', 'Directory for temporary screenshots', '.audit-tmp')
  .option('--keep-screenshot', 'Keep screenshot even when audit passes', false)
  .option('--browser-channel <channel>', 'Browser channel (chrome, msedge, chromium)')
  .option('--storage-state <path>', 'Playwright storage state JSON path for authenticated pages')
  .option('--resolution <level>', 'Image resolution (low, medium, high, ultra_high)', 'high')
  .option('--json', 'Output machine-readable JSON', false);

interface CliFlags {
  url: string;
  viewport: string;
  selector?: string;
  checkDiff: boolean;
  baseRef?: string;
  customCheck: string[];
  customDefect: string[];
  defaultRules: boolean;
  threshold: string;
  waitMs: string;
  outputDir: string;
  keepScreenshot: boolean;
  browserChannel?: string;
  storageState?: string;
  resolution: string;
  json: boolean;
}

async function main(): Promise<void> {
  program.parse(process.argv);
  const flags = program.opts<CliFlags>();

  const viewports = parseViewports(flags.viewport);
  const threshold = parseFloatInRange(flags.threshold, 'threshold', 0, 1);
  const waitMs = parseNonNegativeInt(flags.waitMs, 'wait-ms');
  const resolution = parseResolution(flags.resolution);
  const browserChannel = parseBrowserChannel(flags.browserChannel);

  const customChecks: CustomCheckInput[] = [
    ...flags.customCheck.map((question, idx) => ({
      id: `custom_check_${idx + 1}`,
      question,
      failWhen: 'false' as const,
    })),
    ...flags.customDefect.map((question, idx) => ({
      id: `custom_defect_${idx + 1}`,
      question,
      failWhen: 'true' as const,
    })),
  ];

  const baseOptions = {
    url: flags.url,
    selector: flags.selector,
    checkDiff: flags.checkDiff,
    baseRef: flags.baseRef,
    customChecks,
    includeDefaultRules: flags.defaultRules,
    threshold,
    waitMs,
    outputDir: flags.outputDir,
    keepScreenshot: flags.keepScreenshot,
    browserChannel,
    storageStatePath: flags.storageState,
    resolution,
  };

  if (viewports.length === 1) {
    const result = await runVisualAudit({
      ...baseOptions,
      viewport: viewports[0],
    });
    outputSingleResult(result, flags.json);
    process.exitCode = result.passed ? 0 : 1;
    return;
  }

  const multiResult = await runMultiViewportAudit({
    ...baseOptions,
    viewports,
  });
  outputMultiResult(multiResult, flags.json);
  process.exitCode = multiResult.passed ? 0 : 1;
}

function outputSingleResult(result: AuditResult, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (result.status === 'skipped') {
    console.log(`[SKIPPED] ${result.skipReason ?? 'No UI changes detected.'}`);
    return;
  }

  const badge = result.passed ? '[PASSED]' : '[FAILED]';
  console.log(
    `${badge} ${result.url} (${result.viewport}) - ${result.summary.blockersFailed} blocker(s), ${result.summary.warnings} warning(s), ${result.latencyMs}ms`,
  );

  for (const failure of result.failures) {
    if (failure.type === 'noul') {
      console.log(
        `  - BLOCKER ${failure.id}: probability=${failure.probability} confidence=${failure.confidence} (${failure.question})`,
      );
    } else {
      console.log(
        `  - BLOCKER ${failure.id}: score=${failure.score}/${failure.maxScore} (${failure.question})`,
      );
    }
  }

  for (const warning of result.warnings) {
    if (warning.type === 'score') {
      console.log(
        `  - WARNING ${warning.id}: score=${warning.score}/${warning.maxScore} confidence=${warning.confidence}`,
      );
    } else {
      console.log(
        `  - WARNING ${warning.id}: probability=${warning.probability} confidence=${warning.confidence}`,
      );
    }
  }

  if (result.screenshotPath) {
    console.log(`  Screenshot: ${result.screenshotPath}`);
  }
}

function outputMultiResult(result: MultiViewportAuditResult, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (result.status === 'skipped') {
    console.log(`[SKIPPED] ${result.skipReason ?? 'No UI changes detected.'}`);
    return;
  }

  const badge = result.passed ? '[PASSED]' : '[FAILED]';
  console.log(
    `${badge} ${result.url} (${result.viewports.join(', ')}) - ${result.summary.blockersFailed} blocker(s), ${result.summary.warnings} warning(s), ${result.latencyMs}ms`,
  );
  for (const item of result.results) {
    outputSingleResult(item, false);
  }
}

function collectRepeatable(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parseViewports(raw: string): ViewportPreset[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error('At least one viewport preset must be provided (desktop or mobile).');
  }

  const unique: ViewportPreset[] = [];
  for (const part of parts) {
    if (part !== 'desktop' && part !== 'mobile') {
      throw new Error(`Invalid viewport "${part}". Supported presets: desktop, mobile.`);
    }
    if (!unique.includes(part)) {
      unique.push(part);
    }
  }
  return unique;
}

function parseFloatInRange(raw: string, name: string, min: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= min || parsed >= max) {
    throw new Error(`Invalid --${name} "${raw}". Expected a number strictly between ${min} and ${max}.`);
  }
  return parsed;
}

function parseNonNegativeInt(raw: string, name: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid --${name} "${raw}". Expected a non-negative integer.`);
  }
  return parsed;
}

function parseResolution(raw: string): ImageResolution {
  const valid: ImageResolution[] = ['low', 'medium', 'high', 'ultra_high'];
  if (!valid.includes(raw as ImageResolution)) {
    throw new Error(`Invalid --resolution "${raw}". Supported values: ${valid.join(', ')}.`);
  }
  return raw as ImageResolution;
}

function parseBrowserChannel(raw?: string): BrowserChannel | undefined {
  if (!raw) return undefined;
  const valid: BrowserChannel[] = ['chrome', 'chrome-beta', 'msedge', 'chromium'];
  if (!valid.includes(raw as BrowserChannel)) {
    throw new Error(`Invalid --browser-channel "${raw}". Supported values: ${valid.join(', ')}.`);
  }
  return raw as BrowserChannel;
}

function loadLocalEnvFile(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  if (typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore malformed .env file; missing key will be reported clearly downstream.
    }
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const asJson = process.argv.includes('--json');
  if (asJson) {
    console.error(
      JSON.stringify(
        {
          status: 'error',
          error: message,
        },
        null,
        2,
      ),
    );
  } else {
    console.error(`[ERROR] ${message}`);
  }
  process.exitCode = 2;
});
