import { captureScreenshots, cleanupOldScreenshots, removeScreenshot } from './capture.js';
import { evaluateVisualRules } from './decision.js';
import { checkUiDiff } from './diff-filter.js';
import { buildRules } from './rules.js';
import type {
  AuditOptions,
  AuditResult,
  CaptureArtifact,
  DecisionUsage,
  MultiViewportAuditResult,
  ViewportPreset,
} from '../types.js';

export async function runVisualAudit(options: AuditOptions): Promise<AuditResult> {
  const startedAt = Date.now();
  const viewport = options.viewport ?? options.viewports?.[0] ?? 'desktop';

  if (options.checkDiff) {
    const diff = checkUiDiff({ cwd: options.cwd, baseRef: options.baseRef });
    if (!diff.hasUiChanges) {
      return {
        status: 'skipped',
        passed: true,
        url: options.url,
        viewport,
        selector: options.selector,
        summary: {
          totalChecks: 0,
          blockersFailed: 0,
          warnings: 0,
        },
        failures: [],
        warnings: [],
        checks: [],
        latencyMs: Date.now() - startedAt,
        skipReason:
          diff.changedFiles.length === 0
            ? `No changed files detected (${diff.mode}).`
            : `No UI-related files matched among ${diff.changedFiles.length} changed file(s).`,
        matchedUiFiles: [],
      };
    }
  }

  const multi = await runMultiViewportAudit({
    ...options,
    viewports: [viewport],
    checkDiff: false,
  });

  return multi.results[0];
}

export async function runMultiViewportAudit(
  options: AuditOptions,
): Promise<MultiViewportAuditResult> {
  const startedAt = Date.now();
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0
      ? options.viewports
      : [options.viewport ?? 'desktop'];

  let matchedUiFiles: string[] | undefined;

  if (options.checkDiff) {
    const diff = checkUiDiff({ cwd: options.cwd, baseRef: options.baseRef });
    matchedUiFiles = diff.matchedUiFiles;
    if (!diff.hasUiChanges) {
      return {
        status: 'skipped',
        passed: true,
        url: options.url,
        viewports,
        selector: options.selector,
        summary: {
          totalChecks: 0,
          blockersFailed: 0,
          warnings: 0,
        },
        results: [],
        latencyMs: Date.now() - startedAt,
        skipReason:
          diff.changedFiles.length === 0
            ? `No changed files detected (${diff.mode}).`
            : `No UI-related files matched among ${diff.changedFiles.length} changed file(s).`,
        matchedUiFiles: [],
      };
    }
  }

  await cleanupOldScreenshots(options.outputDir);

  const rules = buildRules({
    includeDefaultRules: options.includeDefaultRules,
    customChecks: options.customChecks,
  });

  const artifacts = await captureScreenshots({
    url: options.url,
    viewports,
    selector: options.selector,
    outputDir: options.outputDir,
    waitMs: options.waitMs,
    navigationTimeoutMs: options.navigationTimeoutMs,
    networkIdleTimeoutMs: options.networkIdleTimeoutMs,
    storageStatePath: options.storageStatePath,
    browserChannel: options.browserChannel,
    executablePath: options.executablePath,
  });

  const results = await Promise.all(
    artifacts.map((artifact) => evaluateArtifact(artifact, rules, options, matchedUiFiles)),
  );

  const totalChecks = results.reduce((sum, item) => sum + item.summary.totalChecks, 0);
  const blockersFailed = results.reduce((sum, item) => sum + item.summary.blockersFailed, 0);
  const warnings = results.reduce((sum, item) => sum + item.summary.warnings, 0);
  const passed = blockersFailed === 0;
  const usage = mergeUsage(results.map((item) => item.usage));

  return {
    status: passed ? 'passed' : 'failed',
    passed,
    url: options.url,
    viewports,
    selector: options.selector,
    summary: {
      totalChecks,
      blockersFailed,
      warnings,
    },
    results,
    usage,
    latencyMs: Date.now() - startedAt,
    matchedUiFiles,
  };
}

async function evaluateArtifact(
  artifact: CaptureArtifact,
  rules: ReturnType<typeof buildRules>,
  options: AuditOptions,
  matchedUiFiles?: string[],
): Promise<AuditResult> {
  const { evaluations, usage, decisionLatencyMs } = await evaluateVisualRules(artifact, rules, {
    apiKey: options.apiKey,
    model: options.model,
    resolution: options.resolution,
    includeDomHintsInPrompt: options.includeDomHintsInPrompt,
    threshold: options.threshold,
  });

  const failures = evaluations.filter((item) => item.level === 'blocker' && item.triggered);
  const warnings = evaluations.filter((item) => item.level === 'warning' && item.triggered);
  const passed = failures.length === 0;

  let screenshotPath: string | undefined = artifact.screenshotPath;
  if (passed && !options.keepScreenshot) {
    await removeScreenshot(artifact.screenshotPath);
    screenshotPath = undefined;
  }

  return {
    status: passed ? 'passed' : 'failed',
    passed,
    url: artifact.url,
    viewport: artifact.viewport,
    selector: artifact.selector,
    screenshotPath,
    domHints: artifact.domHints,
    summary: {
      totalChecks: evaluations.length,
      blockersFailed: failures.length,
      warnings: warnings.length,
    },
    failures,
    warnings,
    checks: evaluations,
    usage,
    latencyMs: artifact.captureLatencyMs + decisionLatencyMs,
    matchedUiFiles,
  };
}

function mergeUsage(usages: Array<DecisionUsage | undefined>): DecisionUsage | undefined {
  const valid = usages.filter((u): u is DecisionUsage => Boolean(u));
  if (valid.length === 0) return undefined;

  return {
    totalInputTokens: valid.reduce((sum, u) => sum + (u.totalInputTokens ?? 0), 0),
    initialInputTokens: valid.reduce((sum, u) => sum + (u.initialInputTokens ?? 0), 0),
    totalCachedTokens: valid.reduce((sum, u) => sum + (u.totalCachedTokens ?? 0), 0),
  };
}
