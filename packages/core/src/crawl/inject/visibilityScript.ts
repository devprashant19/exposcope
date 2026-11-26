/**
 * @module @exposcope/core/crawl/inject/visibilityScript
 * What: Self-contained browser init script injected before app code via `context.addInitScript`.
 * Why: Tracks first paint, IntersectionObserver in-viewport dwell time, `elementFromPoint` occlusion (R-05),
 *      `data-variant` flicker history (XS-04), and renders Exposure X-ray overlay chips (v2 U2, F-72).
 *      Also installs the **SDK call tracer**: when the app assigns `window.flagsmith`, the tracer wraps
 *      `getExperimentFlag`, `trackExposureEvent`, `getValue` and `hasFeature` and records each call with the
 *      SDK's `loadingState.source` at call time. That makes XS-02 ("never asked for an exposure") and XS-03
 *      ("asked while source !== SERVER", which the SDK silently skips) exact, not timing-based.
 * Flagsmith source: Matches Flagsmith's "exposure at point of display" (`>= 50%` viewport for `>= 500ms`);
 *      tracer semantics follow `flagsmith-core.ts` (`getExperimentFlag` gate 5: `loadingState.source === SERVER`;
 *      methods are instance arrow properties, so wrapping the instance intercepts internal calls too).
 */

export function buildVisibilityInitScript(options: {
  visibleRatio: number;
  visibleMs: number;
  xray: boolean;
  markerlessSelectors?: Record<string, string>;
}): string {
  return `(() => {
  if (window.__exposcope) return;
  const VISIBLE_RATIO = ${JSON.stringify(options.visibleRatio)};
  const VISIBLE_MS = ${JSON.stringify(options.visibleMs)};
  let XRAY_ENABLED = ${JSON.stringify(options.xray)};
  const MARKERLESS = ${JSON.stringify(options.markerlessSelectors ?? {})};

  const navStart = performance.timeOrigin || Date.now();
  const stateByFeature = new Map();
  const exposureState = new Map(); // feature -> { exposed: boolean, sentAt?: number, variant?: string }
  let xrayContainer = null;
  let xrayBanner = null;

  function nowRel() {
    return Math.round(performance.now());
  }

  // ---- SDK call tracer (XS-02 / XS-03 exact evidence) ----
  const sdkCalls = [];
  const TRACED_METHODS = ['getExperimentFlag', 'trackExposureEvent', 'getValue', 'hasFeature'];
  let tracedInstance = null;
  function wrapFlagsmith(fs) {
    if (!fs || typeof fs !== 'object' || fs.__exposcopeTraced) return fs;
    try {
      TRACED_METHODS.forEach((method) => {
        const original = fs[method];
        if (typeof original !== 'function') return;
        fs[method] = function (feature) {
          try {
            const src = fs.loadingState && fs.loadingState.source ? String(fs.loadingState.source) : 'UNKNOWN';
            sdkCalls.push({ t: nowRel(), method: method, feature: String(feature == null ? '' : feature), source: src });
            if (sdkCalls.length > 5000) sdkCalls.shift();
          } catch (e) { /* never break the app */ }
          return original.apply(this, arguments);
        };
      });
      Object.defineProperty(fs, '__exposcopeTraced', { value: true, enumerable: false });
      tracedInstance = fs;
    } catch (e) { /* frozen or exotic instance: tracer stays off, detectors fall back to timing */ }
    return fs;
  }
  try {
    let currentFs = window.flagsmith;
    if (currentFs) wrapFlagsmith(currentFs);
    Object.defineProperty(window, 'flagsmith', {
      configurable: true,
      enumerable: true,
      get() { return currentFs; },
      set(value) { currentFs = wrapFlagsmith(value); },
    });
  } catch (e) { /* property not redefinable: fall back to timing heuristics */ }

  function ensureRecord(feature, el) {
    let rec = stateByFeature.get(feature);
    if (!rec) {
      rec = {
        feature,
        variant: el?.getAttribute('data-variant') || undefined,
        selector: '[data-flag="' + feature + '"]',
        firstPaint: undefined,
        inViewMs: 0,
        maxRatio: 0,
        enteredAt: undefined,
        firstQualifyingVisMs: undefined,
        occluded: false,
        existsInDom: Boolean(el),
        variantHistory: [],
        boundingBox: undefined,
        _el: el || null,
        _visibleSince: null,
        _qualifyTimer: null,
        _observer: null,
      };
      stateByFeature.set(feature, rec);
    } else if (el && !rec._el) {
      rec._el = el;
      rec.existsInDom = true;
    }
    return rec;
  }

  function isCenterOccluded(el) {
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return true;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit) return false;
      if (hit === el || el.contains(hit) || hit.contains(el)) return false;
      if (hit.closest && hit.closest('[data-exposcope-xray="1"]')) return false;
      return true;
    } catch {
      return false;
    }
  }

  function recordVariantChange(rec, variant) {
    if (!variant) return;
    rec.variant = variant;
    const last = rec.variantHistory[rec.variantHistory.length - 1];
    if (!last || last.variant !== variant) {
      rec.variantHistory.push({ t: nowRel(), variant });
    }
  }

  function updateVisibilityTick(rec, ratio, occluded) {
    const t = nowRel();
    if (ratio > rec.maxRatio) rec.maxRatio = Math.round(ratio * 1000) / 1000;
    rec.occluded = occluded;

    const qualifiesNow = ratio >= VISIBLE_RATIO && !occluded;
    if (qualifiesNow) {
      if (rec.enteredAt === undefined) rec.enteredAt = t;
      if (rec._visibleSince === null) {
        rec._visibleSince = t;
        if (rec.firstQualifyingVisMs === undefined) {
          rec._qualifyTimer = setTimeout(() => {
            if (rec._visibleSince !== null && rec.firstQualifyingVisMs === undefined) {
              rec.firstQualifyingVisMs = rec._visibleSince + VISIBLE_MS;
              renderXray();
            }
          }, VISIBLE_MS);
        }
      }
    } else {
      if (rec._visibleSince !== null) {
        rec.inViewMs += Math.max(0, t - rec._visibleSince);
        rec._visibleSince = null;
      }
      if (rec._qualifyTimer !== null) {
        clearTimeout(rec._qualifyTimer);
        rec._qualifyTimer = null;
      }
    }
  }

  function isLaidOut(el) {
    try {
      const style = window.getComputedStyle(el);
      if (style && style.display === 'none') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    } catch {
      return false;
    }
  }

  function attachElement(el, forcedFeature) {
    const feature = forcedFeature || el.getAttribute('data-flag');
    if (!feature) return;
    const rec = ensureRecord(feature, el);
    if (forcedFeature && MARKERLESS[feature]) rec.selector = MARKERLESS[feature];
    const newLaidOut = isLaidOut(el);
    const prevLaidOut = rec._el ? isLaidOut(rec._el) : false;
    if (rec._el && rec._el !== el && prevLaidOut && !newLaidOut) {
      return;
    }

    const sameObservedEl = rec._el === el && Boolean(rec._observer);
    rec._el = el;
    rec.existsInDom = true;

    const variant = el.getAttribute('data-variant');
    if (variant) recordVariantChange(rec, variant);

    try {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        rec.boundingBox = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      }
    } catch {}

    if (sameObservedEl) {
      return;
    }

    requestAnimationFrame(() => {
      if (rec.firstPaint === undefined) {
        rec.firstPaint = nowRel();
      }
      try {
        const r = el.getBoundingClientRect();
        rec.boundingBox = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      } catch {}
      renderXray();
    });

    if (rec._observer) {
      try { rec._observer.disconnect(); } catch {}
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const occluded = entry.isIntersecting ? isCenterOccluded(el) : false;
          updateVisibilityTick(rec, entry.isIntersecting ? entry.intersectionRatio : 0, occluded);
          renderXray();
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    io.observe(el);
    rec._observer = io;
  }

  // Elements found by an exposcope.yml \`selector\` (apps without data-flag markers). Picked up whenever the DOM
  // changes, because frameworks render the variant only after flags load, and re-attached if re-rendered.
  const HAS_MARKERLESS = Object.keys(MARKERLESS).length > 0;
  function scanMarkerless() {
    for (const [feature, selector] of Object.entries(MARKERLESS)) {
      if (!selector) continue;
      const rec = stateByFeature.get(feature);
      if (rec && rec._el && rec._el.isConnected) continue;
      let el = null;
      try {
        el = document.querySelector(selector);
      } catch (_e) {
        el = null;
      }
      if (el) attachElement(el, feature);
    }
  }

  function scanDom() {
    document.querySelectorAll('[data-flag]').forEach((el) => attachElement(el));
    scanMarkerless();
  }

  function ensureXrayRoot() {
    if (!XRAY_ENABLED || !document.body) return null;
    if (!xrayContainer) {
      xrayContainer = document.createElement('div');
      xrayContainer.setAttribute('data-exposcope-xray', '1');
      xrayContainer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:system-ui,sans-serif;';
      xrayBanner = document.createElement('div');
      xrayBanner.style.cssText = 'position:fixed;top:8px;right:8px;background:rgba(15,23,42,0.92);color:#f8fafc;padding:6px 12px;border-radius:8px;font-size:12px;box-shadow:0 4px 12px rgba(0,0,0,0.25);';
      xrayContainer.appendChild(xrayBanner);
      document.body.appendChild(xrayContainer);
    }
    return xrayContainer;
  }

  function renderXray() {
    if (!XRAY_ENABLED || !document.body) return;
    const root = ensureXrayRoot();
    if (!root) return;
    root.querySelectorAll('[data-xray-chip]').forEach((n) => n.remove());

    const summaryParts = [];
    for (const rec of stateByFeature.values()) {
      const exp = exposureState.get(rec.feature);
      const isExposed = Boolean(exp?.exposed);
      const isSeen = rec.firstQualifyingVisMs !== undefined;
      let label = '⚪ Not enrolled';
      let color = '#64748b';
      if (isExposed && isSeen) {
        label = '🟢 Seen · Exposed';
        color = '#16a34a';
      } else if (isExposed && !isSeen) {
        label = '🟠 Exposed · not seen yet';
        color = '#ea580c';
      } else if (!isExposed && isSeen) {
        label = '🔴 Seen · NOT exposed';
        color = '#dc2626';
      }
      summaryParts.push(rec.feature + ' (' + (exp?.variant || rec.variant || 'control') + '): ' + label);

      if (rec._el) {
        const rect = rec._el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const box = document.createElement('div');
          box.setAttribute('data-xray-chip', rec.feature);
          box.style.cssText = 'position:fixed;left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;border:2px solid ' + color + ';border-radius:6px;pointer-events:none;';
          const chip = document.createElement('div');
          chip.textContent = label + ' [' + rec.feature + ']';
          chip.style.cssText = 'position:absolute;top:-22px;left:0;background:' + color + ';color:#fff;font-size:11px;font-weight:700;padding:2px 6px;border-radius:4px;white-space:nowrap;';
          box.appendChild(chip);
          root.appendChild(box);
        }
      }
    }
    if (xrayBanner) {
      xrayBanner.textContent = summaryParts.length ? 'Exposcope X-ray · ' + summaryParts.join(' | ') : 'Exposcope X-ray · scanning for experiment elements';
    }
  }

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'attributes' && m.target instanceof Element) {
        const feat = m.target.getAttribute('data-flag');
        if (feat) {
          attachElement(m.target, feat);
          renderXray();
        }
      } else if (m.type === 'childList') {
        m.addedNodes.forEach((n) => {
          if (n instanceof Element) {
            if (n.hasAttribute('data-flag')) attachElement(n);
            n.querySelectorAll?.('[data-flag]').forEach((child) => attachElement(child));
          }
        });
      }
    }
    if (HAS_MARKERLESS) scanMarkerless();
  });

  const observeTarget = document.documentElement || document;
  if (observeTarget) {
    mo.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-flag', 'data-variant'],
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanDom);
    window.addEventListener('load', scanDom);
  } else {
    scanDom();
  }
  window.addEventListener('scroll', () => renderXray(), { passive: true });
  window.addEventListener('resize', () => renderXray(), { passive: true });

  window.__exposcope = {
    navStart,
    enableXray(flag) {
      XRAY_ENABLED = Boolean(flag);
      renderXray();
    },
    setExposureState(feature, exposed, variant, sentAt) {
      exposureState.set(feature, { exposed, variant, sentAt });
      renderXray();
    },
    sdkTrace() {
      // The SDK's event processor keeps its flush interval as a plain runtime property
      // (flagsmith-js-client event-processor.ts: \`flushInterval ?? DEFAULT_FLUSH_INTERVAL\`).
      let flushIntervalMs;
      try {
        const fi = tracedInstance && tracedInstance.eventProcessor && tracedInstance.eventProcessor.flushInterval;
        if (typeof fi === 'number' && isFinite(fi)) flushIntervalMs = fi;
      } catch (_e) {
        /* ignore */
      }
      return { attached: Boolean(tracedInstance), calls: sdkCalls.slice(), flushIntervalMs };
    },
    samples() {
      scanDom();
      const t = nowRel();
      return Array.from(stateByFeature.values()).map((r) => {
        let totalInView = r.inViewMs;
        if (r._visibleSince !== null) totalInView += Math.max(0, t - r._visibleSince);
        return {
          feature: r.feature,
          variant: r.variant,
          selector: r.selector,
          firstPaint: r.firstPaint,
          inViewMs: totalInView,
          maxRatio: r.maxRatio,
          enteredAt: r.enteredAt,
          firstQualifyingVisMs: r.firstQualifyingVisMs !== undefined ? r.firstQualifyingVisMs : (r._visibleSince !== null && (t - r._visibleSince >= VISIBLE_MS) ? r._visibleSince + VISIBLE_MS : undefined),
          occluded: r.occluded,
          existsInDom: r.existsInDom,
          variantHistory: r.variantHistory,
          boundingBox: r.boundingBox,
        };
      });
    },
  };
})();`;
}
