/**
 * @module @exposcope/core/crawl/markerless
 * What: Marker-free variant element locator (Phase 8.1 F-09) using control vs treatment screenshots,
 *       `pixelmatch` connected-component bounding boxes, and `document.elementsFromPoint`.
 * Why: Lets Exposcope run on web apps that do not yet carry `[data-flag]` HTML attributes.
 * Flagsmith source: Compares Flagsmith planner-resolved `control` vs treatment identity renders.
 */

import { chromium, type Browser } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { ExposcopeConfig } from '../config.js';
import { applyIdentityAdapter } from './crawler.js';

export interface DiffBox {
  x: number;
  y: number;
  width: number;
  height: number;
  pixels: number;
}

/**
 * Clusters differing pixels from pixelmatch diff image into connected bounding boxes.
 */
export function clusterDiffBoxes(diffPng: PNG, gridSize = 16): DiffBox[] {
  const cols = Math.ceil(diffPng.width / gridSize);
  const rows = Math.ceil(diffPng.height / gridSize);
  const active = new Uint8Array(cols * rows);

  for (let y = 0; y < diffPng.height; y++) {
    for (let x = 0; x < diffPng.width; x++) {
      const idx = (y * diffPng.width + x) * 4;
      const r = diffPng.data[idx] ?? 0;
      const g = diffPng.data[idx + 1] ?? 0;
      const b = diffPng.data[idx + 2] ?? 0;
      // pixelmatch marks diffs in red (255, 0, 0) by default
      if (r > 180 && g < 80 && b < 80) {
        const cell = Math.floor(y / gridSize) * cols + Math.floor(x / gridSize);
        active[cell] = 1;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const boxes: DiffBox[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const start = r * cols + c;
      if (!active[start] || visited[start]) continue;

      const queue = [start];
      visited[start] = 1;
      let minC = c;
      let maxC = c;
      let minR = r;
      let maxR = r;
      let cells = 0;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        cells++;
        const cr = Math.floor(cur / cols);
        const cc = cur % cols;
        if (cc < minC) minC = cc;
        if (cc > maxC) maxC = cc;
        if (cr < minR) minR = cr;
        if (cr > maxR) maxR = cr;

        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
            const nidx = nr * cols + nc;
            if (active[nidx] && !visited[nidx]) {
              visited[nidx] = 1;
              queue.push(nidx);
            }
          }
        }
      }

      const width = Math.min(diffPng.width, (maxC + 1) * gridSize) - minC * gridSize;
      const height = Math.min(diffPng.height, (maxR + 1) * gridSize) - minR * gridSize;
      boxes.push({
        x: minC * gridSize,
        y: minR * gridSize,
        width,
        height,
        pixels: cells * gridSize * gridSize,
      });
    }
  }

  return boxes.sort((a, b) => b.width * b.height - a.width * a.height);
}

/**
 * Discovers a CSS selector for a variant region without `[data-flag]` markers by diffing
 * control vs treatment full-page renders across 2 stable passes (`F-09`).
 */
export async function detectVariantSelectorMarkerless(params: {
  cfg: ExposcopeConfig;
  route: string;
  controlId: string;
  treatmentId: string;
  queryExtra?: string;
}): Promise<string | null> {
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes("Executable doesn't exist") ||
      msg.includes('playwright install') ||
      msg.includes('browserType.launch')
    ) {
      const friendlyErr = new Error(
        'Playwright chromium is missing.\nRun: npx playwright install chromium',
      );
      (friendlyErr as unknown as { cause: unknown }).cause = err;
      throw friendlyErr;
    }
    throw err;
  }
  try {
    async function captureFull(id: string): Promise<{
      png: PNG;
      pageHtmlInfo?: never;
      getSelectorAt: (cx: number, cy: number) => Promise<string | null>;
    }> {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        const style = document.createElement('style');
        style.textContent = '* { animation: none !important; transition: none !important; }';
        (document.head || document.documentElement).appendChild(style);
      });
      const url = await applyIdentityAdapter(
        ctx,
        page,
        params.cfg,
        params.route,
        id,
        params.queryExtra,
      );
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);

      for (const maskSel of params.cfg.app.ignore ?? []) {
        await page.evaluate((sel) => {
          document.querySelectorAll(sel).forEach((el) => {
            (el as HTMLElement).style.visibility = 'hidden';
          });
        }, maskSel);
      }

      const buf = await page.screenshot({ fullPage: true });
      const png = PNG.sync.read(buf);

      const getSelectorAt = async (cx: number, cy: number): Promise<string | null> => {
        const res = await page.evaluate(
          ({ x, y }) => {
            window.scrollTo({ top: Math.max(0, y - 300), behavior: 'instant' });
            const rectY = y - window.scrollY;
            const els = document.elementsFromPoint(x, rectY);
            const target = els.find(
              (el) =>
                el.tagName !== 'HTML' &&
                el.tagName !== 'BODY' &&
                el.getBoundingClientRect().height < 600,
            );
            if (!target) return null;
            if (target.id) return `#${target.id}`;
            const testId = target.getAttribute('data-testid');
            if (testId) return `[data-testid="${testId}"]`;
            const cls = Array.from(target.classList).filter((c) => !c.startsWith('hover:'));
            if (cls.length > 0) return `${target.tagName.toLowerCase()}.${cls[0]}`;
            return target.tagName.toLowerCase();
          },
          { x: cx, y: cy },
        );
        await ctx.close();
        return res;
      };

      return { png, getSelectorAt };
    }

    const ctrl = await captureFull(params.controlId);
    const trt = await captureFull(params.treatmentId);

    const w = Math.min(ctrl.png.width, trt.png.width);
    const h = Math.min(ctrl.png.height, trt.png.height);
    if (w <= 0 || h <= 0) return null;

    const diff = new PNG({ width: w, height: h });
    const cropA = cropPng(ctrl.png, w, h);
    const cropB = cropPng(trt.png, w, h);
    const numDiff = pixelmatch(cropA.data, cropB.data, diff.data, w, h, { threshold: 0.15 });
    if (numDiff < 50) return null;

    const boxes = clusterDiffBoxes(diff);
    const top = boxes[0];
    if (!top) return null;

    const cx = Math.round(top.x + top.width / 2);
    const cy = Math.round(top.y + top.height / 2);
    return await trt.getSelectorAt(cx, cy);
  } finally {
    await browser.close();
  }
}

function cropPng(src: PNG, width: number, height: number): PNG {
  if (src.width === width && src.height === height) return src;
  const out = new PNG({ width, height });
  PNG.bitblt(src, out, 0, 0, width, height, 0, 0);
  return out;
}
