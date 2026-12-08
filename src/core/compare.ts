import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { captureScreenshots, cleanupOldScreenshots, removeScreenshot } from './capture.js';
import { evaluateVisualRules } from './decision.js';
import { checkUiDiff } from './diff-filter.js';
import { buildCompareRules } from './rules.js';
import type { CaptureArtifact, DesignCompareOptions, DesignCompareResult } from '../types.js';

const DEFAULT_OUTPUT_DIR = '.audit-tmp';
const HEADER_HEIGHT = 44;
const DIVIDER_WIDTH = 4;

export interface SideBySideResult {
  comparisonImagePath: string;
  comparisonBase64: string;
  width: number;
  height: number;
}

export async function composeSideBySideImage(
  designPath: string,
  actualPath: string,
  outputPath: string,
): Promise<SideBySideResult> {
  const resolvedDesign = path.resolve(designPath);
  const resolvedActual = path.resolve(actualPath);
  const resolvedOutput = path.resolve(outputPath);

  await mkdir(path.dirname(resolvedOutput), { recursive: true });

  const [designMeta, actualMeta] = await Promise.all([
    sharp(resolvedDesign).metadata(),
    sharp(resolvedActual).metadata(),
  ]);

  if (!designMeta.width || !designMeta.height) {
    throw new Error(`Unable to read dimensions from design image: ${resolvedDesign}`);
  }
  if (!actualMeta.width || !actualMeta.height) {
    throw new Error(`Unable to read dimensions from actual screenshot: ${resolvedActual}`);
  }

  // Normalize design image width to match actual screenshot width so 2x/3x Figma exports
  // align cleanly side-by-side without distorting aspect ratio.
  const panelWidth = actualMeta.width;
  const designScaledHeight = Math.max(
    1,
    Math.round((designMeta.height / designMeta.width) * panelWidth),
  );
  const actualHeight = actualMeta.height;
  const bodyHeight = Math.max(designScaledHeight, actualHeight);

  const totalWidth = panelWidth * 2 + DIVIDER_WIDTH;
  const totalHeight = HEADER_HEIGHT + bodyHeight;

  const [designBuffer, actualBuffer] = await Promise.all([
    sharp(resolvedDesign)
      .resize({ width: panelWidth, height: designScaledHeight, fit: 'fill' })
      .png()
      .toBuffer(),
    sharp(resolvedActual).png().toBuffer(),
  ]);

  const headerSvg = buildHeaderOverlaySvg(panelWidth, totalWidth, HEADER_HEIGHT, bodyHeight);

  await sharp({
    create: {
      width: totalWidth,
      height: totalHeight,
      channels: 4,
      background: { r: 226, g: 232, b: 240, alpha: 1 },
    },
  })
    .composite([
      { input: designBuffer, left: 0, top: HEADER_HEIGHT },
      { input: actualBuffer, left: panelWidth + DIVIDER_WIDTH, top: HEADER_HEIGHT },
      { input: Buffer.from(headerSvg), left: 0, top: 0 },
    ])
    .png()
    .toFile(resolvedOutput);

  const finalBuffer = await readFile(resolvedOutput);

  return {
    comparisonImagePath: resolvedOutput,
    comparisonBase64: finalBuffer.toString('base64'),
    width: totalWidth,
    height: totalHeight,
  };
}

function buildHeaderOverlaySvg(
  panelWidth: number,
  totalWidth: number,
  headerHeight: number,
  bodyHeight: number,
): string {
  const rightStart = panelWidth + DIVIDER_WIDTH;
  const totalHeight = headerHeight + bodyHeight;
  const leftLabelX = Math.round(panelWidth / 2);
  const rightLabelX = Math.round(rightStart + panelWidth / 2);
  const textY = Math.round(headerHeight * 0.66);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}">
  <rect x="0" y="0" width="${panelWidth}" height="${headerHeight}" fill="#1e3a8a" />
  <rect x="${rightStart}" y="0" width="${panelWidth}" height="${headerHeight}" fill="#0f766e" />
  <rect x="${panelWidth}" y="0" width="${DIVIDER_WIDTH}" height="${totalHeight}" fill="#475569" />
  <text x="${leftLabelX}" y="${textY}" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="#ffffff">DESIGN</text>
  <text x="${rightLabelX}" y="${textY}" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="#ffffff">ACTUAL</text>
</svg>`;
}

export async function runDesignCompare(options: DesignCompareOptions): Promise<DesignCompareResult> {
  const startedAt = Date.now();
  const viewport = options.viewport ?? 'desktop';
  const resolvedDesignPath = path.resolve(options.designPath);

  try {
    await access(resolvedDesignPath);
  } catch {
    throw new Error(`Design image file does not exist: ${resolvedDesignPath}`);
  }

  let matchedUiFiles: string[] | undefined;
  if (options.checkDiff) {
    const diff = checkUiDiff({ cwd: options.cwd, baseRef: options.baseRef });
    matchedUiFiles = diff.matchedUiFiles;
    if (!diff.hasUiChanges) {
      return {
        status: 'skipped',
        passed: true,
        designPath: resolvedDesignPath,
        url: options.url,
        viewport,
        colorScheme: options.colorScheme,
        locale: options.locale,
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

  const outputDir = path.resolve(options.outputDir ?? DEFAULT_OUTPUT_DIR);
  await cleanupOldScreenshots(outputDir);

  const [actualArtifact] = await captureScreenshots({
    url: options.url,
    viewports: [viewport],
    colorSchemes: options.colorScheme ? [options.colorScheme] : undefined,
    locales: options.locale ? [options.locale] : undefined,
    localStorage: options.localStorage,
    cookies: options.cookies,
    queryParams: options.queryParams,
    selector: options.selector,
    outputDir,
    waitMs: options.waitMs,
    navigationTimeoutMs: options.navigationTimeoutMs,
    networkIdleTimeoutMs: options.networkIdleTimeoutMs,
    storageStatePath: options.storageStatePath,
    browserChannel: options.browserChannel,
    executablePath: options.executablePath,
  });

  const comparisonPath = path.join(outputDir, `compare-${viewport}-${Date.now()}.png`);
  let composed: SideBySideResult;
  try {
    composed = await composeSideBySideImage(
      resolvedDesignPath,
      actualArtifact.screenshotPath,
      comparisonPath,
    );
  } finally {
    // Always clean up the intermediate raw actual screenshot; the side-by-side image is kept on failure.
    await removeScreenshot(actualArtifact.screenshotPath);
  }

  const compareArtifact: CaptureArtifact = {
    ...actualArtifact,
    screenshotPath: composed.comparisonImagePath,
    screenshotBase64: composed.comparisonBase64,
  };

  const rules = buildCompareRules({
    includeDefaultRules: options.includeDefaultRules,
    customChecks: options.customChecks,
  });

  const { evaluations, usage } = await evaluateVisualRules(compareArtifact, rules, {
    apiKey: options.apiKey,
    model: options.model,
    resolution: options.resolution ?? 'high',
    includeDomHintsInPrompt: true,
    extraContextText:
      'Side-by-side UI comparison image: the LEFT panel labeled "DESIGN" is the reference mockup, and the RIGHT panel labeled "ACTUAL" is the live rendered page. Compare the RIGHT panel against the LEFT panel.',
    threshold: options.threshold,
  });

  const failures = evaluations.filter((item) => item.level === 'blocker' && item.triggered);
  const warnings = evaluations.filter((item) => item.level === 'warning' && item.triggered);
  const passed = failures.length === 0;

  let comparisonImagePath: string | undefined = composed.comparisonImagePath;
  if (passed && !options.keepScreenshot) {
    await removeScreenshot(composed.comparisonImagePath);
    comparisonImagePath = undefined;
  }

  return {
    status: passed ? 'passed' : 'failed',
    passed,
    designPath: resolvedDesignPath,
    url: actualArtifact.url,
    viewport,
    colorScheme: options.colorScheme,
    locale: options.locale,
    selector: options.selector,
    comparisonImagePath,
    domHints: actualArtifact.domHints,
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
    matchedUiFiles,
  };
}
