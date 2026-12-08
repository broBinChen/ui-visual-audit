import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  VIEWPORT_PRESETS,
  type CaptureArtifact,
  type CaptureOptions,
  type ColorScheme,
  type CookieInput,
  type DomHints,
  type ViewportPreset,
} from '../types.js';

const DEFAULT_OUTPUT_DIR = '.audit-tmp';
const DEFAULT_WAIT_MS = 300;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const DEFAULT_NETWORK_IDLE_TIMEOUT_MS = 2_000;
const DEFAULT_SLICE_OVERLAP_PX = 100;
const DEFAULT_MAX_SLICES = 8;

export async function captureScreenshots(options: CaptureOptions): Promise<CaptureArtifact[]> {
  if (options.scrollSlices && options.selector) {
    throw new Error('--scroll-slices cannot be combined with --selector.');
  }

  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0 ? options.viewports : ['desktop'];
  const colorSchemes: Array<ColorScheme | undefined> =
    options.colorSchemes && options.colorSchemes.length > 0 ? options.colorSchemes : [undefined];
  const locales: Array<string | undefined> =
    options.locales && options.locales.length > 0 ? options.locales : [undefined];

  const outputDir = path.resolve(options.outputDir ?? DEFAULT_OUTPUT_DIR);
  const waitMs = options.waitMs ?? DEFAULT_WAIT_MS;
  const navigationTimeoutMs = options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  const networkIdleTimeoutMs = options.networkIdleTimeoutMs ?? DEFAULT_NETWORK_IDLE_TIMEOUT_MS;
  const targetUrl = applyQueryParams(options.url, options.queryParams);

  await mkdir(outputDir, { recursive: true });

  const browser = await launchBrowser(options);

  try {
    const artifacts: CaptureArtifact[] = [];

    for (const viewport of viewports) {
      const viewportSize = VIEWPORT_PRESETS[viewport];

      for (const colorScheme of colorSchemes) {
        for (const locale of locales) {
          const startedAt = Date.now();
          const context = await browser.newContext({
            viewport: viewportSize,
            deviceScaleFactor: 1,
            colorScheme,
            locale,
            storageState: options.storageStatePath,
          });

          if (options.localStorage && Object.keys(options.localStorage).length > 0) {
            const entries = Object.entries(options.localStorage);
            await context.addInitScript((items: Array<[string, string]>) => {
              try {
                for (const [key, value] of items) {
                  window.localStorage.setItem(key, value);
                }
              } catch {
                // Ignore origins without localStorage support (e.g. data: URLs).
              }
            }, entries);
          }

          if (options.cookies && options.cookies.length > 0) {
            await injectCookies(context, targetUrl, options.cookies);
          }

          const page = await context.newPage();
          const consoleErrors: string[] = [];

          page.on('console', (msg) => {
            if (msg.type() === 'error') {
              consoleErrors.push(msg.text());
            }
          });

          page.on('pageerror', (err) => {
            consoleErrors.push(err.message);
          });

          try {
            await page.goto(targetUrl, {
              waitUntil: 'load',
              timeout: navigationTimeoutMs,
            });

            // Best-effort networkidle with short timeout so HMR/polling never hangs capture.
            if (networkIdleTimeoutMs > 0) {
              await page
                .waitForLoadState('networkidle', { timeout: networkIdleTimeoutMs })
                .catch(() => {
                  // Intentionally ignored: long-lived connections are common in dev servers.
                });
            }

            await waitForFontsAndImages(page);

            if (waitMs > 0) {
              await page.waitForTimeout(waitMs);
            }

            const suffixParts = [
              viewport,
              colorScheme ? colorScheme : null,
              locale ? locale.replace(/[^a-zA-Z0-9_-]/g, '_') : null,
            ].filter(Boolean);
            const filePrefix = `audit-${suffixParts.join('-')}`;

            if (options.scrollSlices) {
              const sliceArtifacts = await captureScrollSlices({
                page,
                url: targetUrl,
                viewport,
                viewportSize,
                colorScheme,
                locale,
                outputDir,
                filePrefix,
                overlapPx: options.sliceOverlapPx ?? DEFAULT_SLICE_OVERLAP_PX,
                maxSlices: options.maxSlices ?? DEFAULT_MAX_SLICES,
                waitMs,
                consoleErrors,
                startedAt,
              });
              artifacts.push(...sliceArtifacts);
            } else {
              const domHints = await collectDomHints(page, consoleErrors);
              const timestamp = Date.now();
              const screenshotPath = path.join(outputDir, `${filePrefix}-${timestamp}.png`);

              if (options.selector) {
                const locator = page.locator(options.selector).first();
                await locator.waitFor({
                  state: 'visible',
                  timeout: Math.min(navigationTimeoutMs, 10_000),
                });
                await locator.scrollIntoViewIfNeeded();
                await locator.screenshot({
                  path: screenshotPath,
                  type: 'png',
                  animations: 'disabled',
                });
              } else {
                await page.screenshot({
                  path: screenshotPath,
                  type: 'png',
                  fullPage: false,
                  animations: 'disabled',
                });
              }

              const imageBuffer = await readFile(screenshotPath);
              artifacts.push({
                url: targetUrl,
                viewport,
                viewportSize,
                colorScheme,
                locale,
                selector: options.selector,
                screenshotPath,
                screenshotBase64: imageBuffer.toString('base64'),
                mimeType: 'image/png',
                domHints,
                captureLatencyMs: Date.now() - startedAt,
              });
            }
          } finally {
            await context.close();
          }
        }
      }
    }

    return artifacts;
  } finally {
    await browser.close();
  }
}

async function captureScrollSlices(params: {
  page: import('playwright').Page;
  url: string;
  viewport: ViewportPreset;
  viewportSize: { width: number; height: number };
  colorScheme?: ColorScheme;
  locale?: string;
  outputDir: string;
  filePrefix: string;
  overlapPx: number;
  maxSlices: number;
  waitMs: number;
  consoleErrors: string[];
  startedAt: number;
}): Promise<CaptureArtifact[]> {
  const {
    page,
    url,
    viewport,
    viewportSize,
    colorScheme,
    locale,
    outputDir,
    filePrefix,
    overlapPx,
    maxSlices,
    waitMs,
    consoleErrors,
    startedAt,
  } = params;

  const totalHeight = await page.evaluate(() =>
    Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0,
      window.innerHeight,
    ),
  );

  const positions = computeScrollPositions(
    totalHeight,
    viewportSize.height,
    overlapPx,
    maxSlices,
  );
  const totalSlices = positions.length;
  const artifacts: CaptureArtifact[] = [];

  for (let index = 0; index < positions.length; index++) {
    const sliceStartedAt = index === 0 ? startedAt : Date.now();
    const scrollY = positions[index];

    if (scrollY > 0 || index > 0) {
      await page.evaluate((y) => window.scrollTo(0, y), scrollY);
      // Allow lazy-loaded images and IntersectionObserver content in this slice to settle.
      await waitForVisibleImages(page);
      if (waitMs > 0) {
        await page.waitForTimeout(waitMs);
      }
    }

    const domHints = await collectDomHints(page, consoleErrors);
    const timestamp = Date.now();
    const screenshotPath = path.join(
      outputDir,
      `${filePrefix}-slice${index + 1}of${totalSlices}-${timestamp}.png`,
    );

    await page.screenshot({
      path: screenshotPath,
      type: 'png',
      fullPage: false,
      animations: 'disabled',
    });

    const imageBuffer = await readFile(screenshotPath);
    artifacts.push({
      url,
      viewport,
      viewportSize,
      colorScheme,
      locale,
      sliceIndex: index + 1,
      totalSlices,
      scrollY,
      screenshotPath,
      screenshotBase64: imageBuffer.toString('base64'),
      mimeType: 'image/png',
      domHints,
      captureLatencyMs: Date.now() - sliceStartedAt,
    });
  }

  return artifacts;
}

export function computeScrollPositions(
  totalHeight: number,
  viewportHeight: number,
  overlapPx: number,
  maxSlices: number,
): number[] {
  if (totalHeight <= viewportHeight || maxSlices <= 1) {
    return [0];
  }

  const safeOverlap = Math.max(0, Math.min(overlapPx, Math.floor(viewportHeight * 0.5)));
  const stride = Math.max(1, viewportHeight - safeOverlap);
  const maxScrollY = Math.max(0, totalHeight - viewportHeight);
  const positions: number[] = [0];

  while (positions.length < maxSlices) {
    const nextY = Math.min(positions[positions.length - 1] + stride, maxScrollY);
    if (nextY <= positions[positions.length - 1]) {
      break;
    }
    positions.push(nextY);
    if (nextY >= maxScrollY) {
      break;
    }
  }

  return positions;
}

async function waitForFontsAndImages(page: import('playwright').Page): Promise<void> {
  await page
    .evaluate(async () => {
      if (document.fonts && 'ready' in document.fonts) {
        await document.fonts.ready;
      }
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 3000);
            const done = () => {
              clearTimeout(timer);
              resolve();
            };
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          });
        }),
      );
    })
    .catch(() => {
      // Ignore evaluation errors if page navigated away.
    });
}

async function waitForVisibleImages(page: import('playwright').Page): Promise<void> {
  await page
    .evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.bottom >= 0 && rect.top <= window.innerHeight;
      });
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 3000);
            const done = () => {
              clearTimeout(timer);
              resolve();
            };
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          });
        }),
      );
    })
    .catch(() => {
      // Ignore transient evaluation errors.
    });
}

function applyQueryParams(rawUrl: string, queryParams?: Record<string, string>): string {
  if (!queryParams || Object.keys(queryParams).length === 0) {
    return rawUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return rawUrl;
  }

  for (const [key, value] of Object.entries(queryParams)) {
    parsed.searchParams.set(key, value);
  }
  return parsed.toString();
}

async function injectCookies(
  context: import('playwright').BrowserContext,
  targetUrl: string,
  cookies: CookieInput[],
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return;
  }

  await context.addCookies(
    cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      url: `${parsed.protocol}//${parsed.host}/`,
    })),
  );
}

async function collectDomHints(
  page: import('playwright').Page,
  consoleErrors: string[],
): Promise<DomHints> {
  const evaluated = await page.evaluate(() => {
    const brokenImages = Array.from(document.querySelectorAll('img'))
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const isInViewport =
          rect.bottom >= 0 &&
          rect.top <= window.innerHeight &&
          rect.right >= 0 &&
          rect.left <= window.innerWidth;
        const isRendered = rect.width > 0 || rect.height > 0;
        const style = window.getComputedStyle(img);
        const isVisible = style.display !== 'none' && style.visibility !== 'hidden';
        return (
          isVisible &&
          isInViewport &&
          (isRendered || img.hasAttribute('src')) &&
          img.complete &&
          img.naturalWidth === 0
        );
      })
      .map((img) => ({
        src: img.currentSrc || img.getAttribute('src') || '',
        alt: img.getAttribute('alt') || '',
      }))
      .slice(0, 20);

    const horizontalOverflowPx = Math.max(
      0,
      Math.round(document.documentElement.scrollWidth - window.innerWidth),
    );

    return { brokenImages, horizontalOverflowPx };
  });

  return {
    brokenImages: evaluated.brokenImages,
    horizontalOverflowPx: evaluated.horizontalOverflowPx,
    consoleErrors: consoleErrors.slice(0, 20),
  };
}

export async function removeScreenshot(screenshotPath: string): Promise<void> {
  await rm(screenshotPath, { force: true });
}

export async function cleanupOldScreenshots(
  outputDir: string = DEFAULT_OUTPUT_DIR,
  maxAgeMs: number = 24 * 60 * 60 * 1000,
): Promise<void> {
  const resolvedDir = path.resolve(outputDir);
  const now = Date.now();
  let entries: string[];

  try {
    entries = await readdir(resolvedDir);
  } catch {
    return;
  }

  await Promise.all(
    entries
      .filter(
        (name) => (name.startsWith('audit-') || name.startsWith('compare-')) && name.endsWith('.png'),
      )
      .map(async (name) => {
        const fullPath = path.join(resolvedDir, name);
        try {
          const info = await stat(fullPath);
          if (now - info.mtimeMs > maxAgeMs) {
            await rm(fullPath, { force: true });
          }
        } catch {
          // Ignore races during cleanup.
        }
      }),
  );
}

async function launchBrowser(options: CaptureOptions): Promise<import('playwright').Browser> {
  const channel =
    options.browserChannel ??
    (process.env.UI_AUDIT_BROWSER_CHANNEL as CaptureOptions['browserChannel'] | undefined);
  const executablePath = options.executablePath ?? process.env.UI_AUDIT_EXECUTABLE_PATH;

  if (channel || executablePath) {
    return chromium.launch({
      headless: true,
      channel,
      executablePath,
    });
  }

  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Executable doesn't exist")) {
      return chromium.launch({ headless: true, channel: 'chrome' });
    }
    throw error;
  }
}
