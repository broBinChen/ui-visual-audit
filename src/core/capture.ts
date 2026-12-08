import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  VIEWPORT_PRESETS,
  type CaptureArtifact,
  type CaptureOptions,
  type DomHints,
  type ViewportPreset,
} from '../types.js';

const DEFAULT_OUTPUT_DIR = '.audit-tmp';
const DEFAULT_WAIT_MS = 300;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const DEFAULT_NETWORK_IDLE_TIMEOUT_MS = 2_000;

export async function captureScreenshots(options: CaptureOptions): Promise<CaptureArtifact[]> {
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0 ? options.viewports : ['desktop'];
  const outputDir = path.resolve(options.outputDir ?? DEFAULT_OUTPUT_DIR);
  const waitMs = options.waitMs ?? DEFAULT_WAIT_MS;
  const navigationTimeoutMs = options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  const networkIdleTimeoutMs = options.networkIdleTimeoutMs ?? DEFAULT_NETWORK_IDLE_TIMEOUT_MS;

  await mkdir(outputDir, { recursive: true });

  const browser = await launchBrowser(options);

  try {
    const artifacts: CaptureArtifact[] = [];

    for (const viewport of viewports) {
      const startedAt = Date.now();
      const viewportSize = VIEWPORT_PRESETS[viewport];
      const context = await browser.newContext({
        viewport: viewportSize,
        deviceScaleFactor: 1,
        storageState: options.storageStatePath,
      });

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
        await page.goto(options.url, {
          waitUntil: 'load',
          timeout: navigationTimeoutMs,
        });

        // Best-effort networkidle with short timeout so HMR/polling never hangs capture.
        if (networkIdleTimeoutMs > 0) {
          await page.waitForLoadState('networkidle', { timeout: networkIdleTimeoutMs }).catch(() => {
            // Intentionally ignored: long-lived connections are common in dev servers.
          });
        }

        // Wait for web fonts and image decoding before taking screenshot.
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
                  img.addEventListener('load', () => resolve(), { once: true });
                  img.addEventListener('error', () => resolve(), { once: true });
                });
              }),
            );
          })
          .catch(() => {
            // Ignore evaluation errors if page navigated away.
          });

        if (waitMs > 0) {
          await page.waitForTimeout(waitMs);
        }

        const domHints = await collectDomHints(page, consoleErrors);

        const timestamp = Date.now();
        const fileName = `audit-${viewport}-${timestamp}.png`;
        const screenshotPath = path.join(outputDir, fileName);

        if (options.selector) {
          const locator = page.locator(options.selector).first();
          await locator.waitFor({ state: 'visible', timeout: Math.min(navigationTimeoutMs, 10_000) });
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
        const screenshotBase64 = imageBuffer.toString('base64');

        artifacts.push({
          url: options.url,
          viewport,
          viewportSize,
          selector: options.selector,
          screenshotPath,
          screenshotBase64,
          mimeType: 'image/png',
          domHints,
          captureLatencyMs: Date.now() - startedAt,
        });
      } finally {
        await context.close();
      }
    }

    return artifacts;
  } finally {
    await browser.close();
  }
}

async function collectDomHints(
  page: import('playwright').Page,
  consoleErrors: string[],
): Promise<DomHints> {
  const evaluated = await page.evaluate(() => {
    const brokenImages = Array.from(document.querySelectorAll('img'))
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const isRendered = rect.width > 0 || rect.height > 0;
        const style = window.getComputedStyle(img);
        const isVisible = style.display !== 'none' && style.visibility !== 'hidden';
        return isVisible && (isRendered || img.hasAttribute('src')) && img.complete && img.naturalWidth === 0;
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
      .filter((name) => name.startsWith('audit-') && name.endsWith('.png'))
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
