// Shared context composition and occupancy trend inspector modal.
// Lazily mounted on open() and fully destroyed on close() to minimize idle memory and listeners.
// Uses DOM creation and CSP-safe setMarkup only; no raw HTML interpolation.
module.exports = function createContextInspector({ root, language, setMarkup, onRefresh, onClose }) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DEFAULT_WINDOW_POINTS = 64;
  const W = 300, H = 128, padL = 6, padR = 26, padT = 10, padB = 12;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  const BACKDROP_CSS = '#context-inspector{position:fixed;inset:0;margin:auto}#context-inspector::backdrop{background:rgba(0,0,0,.48);pointer-events:auto}';
  const MODAL_CSS = `
    :host{
      display:flex;flex-direction:column;max-height:min(580px,calc(100dvh - 48px));
      color:var(--pulse-foreground);
      font:12px/1.5 var(--pulse-font,-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif);
      font-variant-numeric:tabular-nums;
      --ctx-cat-messages:var(--pulse-accent);
      --ctx-cat-tools:#d97757;
      --ctx-cat-prompt:#4da88c;
      --ctx-cat-mcp:#d4a348;
      --ctx-cat-tail:color-mix(in srgb,var(--pulse-muted) 68%,transparent);
      --ctx-trend-cache:#38b27c;
    }
    :host([data-pulse-theme="light"]){
      --ctx-cat-tools:#c25732;
      --ctx-cat-prompt:#257d63;
      --ctx-cat-mcp:#b07b1c;
      --ctx-cat-tail:color-mix(in srgb,var(--pulse-muted) 74%,transparent);
      --ctx-trend-cache:#1d8f5d;
    }
    *{box-sizing:border-box}
    button{font:inherit;color:inherit;cursor:pointer;border:0;background:transparent;border-radius:7px;transition:background-color 140ms ease,color 140ms ease,transform 120ms ease}
    button:active{transform:scale(.97)}
    button:focus-visible{outline:2px solid var(--pulse-accent);outline-offset:2px}
    button[disabled]{opacity:.45;cursor:default}
    .page{display:flex;flex-direction:column;min-height:0;max-height:inherit;background:var(--pulse-background)}
    .head{flex:none;padding:16px 20px 12px;border-bottom:1px solid var(--pulse-separator)}
    .head-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
    .head-title{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1 1 auto}
    h1{margin:0;font-size:15px;font-weight:600;letter-spacing:-.2px;white-space:nowrap}
    .model-tag{font-size:11px;color:var(--pulse-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .actions{display:flex;align-items:center;gap:6px;flex:none}
    .icon-btn{display:grid;place-items:center;width:28px;height:28px;padding:0;color:var(--pulse-muted);border:1px solid var(--pulse-border);border-radius:7px}
    .icon-btn:hover{background:var(--pulse-hover);color:var(--pulse-foreground)}
    .icon-btn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;display:block}
    .icon-btn[aria-busy=true] svg{animation:ctx-spin 850ms linear infinite}
    @keyframes ctx-spin{to{transform:rotate(360deg)}}
    .hero-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:10px}
    .hero-pct{font-size:20px;font-weight:600;letter-spacing:-.02em}
    .hero-toks{font-size:12px;color:var(--pulse-muted);white-space:nowrap}
    .seg-bar{display:flex;gap:1.5px;height:6px;border-radius:999px;background:var(--pulse-track);overflow:hidden;margin-top:8px}
    .seg-bar i{display:block;height:100%;min-width:0;flex:none}
    .body{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 20px 18px;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:20px;align-items:start}
    .body.single-col{grid-template-columns:minmax(0,1fr)}
    .col[hidden]{display:none}
    .body::-webkit-scrollbar{width:6px}.body::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--pulse-muted) 28%,transparent);border-radius:999px}
    .col{min-width:0;display:flex;flex-direction:column;gap:12px}
    .status-line{font-size:12px;color:var(--pulse-muted);padding:6px 0}
    .status-line[hidden]{display:none}
    .breakdown{display:flex;flex-direction:column;gap:2px}
    .breakdown[hidden]{display:none}
    .cat-row{display:grid;grid-template-columns:10px minmax(0,1fr) auto 46px;align-items:center;gap:8px;padding:4px 4px;border-radius:6px;line-height:1.35}
    .cat-row.is-btn{width:100%;text-align:left;cursor:pointer}.cat-row.is-btn:hover{background:var(--pulse-hover)}
    .swatch{width:8px;height:8px;border-radius:2px;display:block;flex:none}
    .cat-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pulse-foreground)}
    .cat-row.is-btn .cat-name{text-decoration:underline dotted;text-underline-offset:3px;text-decoration-color:var(--pulse-muted)}
    .cat-row.is-muted .cat-name{color:var(--pulse-muted)}
    .cat-toks{font-size:11.5px;color:var(--pulse-muted);text-align:right;white-space:nowrap}
    .cat-pct{font-size:11.5px;font-weight:550;color:var(--pulse-foreground);text-align:right;white-space:nowrap}
    .cat-row.is-muted .cat-pct{color:var(--pulse-muted);font-weight:450}
    .divider{height:1px;background:var(--pulse-separator);margin:6px 0}
    .drills{display:flex;flex-direction:column;gap:4px;padding-top:8px;border-top:1px solid var(--pulse-separator)}
    .drills[hidden]{display:none}
    .drill-item{border-radius:7px;overflow:hidden}
    .drill-head{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:5px 6px;border-radius:6px;color:var(--pulse-label);font-size:11.5px;text-align:left}
    .drill-head:hover{background:var(--pulse-hover);color:var(--pulse-foreground)}
    .drill-left{display:inline-flex;align-items:center;gap:6px;min-width:0}
    .drill-chev{width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex:none;transition:transform 140ms ease}
    .drill-head[aria-expanded=true] .drill-chev{transform:rotate(90deg)}
    .drill-meta{display:inline-flex;align-items:center;gap:8px;flex:none;color:var(--pulse-muted);font-size:11px}
    .drill-list{padding:2px 6px 6px 22px;display:flex;flex-direction:column;gap:3px;max-height:132px;overflow-y:auto}
    .drill-list[hidden]{display:none}
    .drill-list::-webkit-scrollbar{width:5px}.drill-list::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--pulse-muted) 26%,transparent);border-radius:999px}
    .drill-row{display:flex;align-items:baseline;justify-content:space-between;gap:10px;font-size:11px;line-height:1.4}
    .drill-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pulse-muted)}
    .drill-row-toks{flex:none;color:var(--pulse-label)}
    .fallback-box{display:flex;flex-direction:column;gap:8px}
    .fallback-box[hidden]{display:none}
    .fallback-sub{font-size:11px;font-weight:550;color:var(--pulse-label);margin-top:2px}
    .trend-card{display:flex;flex-direction:column;gap:8px}
    .section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
    .section-title{font-size:12px;font-weight:600;color:var(--pulse-foreground);margin:0;white-space:nowrap;flex:none}
    .trend-head-right{display:inline-flex;align-items:center;gap:6px;min-width:0;justify-content:flex-end}
    .trend-meta{font-size:11px;color:var(--pulse-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .trend-reset-btn{padding:1px 6px;border-radius:5px;border:1px solid color-mix(in srgb,var(--pulse-accent) 45%,var(--pulse-border));background:color-mix(in srgb,var(--pulse-accent) 12%,transparent);color:var(--pulse-accent);font-size:10.5px;line-height:14px;font-weight:550;white-space:nowrap;flex:none}
    .trend-reset-btn:hover{background:color-mix(in srgb,var(--pulse-accent) 20%,transparent)}
    .trend-reset-btn[hidden]{display:none}
    .trend-readout{font-size:11px;line-height:15px;height:15px;color:var(--pulse-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:4px}
    .trend-readout[data-active="true"]{color:var(--pulse-label)}
    .trend-readout[hidden]{display:none}
    .trend-wrap{position:relative;border:1px solid var(--pulse-separator);border-radius:9px;background:color-mix(in srgb,var(--pulse-card) 55%,transparent);padding:7px 8px 6px}
    .trend-svg{display:block;width:100%;height:128px;overflow:visible;user-select:none}
    .trend-svg[hidden]{display:none}
    .trend-hit{cursor:crosshair;touch-action:pan-y}
    .trend-hit[data-pan="grab"]{cursor:grab;touch-action:none}
    .trend-hit[data-pan="grabbing"]{cursor:grabbing;touch-action:none}
    .trend-empty{display:grid;place-items:center;height:128px;color:var(--pulse-muted);font-size:11.5px}
    .trend-empty[hidden]{display:none}
    .trend-legend{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-top:4px;font-size:10.5px;color:var(--pulse-muted)}
    .trend-legend[hidden]{display:none}
    .trend-legend-item{display:inline-flex;align-items:center;gap:5px}
    .trend-legend-dot{width:7px;height:7px;border-radius:50%;flex:none}
    .trend-legend-ring{width:7px;height:7px;border-radius:50%;border:1.5px solid var(--pulse-accent);background:var(--pulse-background);flex:none}
    .trend-legend-dash{width:10px;height:0;border-top:1.5px dashed var(--pulse-warning);flex:none}
    .kpi-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .kpi{padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--pulse-hover) 72%,transparent);min-width:0}
    .kpi-label{font-size:10.5px;color:var(--pulse-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .kpi-value{font-size:14px;font-weight:600;margin-top:2px;color:var(--pulse-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .compactions{display:flex;flex-direction:column;gap:5px}
    .compactions[hidden]{display:none}
    .comp-list{display:flex;flex-direction:column;gap:4px}
    .comp-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 8px;border-radius:6px;background:color-mix(in srgb,var(--pulse-warning) 10%,transparent);font-size:11px}
    .comp-step{color:var(--pulse-warning);font-weight:550;white-space:nowrap}
    .comp-delta{color:var(--pulse-foreground);white-space:nowrap}
    @media(max-width:600px){.body{grid-template-columns:minmax(0,1fr);gap:16px}}
    @media(prefers-reduced-motion:reduce){button,.drill-chev,.icon-btn[aria-busy=true] svg{transition:none;animation:none}button:active{transform:none}}
  `;

  const CAT_COLORS = {
    chatMessages: 'var(--ctx-cat-messages)',
    tools: 'var(--ctx-cat-tools)',
    systemPrompt: 'var(--ctx-cat-prompt)',
    mcpTools: 'var(--ctx-cat-mcp)',
    skills: 'var(--ctx-cat-tail)',
    rules: 'var(--ctx-cat-tail)',
    subagents: 'var(--ctx-cat-tail)',
    plugins: 'var(--ctx-cat-tail)',
    other: 'var(--ctx-cat-tail)',
    free: 'var(--pulse-track)',
  };
  const CAT_LABEL_KEYS = {
    chatMessages: 'catMessages',
    tools: 'catSystemTools',
    systemPrompt: 'catSystemPrompt',
    mcpTools: 'catMcpTools',
    skills: 'catSkills',
    rules: 'catRules',
    subagents: 'catSubagents',
    plugins: 'catPlugins',
    other: 'catOther',
    free: 'catFree',
  };

  const t = (key, args) => language.t(key, args);
  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt !== undefined) n.textContent = String(txt);
    return n;
  };
  const svgEl = (tag, attrs = {}, children = []) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, String(v));
    for (const child of children) if (child) n.append(child);
    return n;
  };
  const compact = n => {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    for (const [base, suffix, nextBase, nextSuffix] of [[1e12, 'T', 0, ''], [1e9, 'B', 1e12, 'T'], [1e6, 'M', 1e9, 'B'], [1e3, 'K', 1e6, 'M']]) {
      if (n >= base) {
        const scaled = n / base;
        const rounded = Number(scaled.toFixed(1));
        return nextBase && rounded * base >= nextBase ? `1${nextSuffix}` : `${rounded}${suffix}`;
      }
    }
    return Math.round(n).toLocaleString('en-US');
  };
  const pct1 = ratio => (typeof ratio === 'number' && Number.isFinite(ratio)) ? `${(ratio * 100).toFixed(1)}%` : '—';
  const compactName = raw => {
    const text = String(raw || '');
    if (text.length > 28 && (text.includes('\\') || text.includes('/'))) {
      const parts = text.split(/[\\/]+/).filter(Boolean);
      if (parts.length >= 2) return parts.slice(-2).join('/');
    }
    return text;
  };
  const yAt = ratio => padT + plotH * (1 - Math.max(0, Math.min(1, ratio)));

  let disposed = false;
  let session = null;

  function mountSession() {
    const dialog = document.createElement('dialog');
    dialog.id = 'context-inspector';
    dialog.setAttribute('popover', 'manual');
    dialog.setAttribute('aria-modal', 'true');
    dialog.style.cssText = 'width:min(680px,calc(100vw - 36px));max-width:none;max-height:min(580px,calc(100dvh - 48px));box-sizing:border-box;overflow:hidden;visibility:visible;pointer-events:auto;padding:0;border:1px solid var(--pulse-border);border-radius:14px;background:var(--pulse-background);color:var(--pulse-foreground);box-shadow:0 16px 56px var(--pulse-shadow);';

    const shell = document.createElement('div');
    shell.style.cssText = 'display:flex;flex-direction:column;max-height:inherit;height:100%;';
    const view = shell.attachShadow({ mode: 'open' });
    dialog.append(shell);

    const backdrop = document.createElement('style');
    backdrop.textContent = BACKDROP_CSS;

    const css = document.createElement('style');
    css.textContent = MODAL_CSS;
    view.append(css);

    const page = document.createElement('div');
    page.className = 'page';
    setMarkup(page, `
      <header class="head">
        <div class="head-top">
          <div class="head-title">
            <h1 id="ctx-title"></h1>
            <span class="model-tag" id="ctx-model"></span>
          </div>
          <div class="actions">
            <button type="button" class="icon-btn" id="ctx-refresh"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 7a5 5 0 1 0-1.3 4.4M13 3v4H9"/></svg></button>
            <button type="button" class="icon-btn" id="ctx-close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
          </div>
        </div>
        <div class="hero-row">
          <strong class="hero-pct" id="ctx-hero-pct">—</strong>
          <span class="hero-toks" id="ctx-hero-toks">—</span>
        </div>
        <div class="seg-bar" id="ctx-seg-bar" aria-hidden="true"></div>
      </header>
      <div class="body" id="ctx-body">
        <div class="col" id="ctx-col-left">
          <div class="status-line" id="ctx-loading" hidden></div>
          <div class="breakdown" id="ctx-breakdown" hidden></div>
          <div class="drills" id="ctx-drills" hidden></div>
          <div class="fallback-box" id="ctx-fallback" hidden>
            <div class="fallback-sub" id="ctx-transcript-title" hidden></div>
            <div class="breakdown" id="ctx-transcript-rows" hidden></div>
          </div>
        </div>
        <div class="col">
          <section class="trend-card">
            <div class="section-head">
              <h2 class="section-title" id="ctx-trend-title"></h2>
              <span class="trend-head-right">
                <span class="trend-meta" id="ctx-trend-meta"></span>
                <button type="button" class="trend-reset-btn" id="ctx-trend-reset" hidden></button>
              </span>
            </div>
            <div class="trend-wrap" id="ctx-trend-wrap">
              <div class="trend-readout" id="ctx-trend-readout" hidden></div>
              <div class="trend-empty" id="ctx-trend-empty"></div>
            </div>
            <div class="trend-legend" id="ctx-trend-legend" hidden></div>
            <div class="kpi-grid">
              <div class="kpi"><div class="kpi-label" id="ctx-kpi-sys-label"></div><div class="kpi-value" id="ctx-kpi-sys">—</div></div>
              <div class="kpi"><div class="kpi-label" id="ctx-kpi-msg-label"></div><div class="kpi-value" id="ctx-kpi-msg">—</div></div>
              <div class="kpi"><div class="kpi-label" id="ctx-kpi-peak-label"></div><div class="kpi-value" id="ctx-kpi-peak">—</div></div>
            </div>
          </section>
          <section class="compactions" id="ctx-compactions" hidden>
            <div class="section-head">
              <h2 class="section-title" id="ctx-comp-title"></h2>
            </div>
            <div class="comp-list" id="ctx-comp-list"></div>
          </section>
        </div>
      </div>
    `);
    view.append(page);

    root.append(dialog, backdrop);

    const $ = id => view.getElementById(id);

    // Persistent trend SVG layer within this open session; prevents pointer capture loss on zoom/pan or live updates.
    const svg = svgEl('svg', { class: 'trend-svg', viewBox: `0 0 ${W} ${H}`, role: 'img' });
    svg.hidden = true;
    const clipRect = svgEl('rect', { x: padL, y: padT - 1, width: plotW, height: plotH + 2 });
    const defs = svgEl('defs', {}, [svgEl('clipPath', { id: 'ctx-trend-clip' }, [clipRect])]);
    svg.append(defs);
    for (const [level, color, label] of [[0.9, 'var(--pulse-danger)', '90%'], [0.5, 'var(--pulse-separator)', '50%']]) {
      const y = Math.round(yAt(level) * 10) / 10;
      svg.append(svgEl('line', {
        x1: padL, x2: W - padR, y1: y, y2: y,
        stroke: color, 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: level === 0.9 ? 0.5 : 0.9,
      }));
      const txt = svgEl('text', {
        x: W - padR + 4, y: y + 3, fill: 'var(--pulse-muted)',
        'font-size': 9, 'font-family': 'var(--pulse-font-mono,ui-monospace,monospace)',
      });
      txt.textContent = label;
      svg.append(txt);
    }
    svg.append(svgEl('line', {
      x1: padL, x2: W - padR, y1: padT + plotH, y2: padT + plotH,
      stroke: 'var(--pulse-separator)', 'stroke-width': 1,
    }));
    const clipGroup = svgEl('g', { 'clip-path': 'url(#ctx-trend-clip)' });
    const markerGroup = svgEl('g');
    const cross = svgEl('line', {
      x1: 0, x2: 0, y1: padT, y2: padT + plotH,
      stroke: 'var(--pulse-muted)', 'stroke-width': 1, 'stroke-dasharray': '2 2', visibility: 'hidden',
    });
    const cacheHoverDot = svgEl('circle', {
      cx: 0, cy: 0, r: 3,
      fill: 'var(--ctx-trend-cache)', stroke: 'var(--pulse-background)', 'stroke-width': 1.5, visibility: 'hidden',
    });
    const hoverDot = svgEl('circle', {
      cx: 0, cy: 0, r: 3.4,
      fill: 'var(--pulse-accent)', stroke: 'var(--pulse-background)', 'stroke-width': 1.5, visibility: 'hidden',
    });
    const hit = svgEl('rect', { class: 'trend-hit', x: padL, y: padT, width: plotW, height: plotH, fill: 'transparent' });
    svg.append(clipGroup, markerGroup, cross, cacheHoverDot, hoverDot, hit);
    $('ctx-trend-wrap').append(svg);

    const state = {
      dialog,
      snapshot: null,
      loading: false,
      refreshing: false,
      opener: null,
      lastScrollTop: 0,
      lastConvId: null,
      openDrills: new Set(),
      viewWindow: null,
      customView: false,
      drag: null,
      pendingRender: false,
      chartData: null,
    };

    const isZoomable = d => Boolean(d && d.points.length > 3 && d.fullSpan > d.minSpan);
    const hasLongHistory = d => Boolean(d && d.points.length > DEFAULT_WINDOW_POINTS);
    const defaultViewWindow = d => hasLongHistory(d)
      ? { start: Math.max(0, d.fullSpan - (DEFAULT_WINDOW_POINTS - 1)), end: d.fullSpan }
      : null;
    const visibleRange = d => {
      if (!d || !d.points.length) return { start: 0, end: 0 };
      if (!state.viewWindow || !isZoomable(d)) return { start: 0, end: d.fullSpan };
      const maxSpan = d.fullSpan;
      const span = Math.max(d.minSpan, Math.min(maxSpan, state.viewWindow.end - state.viewWindow.start));
      if (span >= maxSpan - 1e-4) return { start: 0, end: maxSpan };
      const start = Math.max(0, Math.min(maxSpan - span, state.viewWindow.start));
      return { start, end: start + span };
    };

    function hideCrosshair() {
      cross.setAttribute('visibility', 'hidden');
      hoverDot.setAttribute('visibility', 'hidden');
      cacheHoverDot.setAttribute('visibility', 'hidden');
      const readoutEl = $('ctx-trend-readout');
      readoutEl.removeAttribute('data-active');
      readoutEl.textContent = state.chartData?.defaultReadout || '';
    }

    function updateHoverAtClientX(clientX) {
      const d = state.chartData;
      const readoutEl = $('ctx-trend-readout');
      if (!d || !d.points.length) return;
      const rect = svg.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const { start, end } = visibleRange(d);
      const span = Math.max(1e-6, end - start);
      const xAtIdx = idx => d.points.length === 1 ? padL + plotW / 2 : padL + ((idx - start) / span) * plotW;
      const iMin = Math.max(0, Math.floor(start));
      const iMax = Math.min(d.points.length - 1, Math.ceil(end));
      let nearest = iMin, bestDist = Infinity;
      for (let i = iMin; i <= iMax; i++) {
        const px = xAtIdx(i);
        if (px < padL - 0.5 || px > W - padR + 0.5) continue;
        const dist = Math.abs(px - svgX);
        if (dist < bestDist) { bestDist = dist; nearest = i; }
      }
      const px = Math.round(xAtIdx(nearest) * 10) / 10;
      const py = Math.round(yAt(d.ratios[nearest]) * 10) / 10;
      const pt = d.points[nearest];
      const hitRate = d.cacheHits[nearest];
      const turnNum = d.turnMap.get(nearest);

      cross.setAttribute('x1', String(px));
      cross.setAttribute('x2', String(px));
      cross.setAttribute('visibility', 'visible');
      hoverDot.setAttribute('cx', String(px));
      hoverDot.setAttribute('cy', String(py));
      hoverDot.setAttribute('r', turnNum ? '3.8' : '3.4');
      hoverDot.setAttribute('fill', turnNum ? 'var(--pulse-background)' : 'var(--pulse-accent)');
      hoverDot.setAttribute('stroke', turnNum ? 'var(--pulse-accent)' : 'var(--pulse-background)');
      hoverDot.setAttribute('stroke-width', turnNum ? '2' : '1.5');
      hoverDot.setAttribute('visibility', 'visible');
      if (hitRate !== null) {
        cacheHoverDot.setAttribute('cx', String(px));
        cacheHoverDot.setAttribute('cy', String(Math.round(yAt(hitRate) * 10) / 10));
        cacheHoverDot.setAttribute('visibility', 'visible');
      } else {
        cacheHoverDot.setAttribute('visibility', 'hidden');
      }
      const turnPrefix = turnNum ? t('contextTrendTurnTag', { turn: turnNum }) : '';
      readoutEl.setAttribute('data-active', 'true');
      readoutEl.textContent = turnPrefix + (hitRate !== null
        ? t('contextTrendPointWithCache', {
          index: d.baseOffset + nearest + 1,
          used: compact(pt.usedTokens),
          pct: pct1(d.ratios[nearest]),
          cache: pct1(hitRate),
        })
        : t('contextTrendPoint', {
          index: d.baseOffset + nearest + 1,
          used: compact(pt.usedTokens),
          pct: pct1(d.ratios[nearest]),
        }));
    }

    function redrawPlot() {
      const d = state.chartData;
      const metaEl = $('ctx-trend-meta');
      const resetBtn = $('ctx-trend-reset');
      clipGroup.replaceChildren();
      markerGroup.replaceChildren();
      if (!d || !d.points.length) {
        svg.hidden = true;
        resetBtn.hidden = true;
        delete hit.dataset.pan;
        return;
      }
      svg.hidden = false;
      const { points, ratios, cacheHits, turnMap, turnEntries, compactions, totalReq, baseOffset, fullSpan } = d;
      const { start, end } = visibleRange(d);
      const span = Math.max(1e-6, end - start);
      const zoomed = Boolean(state.viewWindow && isZoomable(d) && span < fullSpan - 1e-4);
      if (!zoomed) state.viewWindow = null;

      if (state.drag) hit.dataset.pan = 'grabbing';
      else if (zoomed) hit.dataset.pan = 'grab';
      else delete hit.dataset.pan;

      const atDefaultRecent = Boolean(hasLongHistory(d) && !state.customView && zoomed);
      if (atDefaultRecent) {
        resetBtn.hidden = false;
        resetBtn.textContent = t('contextTrendViewAll');
        metaEl.textContent = t('contextTrendRecentMeta', { win: DEFAULT_WINDOW_POINTS, total: totalReq });
      } else if (hasLongHistory(d) && !zoomed) {
        resetBtn.hidden = false;
        resetBtn.textContent = t('contextTrendResetDefault');
        metaEl.textContent = turnEntries.length
          ? t('contextTrendReqTurns', { n: totalReq, turns: turnEntries.length })
          : t('contextTrendReqCount', { n: totalReq });
      } else if (zoomed) {
        resetBtn.hidden = false;
        resetBtn.textContent = t('contextTrendReset');
        const from = baseOffset + Math.max(0, Math.floor(start)) + 1;
        const to = baseOffset + Math.min(points.length - 1, Math.ceil(end)) + 1;
        metaEl.textContent = t('contextTrendRangeMeta', { from, to, total: totalReq });
      } else {
        resetBtn.hidden = true;
        metaEl.textContent = turnEntries.length
          ? t('contextTrendReqTurns', { n: totalReq, turns: turnEntries.length })
          : t('contextTrendReqCount', { n: totalReq });
      }

      const xAtIdx = idx => points.length === 1 ? padL + plotW / 2 : padL + ((idx - start) / span) * plotW;
      const iMin = Math.max(0, Math.floor(start) - 1);
      const iMax = Math.min(points.length - 1, Math.ceil(end) + 1);
      const visCoords = [];
      for (let i = iMin; i <= iMax; i++) {
        visCoords.push({ i, x: Math.round(xAtIdx(i) * 10) / 10, y: Math.round(yAt(ratios[i]) * 10) / 10 });
      }

      const visCount = Math.max(1, end - start + 1);
      let lastGuideX = -Infinity;
      for (const [pi] of turnEntries) {
        if (pi < start - 0.01 || pi > end + 0.01) continue;
        const cx = Math.round(xAtIdx(pi) * 10) / 10;
        if (cx - lastGuideX < 5) continue;
        lastGuideX = cx;
        clipGroup.append(svgEl('line', {
          x1: cx, x2: cx, y1: padT, y2: padT + plotH,
          stroke: 'var(--pulse-foreground)', 'stroke-width': 0.75,
          'stroke-dasharray': '1.5 2.5', opacity: visCount > 60 ? 0.1 : 0.14,
        }));
      }

      if (points.length === 1) {
        if (!turnMap.has(0)) markerGroup.append(svgEl('circle', { cx: visCoords[0].x, cy: visCoords[0].y, r: 3.5, fill: 'var(--pulse-accent)' }));
      } else if (visCoords.length >= 2) {
        const lineD = 'M' + visCoords.map(c => `${c.x} ${c.y}`).join('L');
        const areaD = `${lineD}L${visCoords.at(-1).x} ${padT + plotH}L${visCoords[0].x} ${padT + plotH}Z`;
        clipGroup.append(
          svgEl('path', { d: areaD, fill: 'color-mix(in srgb,var(--pulse-accent) 14%,transparent)' }),
          svgEl('path', { d: lineD, fill: 'none', stroke: 'var(--pulse-accent)', 'stroke-width': 1.7, 'stroke-linejoin': 'round', 'stroke-linecap': 'butt' }),
        );
        const lastIdx = points.length - 1;
        const lastX = Math.round(xAtIdx(lastIdx) * 10) / 10;
        if (!turnMap.has(lastIdx) && lastX >= padL - 0.5 && lastX <= W - padR + 0.5) {
          markerGroup.append(svgEl('circle', { cx: lastX, cy: Math.round(yAt(ratios[lastIdx]) * 10) / 10, r: 2.8, fill: 'var(--pulse-accent)' }));
        }
      }

      if (d.hasCacheHits) {
        let seg = [];
        let lastCacheIdx = -1;
        const flushSeg = () => {
          if (seg.length === 1) {
            const [sx, sy] = seg[0];
            if (sx >= padL - 0.5 && sx <= W - padR + 0.5) {
              markerGroup.append(svgEl('circle', { cx: sx, cy: sy, r: 2.1, fill: 'var(--ctx-trend-cache)' }));
            }
          } else if (seg.length > 1) {
            clipGroup.append(svgEl('path', {
              d: 'M' + seg.map(c => c.join(' ')).join('L'),
              fill: 'none', stroke: 'var(--ctx-trend-cache)', 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'butt', opacity: 0.92,
            }));
          }
          seg = [];
        };
        for (let i = iMin; i <= iMax; i++) {
          const r = cacheHits[i];
          if (r !== null) seg.push([Math.round(xAtIdx(i) * 10) / 10, Math.round(yAt(r) * 10) / 10]);
          else flushSeg();
        }
        flushSeg();
        for (let i = cacheHits.length - 1; i >= 0; i--) {
          if (cacheHits[i] !== null) { lastCacheIdx = i; break; }
        }
        if (lastCacheIdx >= 0 && points.length > 1) {
          const lcx = Math.round(xAtIdx(lastCacheIdx) * 10) / 10;
          if (lcx >= padL - 0.5 && lcx <= W - padR + 0.5) {
            markerGroup.append(svgEl('circle', { cx: lcx, cy: Math.round(yAt(cacheHits[lastCacheIdx]) * 10) / 10, r: 2.3, fill: 'var(--ctx-trend-cache)' }));
          }
        }
      }

      const turnR = points.length === 1 ? 3.5 : visCount > 90 ? 2.2 : visCount > 45 ? 2.5 : 2.8;
      const turnStrokeW = visCount > 90 ? 1.4 : 1.55;
      for (const [pi, tn] of turnEntries) {
        const cx = Math.round(xAtIdx(pi) * 10) / 10;
        if (cx < padL - 0.5 || cx > W - padR + 0.5) continue;
        markerGroup.append(svgEl('circle', {
          cx, cy: Math.round(yAt(ratios[pi]) * 10) / 10, r: turnR, 'data-turn': tn,
          fill: 'var(--pulse-background)', stroke: 'var(--pulse-accent)', 'stroke-width': turnStrokeW,
        }));
      }

      for (const c of compactions) {
        const idx = Math.max(0, Math.min(points.length - 1, c.pointIndex > 0 ? c.pointIndex - 1 : 0));
        const nextIdx = Math.min(points.length - 1, c.pointIndex);
        const pos = c.pointIndex > 0 && c.pointIndex < points.length ? (idx + nextIdx) / 2 : idx;
        const cx = Math.round(xAtIdx(pos) * 10) / 10;
        if (cx < padL - 0.5 || cx > W - padR + 0.5) continue;
        clipGroup.append(svgEl('line', {
          x1: cx, x2: cx, y1: padT, y2: padT + plotH,
          stroke: 'var(--pulse-warning)', 'stroke-width': 1.2, 'stroke-dasharray': '2.5 2.5', opacity: 0.85,
        }));
        markerGroup.append(svgEl('circle', {
          cx, cy: Math.round(yAt(ratios[idx]) * 10) / 10, r: 3,
          fill: 'var(--pulse-background)', stroke: 'var(--pulse-warning)', 'stroke-width': 1.6,
        }));
      }
    }

    function toggleDefaultOrAll(clientX = null) {
      const d = state.chartData;
      if (!d) return;
      if (!state.customView && hasLongHistory(d)) {
        state.customView = true;
        state.viewWindow = null;
      } else {
        state.customView = false;
        state.viewWindow = defaultViewWindow(d);
      }
      redrawPlot();
      if (clientX !== null) updateHoverAtClientX(clientX);
      else hideCrosshair();
    }

    hit.addEventListener('wheel', event => {
      const d = state.chartData;
      if (!isZoomable(d)) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (horizontal) {
        if (!state.viewWindow) return;
        event.preventDefault();
        event.stopPropagation();
        const { start, end } = visibleRange(d);
        const span = end - start;
        const rect = svg.getBoundingClientRect();
        const pxScale = rect.width > 0 ? rect.width : W;
        const dIdx = (event.deltaX / pxScale) * span;
        const nextStart = Math.max(0, Math.min(d.fullSpan - span, start + dIdx));
        state.customView = true;
        state.viewWindow = { start: nextStart, end: nextStart + span };
        redrawPlot();
        updateHoverAtClientX(event.clientX);
        return;
      }
      if (!state.viewWindow && event.deltaY >= 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = svg.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const svgX = ((event.clientX - rect.left) / rect.width) * W;
      const anchorFrac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
      const { start, end } = visibleRange(d);
      const curSpan = end - start;
      const anchorIdx = start + anchorFrac * curSpan;
      const clampedDelta = Math.max(-120, Math.min(120, event.deltaY));
      const factor = Math.exp(clampedDelta * 0.0022);
      const nextSpan = Math.max(d.minSpan, Math.min(d.fullSpan, curSpan * factor));
      state.customView = true;
      if (nextSpan >= d.fullSpan - 1e-4) {
        state.viewWindow = null;
      } else {
        let nextStart = anchorIdx - anchorFrac * nextSpan;
        let nextEnd = nextStart + nextSpan;
        if (nextStart < 0) { nextEnd -= nextStart; nextStart = 0; }
        if (nextEnd > d.fullSpan) { nextStart -= (nextEnd - d.fullSpan); nextEnd = d.fullSpan; }
        state.viewWindow = { start: Math.max(0, nextStart), end: Math.min(d.fullSpan, nextEnd) };
      }
      redrawPlot();
      updateHoverAtClientX(event.clientX);
    }, { passive: false });

    hit.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const d = state.chartData;
      if (!state.viewWindow || !isZoomable(d)) return;
      const cur = visibleRange(d);
      state.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWindow: { ...cur },
        moved: false,
      };
      try { hit.setPointerCapture?.(event.pointerId); } catch {}
      hit.dataset.pan = 'grabbing';
      hideCrosshair();
    });

    hit.addEventListener('pointermove', event => {
      if (state.drag && event.pointerId === state.drag.pointerId) {
        const d = state.chartData;
        if (!d) return;
        const dxPx = event.clientX - state.drag.startX;
        if (Math.abs(dxPx) > 2) state.drag.moved = true;
        const rect = svg.getBoundingClientRect();
        if (!(rect.width > 0)) return;
        const dxSvg = (dxPx / rect.width) * W;
        const span = state.drag.startWindow.end - state.drag.startWindow.start;
        const dIdx = -(dxSvg / plotW) * span;
        const nextStart = Math.max(0, Math.min(d.fullSpan - span, state.drag.startWindow.start + dIdx));
        state.customView = true;
        state.viewWindow = { start: nextStart, end: nextStart + span };
        redrawPlot();
        return;
      }
      updateHoverAtClientX(event.clientX);
    });

    const endDrag = event => {
      if (!state.drag || event.pointerId !== state.drag.pointerId) return;
      state.drag = null;
      try { if (hit.hasPointerCapture?.(event.pointerId)) hit.releasePointerCapture(event.pointerId); } catch {}
      hit.dataset.pan = state.viewWindow ? 'grab' : '';
      if (state.pendingRender) {
        state.pendingRender = false;
        render();
      }
      if (event.type === 'pointerup') updateHoverAtClientX(event.clientX);
      else hideCrosshair();
    };
    hit.addEventListener('pointerup', endDrag);
    hit.addEventListener('pointercancel', endDrag);
    hit.addEventListener('pointerleave', () => { if (!state.drag) hideCrosshair(); });
    hit.addEventListener('dblclick', event => toggleDefaultOrAll(event.clientX));
    $('ctx-trend-reset').addEventListener('click', () => toggleDefaultOrAll(null));

    function syncTheme() {
      const mode = root.host?.dataset.pulseTheme;
      if (mode === 'light' || mode === 'dark') shell.dataset.pulseTheme = mode;
      else delete shell.dataset.pulseTheme;
    }

    function effectiveContext() {
      const ctx = state.snapshot?.speed?.context || null;
      const comp = state.snapshot?.contextComposition || null;
      const usedTokens = typeof ctx?.usedTokens === 'number' ? ctx.usedTokens
        : typeof comp?.usedTokens === 'number' ? comp.usedTokens : null;
      const maxTokens = typeof ctx?.maxTokens === 'number' && ctx.maxTokens > 0 ? ctx.maxTokens
        : typeof comp?.maxTokens === 'number' && comp.maxTokens > 0 ? comp.maxTokens : null;
      const usedFraction = usedTokens !== null && maxTokens ? usedTokens / maxTokens : null;
      const model = ctx?.model || state.snapshot?.speed?.model || '—';
      return { usedTokens, maxTokens, usedFraction, model };
    }

    function renderSegBar(groups, usedTokens, maxTokens) {
      const bar = $('ctx-seg-bar');
      bar.replaceChildren();
      if (!maxTokens || !(usedTokens >= 0)) return;
      if (Array.isArray(groups) && groups.length) {
        const totalGroups = groups.reduce((s, g) => s + (g.tokens || 0), 0);
        const fillPct = Math.min(100, (usedTokens / maxTokens) * 100);
        const scale = totalGroups > 0 ? fillPct / totalGroups : 0;
        for (const g of groups) {
          if (!(g.tokens > 0)) continue;
          const seg = document.createElement('i');
          seg.style.width = `${Math.max(0.4, g.tokens * scale)}%`;
          seg.style.background = CAT_COLORS[g.id] || CAT_COLORS.other;
          bar.append(seg);
        }
        return;
      }
      const seg = document.createElement('i');
      const ratio = usedTokens / maxTokens;
      seg.style.width = `${Math.min(100, ratio * 100)}%`;
      seg.style.background = ratio >= 0.9 ? 'var(--pulse-danger)' : ratio >= 0.75 ? 'var(--pulse-warning)' : 'var(--pulse-accent)';
      bar.append(seg);
    }

    function renderBreakdown(comp, ctxInfo) {
      const bodyEl = $('ctx-body');
      const colLeft = $('ctx-col-left');
      const loadingEl = $('ctx-loading');
      const breakdownEl = $('ctx-breakdown');
      const drillsEl = $('ctx-drills');
      const fallbackEl = $('ctx-fallback');
      const drillMap = new Map((comp?.drilldowns || []).map(d => [d.id, d]));

      if (state.loading && !comp) {
        colLeft.hidden = false;
        bodyEl.classList.remove('single-col');
        loadingEl.hidden = false;
        loadingEl.textContent = t('loadingComposition');
        breakdownEl.hidden = true;
        drillsEl.hidden = true;
        fallbackEl.hidden = true;
        return;
      }
      loadingEl.hidden = true;

      if (comp?.available && Array.isArray(comp.groups) && comp.groups.length) {
        colLeft.hidden = false;
        bodyEl.classList.remove('single-col');
        fallbackEl.hidden = true;
        breakdownEl.hidden = false;
        breakdownEl.replaceChildren();
        const denom = ctxInfo.maxTokens || comp.maxTokens || comp.usedTokens || comp.groups.reduce((s, g) => s + g.tokens, 0) || 1;
        for (const g of comp.groups) {
          const hasDrill = drillMap.has(g.id) && drillMap.get(g.id).items?.length > 0;
          const row = document.createElement(hasDrill ? 'button' : 'div');
          if (hasDrill) row.type = 'button';
          row.className = `cat-row${hasDrill ? ' is-btn' : ''}`;
          const sw = el('i', 'swatch');
          sw.style.background = CAT_COLORS[g.id] || CAT_COLORS.other;
          row.append(
            sw,
            el('span', 'cat-name', t(CAT_LABEL_KEYS[g.id] || 'catOther')),
            el('span', 'cat-toks', compact(g.tokens)),
            el('span', 'cat-pct', pct1(g.tokens / denom)),
          );
          if (hasDrill) {
            row.addEventListener('click', () => {
              if (state.openDrills.has(g.id)) state.openDrills.delete(g.id);
              else state.openDrills.add(g.id);
              render();
            });
          }
          breakdownEl.append(row);
        }

        const usedForFree = comp.usedTokens ?? ctxInfo.usedTokens;
        const maxForFree = ctxInfo.maxTokens ?? comp.maxTokens;
        if (maxForFree && usedForFree !== null) {
          const freeTokens = Math.max(0, maxForFree - usedForFree);
          breakdownEl.append(el('div', 'divider'));
          const freeRow = el('div', 'cat-row is-muted');
          const sw = el('i', 'swatch');
          sw.style.background = CAT_COLORS.free;
          freeRow.append(
            sw,
            el('span', 'cat-name', t('catFree')),
            el('span', 'cat-toks', compact(freeTokens)),
            el('span', 'cat-pct', pct1(freeTokens / maxForFree)),
          );
          breakdownEl.append(freeRow);
        }

        const drillList = (comp.drilldowns || []).filter(d => Array.isArray(d.items) && d.items.length > 0);
        drillsEl.hidden = !drillList.length;
        drillsEl.replaceChildren();
        for (const d of drillList) {
          const isOpen = state.openDrills.has(d.id);
          const wrap = el('div', 'drill-item');
          const head = el('button', 'drill-head');
          head.type = 'button';
          head.setAttribute('aria-expanded', String(isOpen));
          const left = el('span', 'drill-left');
          const chev = svgEl('svg', { class: 'drill-chev', viewBox: '0 0 12 12', 'aria-hidden': 'true' }, [
            svgEl('path', { d: 'M4.5 2.5 8 6l-3.5 3.5' }),
          ]);
          left.append(chev, el('span', '', t(CAT_LABEL_KEYS[d.id] || 'catOther')));
          const meta = el('span', 'drill-meta');
          meta.append(el('span', '', String(d.count || d.items.length)));
          head.append(left, meta);
          head.addEventListener('click', () => {
            if (state.openDrills.has(d.id)) state.openDrills.delete(d.id);
            else state.openDrills.add(d.id);
            render();
          });
          wrap.append(head);

          const list = el('div', 'drill-list');
          list.hidden = !isOpen;
          for (const item of d.items) {
            const itemRow = el('div', 'drill-row');
            const n = el('span', 'drill-row-name', compactName(item.name));
            n.title = item.name;
            itemRow.append(n, el('span', 'drill-row-toks', compact(item.tokens)));
            list.append(itemRow);
          }
          wrap.append(list);
          drillsEl.append(wrap);
        }
        return;
      }

      breakdownEl.hidden = true;
      drillsEl.hidden = true;
      const tr = state.snapshot?.speed?.transcriptStats;
      const trRows = $('ctx-transcript-rows');
      const trTitle = $('ctx-transcript-title');
      if (tr && ['ready', 'partial'].includes(tr.status) && tr.totalTokens > 0) {
        const parts = [
          ['transcriptUser', tr.userTokens, 'var(--ctx-cat-messages)'],
          ['transcriptAssistant', tr.assistantTokens, 'var(--ctx-cat-prompt)'],
          ['transcriptTool', tr.toolTokens, 'var(--ctx-cat-tools)'],
          ['transcriptSystem', tr.systemTokens, 'var(--ctx-cat-tail)'],
        ].filter(([, v]) => typeof v === 'number' && v > 0);
        if (parts.length) {
          colLeft.hidden = false;
          bodyEl.classList.remove('single-col');
          fallbackEl.hidden = false;
          trTitle.hidden = false;
          trTitle.textContent = t('transcriptTitle');
          trRows.hidden = false;
          trRows.replaceChildren();
          for (const [key, val, color] of parts) {
            const row = el('div', 'cat-row');
            const sw = el('i', 'swatch');
            sw.style.background = color;
            row.append(
              sw,
              el('span', 'cat-name', t(key)),
              el('span', 'cat-toks', compact(val)),
              el('span', 'cat-pct', pct1(val / tr.totalTokens)),
            );
            trRows.append(row);
          }
          return;
        }
      }
      fallbackEl.hidden = true;
      trTitle.hidden = true;
      trRows.hidden = true;
      trRows.replaceChildren();
      colLeft.hidden = true;
      bodyEl.classList.add('single-col');
    }

    function renderTrend(trend, ctxInfo) {
      const emptyEl = $('ctx-trend-empty');
      const metaEl = $('ctx-trend-meta');
      const resetBtn = $('ctx-trend-reset');
      const readoutEl = $('ctx-trend-readout');
      const legendEl = $('ctx-trend-legend');

      const points = Array.isArray(trend?.points) ? trend.points : [];
      const compactions = Array.isArray(trend?.compactions) ? trend.compactions : [];
      const rawCacheHits = Array.isArray(trend?.cacheHits) ? trend.cacheHits : [];
      const cacheHits = points.map((_, i) => {
        const v = rawCacheHits[i];
        return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
      });
      const hasCacheHits = cacheHits.some(v => v !== null);
      const turnMap = new Map();
      for (const item of (Array.isArray(trend?.turns) ? trend.turns : [])) {
        if (!item || typeof item !== 'object') continue;
        if (Number.isInteger(item.pointIndex) && item.pointIndex >= 0 && item.pointIndex < points.length && Number.isInteger(item.turn) && item.turn >= 1) {
          turnMap.set(item.pointIndex, item.turn);
        }
      }
      const turnEntries = [...turnMap.entries()].sort((a, b) => a[0] - b[0]);
      const totalReq = trend?.totalRequests || points.length;
      const baseOffset = Math.max(0, totalReq - points.length);

      if (!points.length) {
        state.chartData = null;
        state.viewWindow = null;
        emptyEl.hidden = false;
        emptyEl.textContent = t('contextTrendEmpty');
        metaEl.textContent = '';
        resetBtn.hidden = true;
        readoutEl.hidden = true;
        readoutEl.removeAttribute('data-active');
        readoutEl.textContent = '';
        legendEl.hidden = true;
        legendEl.replaceChildren();
        redrawPlot();
        return { peakRatio: ctxInfo.usedFraction };
      }

      emptyEl.hidden = true;
      svg.setAttribute('aria-label', t('contextTrendTitle'));
      const defaultReadout = t('contextTrendHoverHint');
      readoutEl.hidden = false;
      readoutEl.removeAttribute('data-active');
      readoutEl.textContent = defaultReadout;

      legendEl.hidden = !hasCacheHits && !compactions.length && !turnEntries.length;
      if (!legendEl.hidden) {
        legendEl.replaceChildren();
        const addItem = (swatchCls, color, label) => {
          const item = el('span', 'trend-legend-item');
          const sw = el('i', swatchCls);
          if (color) sw.style.background = color;
          item.append(sw, el('span', '', label));
          legendEl.append(item);
        };
        addItem('trend-legend-dot', 'var(--pulse-accent)', t('contextTrendLegendContext'));
        if (hasCacheHits) addItem('trend-legend-dot', 'var(--ctx-trend-cache)', t('contextTrendLegendCache'));
        if (turnEntries.length) addItem('trend-legend-ring', '', t('contextTrendLegendTurn'));
        if (compactions.length) addItem('trend-legend-dash', '', t('contextTrendLegendCompact'));
      }

      const fallbackMax = ctxInfo.maxTokens || Math.max(...points.map(p => p.maxTokens || p.usedTokens), 1);
      const ratios = points.map(p => {
        const m = p.maxTokens || fallbackMax;
        return m > 0 ? Math.min(1, p.usedTokens / m) : 0;
      });
      const peakRatio = Math.max(...ratios);
      const fullSpan = Math.max(0, points.length - 1);
      const minSpan = points.length > 3 ? 3 : fullSpan;

      state.chartData = {
        points, ratios, cacheHits, hasCacheHits, turnMap, turnEntries,
        compactions, totalReq, baseOffset, fullSpan, minSpan, defaultReadout,
      };
      if (!state.customView) state.viewWindow = defaultViewWindow(state.chartData);
      redrawPlot();
      return { peakRatio };
    }

    function renderCompactions(trend) {
      const section = $('ctx-compactions');
      const list = $('ctx-comp-list');
      const items = Array.isArray(trend?.compactions) ? trend.compactions : [];
      if (!items.length) {
        section.hidden = true;
        list.replaceChildren();
        return;
      }
      section.hidden = false;
      $('ctx-comp-title').textContent = t('contextCompactionsTitleShort');
      const pointsLen = Array.isArray(trend?.points) ? trend.points.length : 0;
      const baseOffset = Math.max(0, (trend?.totalRequests || pointsLen) - pointsLen);
      list.replaceChildren();
      for (const c of items) {
        const row = el('div', 'comp-row');
        const reqIndex = baseOffset + Math.max(1, c.pointIndex);
        row.append(el('span', 'comp-step', t('compactionStepLabel', { index: reqIndex })));
        const before = c.beforeTokens !== null ? compact(c.beforeTokens) : '—';
        const after = c.afterTokens !== null ? compact(c.afterTokens) : '—';
        row.append(el('span', 'comp-delta', `${before} → ${after}`));
        list.append(row);
      }
    }

    function render() {
      if (!session || disposed) return;
      if (state.drag) {
        state.pendingRender = true;
        return;
      }
      syncTheme();
      dialog.setAttribute('aria-label', t('contextInspectorAria'));
      $('ctx-title').textContent = t('contextInspectorTitle');
      $('ctx-refresh').setAttribute('aria-label', t('refreshStats'));
      $('ctx-refresh').title = t('refreshStats');
      $('ctx-close').setAttribute('aria-label', t('close'));
      $('ctx-close').title = t('close');
      $('ctx-trend-title').textContent = t('contextTrendTitle');
      $('ctx-kpi-sys-label').textContent = t('kpiSystemTools');
      $('ctx-kpi-msg-label').textContent = t('kpiMessages');
      $('ctx-kpi-peak-label').textContent = t('kpiPeak');

      const ctxInfo = effectiveContext();
      const comp = state.snapshot?.contextComposition || null;
      const trend = state.snapshot?.fullContextTrend || state.snapshot?.speed?.contextTrend || null;

      $('ctx-model').textContent = ctxInfo.model;
      $('ctx-hero-pct').textContent = ctxInfo.usedFraction !== null
        ? t('contextUsed', { used: Math.round(ctxInfo.usedFraction * 100) })
        : t('contextUnknown');
      $('ctx-hero-toks').textContent = ctxInfo.usedTokens !== null
        ? t('contextTokens', { used: compact(ctxInfo.usedTokens), max: ctxInfo.maxTokens ? compact(ctxInfo.maxTokens) : '—' })
        : '—';

      renderSegBar(comp?.available ? comp.groups : null, ctxInfo.usedTokens, ctxInfo.maxTokens);
      renderBreakdown(comp, ctxInfo);
      const { peakRatio } = renderTrend(trend, ctxInfo);
      renderCompactions(trend);

      const denom = ctxInfo.maxTokens || comp?.maxTokens || comp?.usedTokens || null;
      if (comp?.available && Array.isArray(comp.groups) && denom > 0) {
        const msgTokens = comp.groups.find(g => g.id === 'chatMessages')?.tokens || 0;
        const sysTokens = comp.groups.filter(g => g.id !== 'chatMessages').reduce((s, g) => s + g.tokens, 0);
        $('ctx-kpi-sys').textContent = pct1(sysTokens / denom);
        $('ctx-kpi-msg').textContent = pct1(msgTokens / denom);
      } else {
        $('ctx-kpi-sys').textContent = '—';
        $('ctx-kpi-msg').textContent = '—';
      }
      $('ctx-kpi-peak').textContent = peakRatio !== null && Number.isFinite(peakRatio) ? pct1(peakRatio) : '—';

      const busy = state.loading || state.refreshing;
      $('ctx-refresh').disabled = busy;
      $('ctx-refresh').setAttribute('aria-busy', String(busy));
    }

    function present() {
      if (dialog.matches(':popover-open')) return;
      dialog.removeAttribute('open');
      dialog.showPopover();
      dialog.setAttribute('open', '');
      $('ctx-close').focus({ preventScroll: true });
    }
    function conceal() {
      if (dialog.matches(':popover-open')) dialog.hidePopover();
      dialog.removeAttribute('open');
    }

    const within = event => event.composedPath().includes(dialog);
    function containFocus(event) {
      if (session === api && dialog.open && !within(event)) $('ctx-close').focus({ preventScroll: true });
    }
    function containKeys(event) {
      if (session !== api || !dialog.open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(true);
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...view.querySelectorAll('button,[tabindex]')].filter(n => n.tabIndex >= 0 && !n.disabled && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
      if (!controls.length) { event.preventDefault(); return; }
      const index = controls.indexOf(view.activeElement);
      if (index < 0 || (event.shiftKey && index === 0) || (!event.shiftKey && index === controls.length - 1)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        (event.shiftKey ? controls.at(-1) : controls[0]).focus({ preventScroll: true });
      }
    }
    function containScroll(event) {
      if (session === api && dialog.open && !within(event)) event.preventDefault();
    }
    function containPointer(event) {
      if (session !== api || !dialog.open) return;
      const r = dialog.getBoundingClientRect();
      const backdropHit = event.composedPath()[0] === dialog;
      if (!within(event) || (backdropHit && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.type === 'click') close(true);
      }
    }

    $('ctx-close').addEventListener('click', () => close(true));
    $('ctx-refresh').addEventListener('click', async () => {
      if (state.refreshing || session !== api || typeof onRefresh !== 'function') return;
      state.refreshing = true;
      render();
      try { await onRefresh(); }
      catch {}
      finally {
        if (session === api) {
          state.refreshing = false;
          render();
        }
      }
    });
    $('ctx-body').addEventListener('scroll', () => { state.lastScrollTop = $('ctx-body').scrollTop; }, { passive: true });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(true); });

    document.addEventListener('focusin', containFocus, true);
    document.addEventListener('keydown', containKeys, true);
    document.addEventListener('wheel', containScroll, { capture: true, passive: false });
    document.addEventListener('touchmove', containScroll, { capture: true, passive: false });
    for (const type of ['pointerdown', 'mousedown', 'click']) document.addEventListener(type, containPointer, true);

    const themeObserver = new MutationObserver(() => {
      if (session === api) syncTheme();
    });
    if (root.host) themeObserver.observe(root.host, { attributes: true, attributeFilter: ['data-pulse-theme', 'style'] });

    function destroy(restoreFocus = false) {
      if (session !== api) return;
      session = null;
      const openerEl = restoreFocus ? state.opener : null;
      const wasOpen = dialog.open;
      themeObserver.disconnect();
      document.removeEventListener('focusin', containFocus, true);
      document.removeEventListener('keydown', containKeys, true);
      document.removeEventListener('wheel', containScroll, true);
      document.removeEventListener('touchmove', containScroll, true);
      for (const type of ['pointerdown', 'mousedown', 'click']) document.removeEventListener(type, containPointer, true);
      conceal();
      clipGroup.replaceChildren();
      markerGroup.replaceChildren();
      state.drag = null;
      state.viewWindow = null;
      state.customView = false;
      state.chartData = null;
      state.snapshot = null;
      state.opener = null;
      state.openDrills.clear();
      dialog.remove();
      backdrop.remove();
      if (openerEl?.isConnected) {
        try { openerEl.focus({ preventScroll: true }); } catch {}
      }
      if (wasOpen) {
        try { onClose?.(); } catch {}
      }
    }

    const api = {
      dialog,
      state,
      render,
      present,
      restore() {
        if (dialog.open && dialog.isConnected && !dialog.matches(':popover-open')) {
          const top = state.lastScrollTop;
          present();
          if (top > 0) $('ctx-body').scrollTop = top;
        }
      },
      destroy,
    };
    session = api;
    return api;
  }

  function close(restoreFocus = true) {
    session?.destroy(Boolean(restoreFocus));
  }

  return {
    open(nextSnapshot, trigger, { loading: isLoading = false } = {}) {
      if (disposed) return;
      const s = session || mountSession();
      const convId = nextSnapshot?.speed?.conversationId ?? null;
      if (s.state.lastConvId !== convId) {
        s.state.viewWindow = null;
        s.state.customView = false;
        s.state.lastConvId = convId;
      }
      s.state.snapshot = nextSnapshot || null;
      s.state.loading = Boolean(isLoading);
      s.state.opener = trigger || null;
      s.state.lastScrollTop = 0;
      s.render();
      s.present();
    },
    update(nextSnapshot, { loading: isLoading } = {}) {
      if (disposed || !session) return;
      const convId = nextSnapshot?.speed?.conversationId ?? null;
      if (session.state.lastConvId !== convId) {
        session.state.viewWindow = null;
        session.state.customView = false;
        session.state.lastConvId = convId;
      }
      session.state.snapshot = nextSnapshot || null;
      if (isLoading !== undefined) session.state.loading = Boolean(isLoading);
      if (session.dialog.open) session.render();
    },
    localize() {
      if (!disposed && session?.dialog.open) session.render();
    },
    restoreModal() {
      if (!disposed && session) session.restore();
    },
    close() {
      close(true);
    },
    dispose() {
      disposed = true;
      close(false);
    },
    get isOpen() { return Boolean(session?.dialog.open); },
  };
};
