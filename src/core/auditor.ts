import { captureScreenshots, removeScreenshot } from './capture.js';
import { evaluateVisualRules } from './decision.js';
import { buildRules } from './rules.js';
import type { AuditOptions, AuditResult } from '../types.js';

export async function runVisualAudit(options: AuditOptions): Promise<AuditResult> {
  const startedAt = Date.now();
  const viewport = options.viewport ?? 'desktop';
  const rules = buildRules({
    includeDefaultRules: options.includeDefaultRules,
    customChecks: options.customChecks,
  });

  const [artifact] = await captureScreenshots({
    url: options.url,
    viewports: [viewport],
    selector: options.selector,
    outputDir: options.outputDir,
    waitMs: options.waitMs,
    navigationTimeoutMs: options.navigationTimeoutMs,
    networkIdleTimeoutMs: options.networkIdleTimeoutMs,
    storageStatePath: options.storageStatePath,
    browserChannel: options.browserChannel,
    executablePath: options.executablePath,
  });

  const { evaluations, usage } = await evaluateVisualRules(artifact, rules, {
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
    url: options.url,
    viewport,
    selector: options.selector,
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
    latencyMs: Date.now() - startedAt,
  };
}
