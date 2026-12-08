#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { runMultiViewportAudit, runVisualAudit } from '../core/auditor.js';
import { runDesignCompare } from '../core/compare.js';
import type {
  AuditResult,
  BrowserChannel,
  ColorScheme,
  CookieInput,
  CustomCheckInput,
  DesignCompareResult,
  ImageResolution,
  MultiViewportAuditResult,
  RuleEvaluation,
  ViewportPreset,
} from '../types.js';

loadLocalEnvFile();

interface CommonFlags {
  url: string;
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
  localStorage: string[];
  cookie: string[];
  query: string[];
  json: boolean;
}

interface AuditFlags extends CommonFlags {
  viewport: string;
  colorScheme?: string;
  locale?: string;
  scrollSlices: boolean;
  sliceOverlap: string;
  maxSlices: string;
  concurrency: string;
}

interface CompareFlags extends CommonFlags {
  design: string;
  viewport: string;
  colorScheme?: string;
  locale?: string;
}

const program = new Command();

program
  .name('ui-audit')
  .description('Automated frontend UI visual audit tool powered by gemini-decision-1 and Playwright')
  .version('0.2.0');

const auditCommand = program
  .command('audit', { isDefault: true })
  .description('Run visual quality audit against a URL (default command)');

applyCommonOptions(auditCommand)
  .option('--viewport <presets>', 'Viewport preset(s): desktop, mobile, or desktop,mobile', 'desktop')
  .option('--color-scheme <schemes>', 'Color scheme(s): light, dark, or light,dark')
  .option('--locale <locales>', 'Browser locale(s), comma-separated (e.g. en-US,de-DE,ar-SA)')
  .option('--scroll-slices', 'Capture long pages by scrolling viewport slices', false)
  .option('--slice-overlap <px>', 'Overlap pixels between consecutive scroll slices', '100')
  .option('--max-slices <n>', 'Maximum number of scroll slices for long pages', '8')
  .option('--concurrency <n>', 'Max concurrent Gemini decision requests', '4')
  .action(async (flags: AuditFlags) => {
    const viewports = parseViewports(flags.viewport);
    const colorSchemes = parseColorSchemes(flags.colorScheme);
    const locales = parseCsvList(flags.locale);
    const threshold = parseFloatInRange(flags.threshold, 'threshold', 0, 1);
    const waitMs = parseNonNegativeInt(flags.waitMs, 'wait-ms');
    const sliceOverlapPx = parseNonNegativeInt(flags.sliceOverlap, 'slice-overlap');
    const maxSlices = parsePositiveInt(flags.maxSlices, 'max-slices');
    const concurrency = parsePositiveInt(flags.concurrency, 'concurrency');
    const resolution = parseResolution(flags.resolution);
    const browserChannel = parseBrowserChannel(flags.browserChannel);
    const localStorage = parseKeyValueMap(flags.localStorage, 'local-storage');
    const cookies = parseCookieList(flags.cookie);
    const queryParams = parseKeyValueMap(flags.query, 'query');

    if (flags.scrollSlices && flags.selector) {
      throw new Error('--scroll-slices cannot be combined with --selector.');
    }

    const customChecks = buildCustomChecks(flags.customCheck, flags.customDefect);

    const baseOptions = {
      url: flags.url,
      colorSchemes,
      locales,
      localStorage,
      cookies,
      queryParams,
      selector: flags.selector,
      scrollSlices: flags.scrollSlices,
      sliceOverlapPx,
      maxSlices,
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
      concurrency,
    };

    const isSingleDimension =
      viewports.length === 1 &&
      (!colorSchemes || colorSchemes.length <= 1) &&
      (!locales || locales.length <= 1) &&
      !flags.scrollSlices;

    if (isSingleDimension) {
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
  });

const compareCommand = program
  .command('compare')
  .description('Compare a live rendered page side-by-side against a design mockup image');

applyCommonOptions(compareCommand)
  .requiredOption('--design <path>', 'Path to reference design image (PNG/JPEG/WebP)')
  .option('--viewport <preset>', 'Viewport preset: desktop or mobile', 'desktop')
  .option('--color-scheme <scheme>', 'Color scheme: light or dark')
  .option('--locale <locale>', 'Browser locale (e.g. en-US, zh-CN)')
  .action(async (flags: CompareFlags) => {
    const viewports = parseViewports(flags.viewport);
    if (viewports.length !== 1) {
      throw new Error('compare supports a single --viewport preset (desktop or mobile).');
    }
    const colorSchemes = parseColorSchemes(flags.colorScheme);
    if (colorSchemes && colorSchemes.length > 1) {
      throw new Error('compare supports a single --color-scheme value (light or dark).');
    }
    const threshold = parseFloatInRange(flags.threshold, 'threshold', 0, 1);
    const waitMs = parseNonNegativeInt(flags.waitMs, 'wait-ms');
    const resolution = parseResolution(flags.resolution);
    const browserChannel = parseBrowserChannel(flags.browserChannel);
    const localStorage = parseKeyValueMap(flags.localStorage, 'local-storage');
    const cookies = parseCookieList(flags.cookie);
    const queryParams = parseKeyValueMap(flags.query, 'query');
    const customChecks = buildCustomChecks(flags.customCheck, flags.customDefect);

    const result = await runDesignCompare({
      designPath: flags.design,
      url: flags.url,
      viewport: viewports[0],
      colorScheme: colorSchemes?.[0],
      locale: flags.locale?.trim() || undefined,
      localStorage,
      cookies,
      queryParams,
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
    });

    outputCompareResult(result, flags.json);
    process.exitCode = result.passed ? 0 : 1;
  });

function applyCommonOptions(cmd: Command): Command {
  return cmd
    .requiredOption('--url <url>', 'Target page URL to audit')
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
    .option(
      '--local-storage <key=value>',
      'Inject localStorage item before page load; repeatable',
      collectRepeatable,
      [],
    )
    .option(
      '--cookie <name=value>',
      'Inject cookie for target URL origin before page load; repeatable',
      collectRepeatable,
      [],
    )
    .option(
      '--query <key=value>',
      'Append or override URL query parameter; repeatable',
      collectRepeatable,
      [],
    )
    .option('--json', 'Output machine-readable JSON', false);
}

function buildCustomChecks(positives: string[], defects: string[]): CustomCheckInput[] {
  return [
    ...positives.map((question, idx) => ({
      id: `custom_check_${idx + 1}`,
      question,
      failWhen: 'false' as const,
    })),
    ...defects.map((question, idx) => ({
      id: `custom_defect_${idx + 1}`,
      question,
      failWhen: 'true' as const,
    })),
  ];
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
  const tags = [
    result.viewport,
    result.colorScheme,
    result.locale,
    result.sliceIndex && result.totalSlices
      ? `slice ${result.sliceIndex}/${result.totalSlices}`
      : undefined,
  ].filter(Boolean);

  console.log(
    `${badge} ${result.url} (${tags.join(', ')}) - ${result.summary.blockersFailed} blocker(s), ${result.summary.warnings} warning(s), ${result.latencyMs}ms`,
  );

  printFindings(result.failures, result.warnings);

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
    `${badge} ${result.url} (${result.results.length} capture(s)) - ${result.summary.blockersFailed} blocker(s), ${result.summary.warnings} warning(s), ${result.latencyMs}ms`,
  );
  for (const item of result.results) {
    outputSingleResult(item, false);
  }
}

function outputCompareResult(result: DesignCompareResult, asJson: boolean): void {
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
    `${badge} compare ${result.url} vs ${result.designPath} (${result.viewport}) - ${result.summary.blockersFailed} blocker(s), ${result.summary.warnings} warning(s), ${result.latencyMs}ms`,
  );

  printFindings(result.failures, result.warnings);

  if (result.comparisonImagePath) {
    console.log(`  Comparison image: ${result.comparisonImagePath}`);
  }
}

function printFindings(failures: RuleEvaluation[], warnings: RuleEvaluation[]): void {
  for (const failure of failures) {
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

  for (const warning of warnings) {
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
}

function collectRepeatable(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parseCsvList(raw?: string): string[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return parts.length > 0 ? Array.from(new Set(parts)) : undefined;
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

function parseColorSchemes(raw?: string): ColorScheme[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return undefined;

  const valid: ColorScheme[] = ['light', 'dark', 'no-preference'];
  const unique: ColorScheme[] = [];
  for (const part of parts) {
    if (!valid.includes(part as ColorScheme)) {
      throw new Error(`Invalid --color-scheme "${part}". Supported values: ${valid.join(', ')}.`);
    }
    if (!unique.includes(part as ColorScheme)) {
      unique.push(part as ColorScheme);
    }
  }
  return unique;
}

function parseKeyValueMap(
  pairs: string[],
  flagName: string,
): Record<string, string> | undefined {
  if (!pairs || pairs.length === 0) return undefined;
  const result: Record<string, string> = {};
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      throw new Error(`Invalid --${flagName} "${pair}". Expected format: key=value.`);
    }
    const key = pair.slice(0, eqIndex).trim();
    const value = pair.slice(eqIndex + 1);
    if (!key) {
      throw new Error(`Invalid --${flagName} "${pair}". Key cannot be empty.`);
    }
    result[key] = value;
  }
  return result;
}

function parseCookieList(pairs: string[]): CookieInput[] | undefined {
  const map = parseKeyValueMap(pairs, 'cookie');
  if (!map) return undefined;
  return Object.entries(map).map(([name, value]) => ({ name, value }));
}

function parseFloatInRange(raw: string, name: string, min: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= min || parsed >= max) {
    throw new Error(
      `Invalid --${name} "${raw}". Expected a number strictly between ${min} and ${max}.`,
    );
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

function parsePositiveInt(raw: string, name: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid --${name} "${raw}". Expected a positive integer.`);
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

program.parseAsync(process.argv).catch((error: unknown) => {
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
