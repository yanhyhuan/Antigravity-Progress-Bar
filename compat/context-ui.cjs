// Shared context composition and occupancy trend inspector modal.
// Uses DOM creation and CSP-safe setMarkup only; no raw HTML interpolation.
module.exports = function createContextInspector({ root, language, setMarkup, onRefresh }) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const dialog = document.createElement('dialog');
  dialog.id = 'context-inspector';
  dialog.setAttribute('popover', 'manual');
  dialog.setAttribute('aria-modal', 'true');
  dialog.style.cssText = 'width:min(680px,calc(100vw - 36px));max-width:none;max-height:min(580px,calc(100dvh - 48px));box-sizing:border-box;overflow:hidden;visibility:visible;pointer-events:auto;padding:0;border:1px solid var(--pulse-border);border-radius:14px;background:var(--pulse-background);color:var(--pulse-foreground);box-shadow:0 16px 56px var(--pulse-shadow);';
  const shell = document.createElement('div');
  shell.style.cssText = 'display:flex;flex-direction:column;max-height:inherit;height:100%;';
  const view = shell.attachShadow({ mode: 'open' });
  dialog.append(shell);
  root.append(dialog);

  const backdrop = document.createElement('style');
  backdrop.textContent = '#context-inspector{position:fixed;inset:0;margin:auto}#context-inspector::backdrop{background:rgba(0,0,0,.48);pointer-events:auto}';
  root.append(backdrop);

  const css = document.createElement('style');
  css.textContent = `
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
    }
    :host([data-pulse-theme="light"]){
      --ctx-cat-tools:#c25732;
      --ctx-cat-prompt:#257d63;
      --ctx-cat-mcp:#b07b1c;
      --ctx-cat-tail:color-mix(in srgb,var(--pulse-muted) 74%,transparent);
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
    .section-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
    .section-title{font-size:12px;font-weight:600;color:var(--pulse-foreground);margin:0}
    .trend-readout{font-size:11px;color:var(--pulse-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .trend-wrap{position:relative;border:1px solid var(--pulse-separator);border-radius:9px;background:color-mix(in srgb,var(--pulse-card) 55%,transparent);padding:8px 8px 6px}
    .trend-svg{display:block;width:100%;height:128px;overflow:visible}
    .trend-empty{display:grid;place-items:center;height:128px;color:var(--pulse-muted);font-size:11.5px}
    .trend-empty[hidden]{display:none}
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
            <span class="trend-readout" id="ctx-trend-readout"></span>
          </div>
          <div class="trend-wrap" id="ctx-trend-wrap">
            <div class="trend-empty" id="ctx-trend-empty"></div>
          </div>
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

  const $ = id => view.getElementById(id);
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

  let snapshot = null;
  let loading = false;
  let refreshing = false;
  let opener = null;
  let disposed = false;
  let lastScrollTop = 0;
  const openDrills = new Set();

  function syncTheme() {
    const mode = root.host?.dataset.pulseTheme;
    if (mode === 'light' || mode === 'dark') shell.dataset.pulseTheme = mode;
    else delete shell.dataset.pulseTheme;
  }

  function effectiveContext() {
    const ctx = snapshot?.speed?.context || null;
    const comp = snapshot?.contextComposition || null;
    const usedTokens = typeof ctx?.usedTokens === 'number' ? ctx.usedTokens
      : typeof comp?.usedTokens === 'number' ? comp.usedTokens : null;
    const maxTokens = typeof ctx?.maxTokens === 'number' && ctx.maxTokens > 0 ? ctx.maxTokens
      : typeof comp?.maxTokens === 'number' && comp.maxTokens > 0 ? comp.maxTokens : null;
    const usedFraction = usedTokens !== null && maxTokens ? usedTokens / maxTokens : null;
    const model = ctx?.model || snapshot?.speed?.model || '—';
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

  const compactName = raw => {
    const text = String(raw || '');
    if (text.length > 28 && (text.includes('\\') || text.includes('/'))) {
      const parts = text.split(/[\\/]+/).filter(Boolean);
      if (parts.length >= 2) return parts.slice(-2).join('/');
    }
    return text;
  };

  function renderBreakdown(comp, ctxInfo) {
    const bodyEl = $('ctx-body');
    const colLeft = $('ctx-col-left');
    const loadingEl = $('ctx-loading');
    const breakdownEl = $('ctx-breakdown');
    const drillsEl = $('ctx-drills');
    const fallbackEl = $('ctx-fallback');
    const drillMap = new Map((comp?.drilldowns || []).map(d => [d.id, d]));

    if (loading && !comp) {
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
        const label = t(CAT_LABEL_KEYS[g.id] || 'catOther');
        const nameEl = el('span', 'cat-name', label);
        const toksEl = el('span', 'cat-toks', compact(g.tokens));
        const pctEl = el('span', 'cat-pct', pct1(g.tokens / denom));
        row.append(sw, nameEl, toksEl, pctEl);
        if (hasDrill) {
          row.addEventListener('click', () => {
            if (openDrills.has(g.id)) openDrills.delete(g.id);
            else openDrills.add(g.id);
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
        const isOpen = openDrills.has(d.id);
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
          if (openDrills.has(d.id)) openDrills.delete(d.id);
          else openDrills.add(d.id);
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

    // When host composition is not returned, stay quiet: show recorded text rows
    // only if measured, otherwise collapse cleanly to single-column trend view.
    breakdownEl.hidden = true;
    drillsEl.hidden = true;
    const tr = snapshot?.speed?.transcriptStats;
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
    const wrap = $('ctx-trend-wrap');
    const emptyEl = $('ctx-trend-empty');
    const readoutEl = $('ctx-trend-readout');
    const existingSvg = wrap.querySelector('svg.trend-svg');
    if (existingSvg) existingSvg.remove();

    const points = Array.isArray(trend?.points) ? trend.points : [];
    const compactions = Array.isArray(trend?.compactions) ? trend.compactions : [];
    const totalReq = trend?.totalRequests || points.length;
    const baseOffset = Math.max(0, totalReq - points.length);
    const defaultReadout = points.length ? t('contextTrendReqCount', { n: totalReq }) : '';
    readoutEl.textContent = defaultReadout;

    if (!points.length) {
      emptyEl.hidden = false;
      emptyEl.textContent = t('contextTrendEmpty');
      return { peakRatio: ctxInfo.usedFraction };
    }
    emptyEl.hidden = true;

    const fallbackMax = ctxInfo.maxTokens || Math.max(...points.map(p => p.maxTokens || p.usedTokens), 1);
    const ratios = points.map(p => {
      const m = p.maxTokens || fallbackMax;
      return m > 0 ? Math.min(1, p.usedTokens / m) : 0;
    });
    const peakRatio = Math.max(...ratios);

    const W = 300, H = 128, padL = 6, padR = 26, padT = 10, padB = 12;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xAt = i => points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
    const yAt = ratio => padT + plotH * (1 - Math.max(0, Math.min(1, ratio)));

    const svg = svgEl('svg', { class: 'trend-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': t('contextTrendTitle') });

    // Reference lines: 90% danger & 50% subtle
    for (const [level, color, label] of [[0.9, 'var(--pulse-danger)', '90%'], [0.5, 'var(--pulse-separator)', '50%']]) {
      const y = Math.round(yAt(level) * 10) / 10;
      svg.append(svgEl('line', {
        x1: padL, x2: W - padR, y1: y, y2: y,
        stroke: color, 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: level === 0.9 ? 0.55 : 0.9,
      }));
      const txt = svgEl('text', {
        x: W - padR + 4, y: y + 3, fill: 'var(--pulse-muted)',
        'font-size': 9, 'font-family': 'var(--pulse-font-mono,ui-monospace,monospace)',
      });
      txt.textContent = label;
      svg.append(txt);
    }

    // Baseline
    svg.append(svgEl('line', {
      x1: padL, x2: W - padR, y1: padT + plotH, y2: padT + plotH,
      stroke: 'var(--pulse-separator)', 'stroke-width': 1,
    }));

    const coords = ratios.map((r, i) => [Math.round(xAt(i) * 10) / 10, Math.round(yAt(r) * 10) / 10]);
    if (coords.length === 1) {
      svg.append(svgEl('circle', { cx: coords[0][0], cy: coords[0][1], r: 3.5, fill: 'var(--pulse-accent)' }));
    } else {
      const lineD = 'M' + coords.map(c => c.join(' ')).join('L');
      const areaD = `${lineD}L${coords.at(-1)[0]} ${padT + plotH}L${coords[0][0]} ${padT + plotH}Z`;
      svg.append(svgEl('path', { d: areaD, fill: 'color-mix(in srgb,var(--pulse-accent) 14%,transparent)' }));
      svg.append(svgEl('path', { d: lineD, fill: 'none', stroke: 'var(--pulse-accent)', 'stroke-width': 1.7, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      const end = coords.at(-1);
      svg.append(svgEl('circle', { cx: end[0], cy: end[1], r: 2.8, fill: 'var(--pulse-accent)' }));
    }

    // Amber compaction markers
    for (const c of compactions) {
      const idx = Math.max(0, Math.min(coords.length - 1, c.pointIndex > 0 ? c.pointIndex - 1 : 0));
      const nextIdx = Math.min(coords.length - 1, c.pointIndex);
      const cx = c.pointIndex > 0 && c.pointIndex < coords.length
        ? (coords[idx][0] + coords[nextIdx][0]) / 2
        : coords[idx][0];
      svg.append(svgEl('line', {
        x1: cx, x2: cx, y1: padT, y2: padT + plotH,
        stroke: 'var(--pulse-warning)', 'stroke-width': 1.2, 'stroke-dasharray': '2.5 2.5', opacity: 0.85,
      }));
      svg.append(svgEl('circle', {
        cx, cy: coords[idx][1], r: 3,
        fill: 'var(--pulse-background)', stroke: 'var(--pulse-warning)', 'stroke-width': 1.6,
      }));
    }

    // Hover crosshair & active dot
    const cross = svgEl('line', {
      x1: 0, x2: 0, y1: padT, y2: padT + plotH,
      stroke: 'var(--pulse-muted)', 'stroke-width': 1, 'stroke-dasharray': '2 2', visibility: 'hidden',
    });
    const hoverDot = svgEl('circle', {
      cx: 0, cy: 0, r: 3.4,
      fill: 'var(--pulse-accent)', stroke: 'var(--pulse-background)', 'stroke-width': 1.5, visibility: 'hidden',
    });
    svg.append(cross, hoverDot);

    const hit = svgEl('rect', { x: padL, y: padT, width: plotW, height: plotH, fill: 'transparent' });
    hit.addEventListener('pointermove', event => {
      const rect = svg.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const svgX = ((event.clientX - rect.left) / rect.width) * W;
      let nearest = 0, bestDist = Infinity;
      for (let i = 0; i < coords.length; i++) {
        const d = Math.abs(coords[i][0] - svgX);
        if (d < bestDist) { bestDist = d; nearest = i; }
      }
      const [px, py] = coords[nearest];
      cross.setAttribute('x1', String(px));
      cross.setAttribute('x2', String(px));
      cross.setAttribute('visibility', 'visible');
      hoverDot.setAttribute('cx', String(px));
      hoverDot.setAttribute('cy', String(py));
      hoverDot.setAttribute('visibility', 'visible');
      const pt = points[nearest];
      readoutEl.textContent = t('contextTrendPoint', {
        index: baseOffset + nearest + 1,
        used: compact(pt.usedTokens),
        pct: pct1(ratios[nearest]),
      });
    });
    hit.addEventListener('pointerleave', () => {
      cross.setAttribute('visibility', 'hidden');
      hoverDot.setAttribute('visibility', 'hidden');
      readoutEl.textContent = defaultReadout;
    });
    svg.append(hit);
    wrap.append(svg);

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
    if (disposed) return;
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
    const comp = snapshot?.contextComposition || null;
    const trend = snapshot?.speed?.contextTrend || null;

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

    // 3-cell KPI strip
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

    const busy = loading || refreshing;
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
  function close() {
    conceal();
    opener?.focus({ preventScroll: true });
  }

  $('ctx-close').addEventListener('click', close);
  $('ctx-refresh').addEventListener('click', async () => {
    if (refreshing || disposed || typeof onRefresh !== 'function') return;
    refreshing = true;
    render();
    try { await onRefresh(); }
    catch {}
    finally {
      refreshing = false;
      if (!disposed) render();
    }
  });
  $('ctx-body').addEventListener('scroll', () => { lastScrollTop = $('ctx-body').scrollTop; }, { passive: true });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });

  const within = event => event.composedPath().includes(dialog);
  function containFocus(event) {
    if (!disposed && dialog.open && !within(event)) $('ctx-close').focus({ preventScroll: true });
  }
  function containKeys(event) {
    if (disposed || !dialog.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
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
    if (!disposed && dialog.open && !within(event)) event.preventDefault();
  }
  function containPointer(event) {
    if (disposed || !dialog.open) return;
    const r = dialog.getBoundingClientRect();
    const backdropHit = event.composedPath()[0] === dialog;
    if (!within(event) || (backdropHit && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'click') close();
    }
  }
  document.addEventListener('focusin', containFocus, true);
  document.addEventListener('keydown', containKeys, true);
  document.addEventListener('wheel', containScroll, { capture: true, passive: false });
  document.addEventListener('touchmove', containScroll, { capture: true, passive: false });
  for (const type of ['pointerdown', 'mousedown', 'click']) document.addEventListener(type, containPointer, true);

  const themeObserver = new MutationObserver(() => {
    if (!disposed) syncTheme();
  });
  if (root.host) themeObserver.observe(root.host, { attributes: true, attributeFilter: ['data-pulse-theme', 'style'] });

  return {
    open(nextSnapshot, trigger, { loading: isLoading = false } = {}) {
      if (disposed) return;
      snapshot = nextSnapshot || null;
      loading = Boolean(isLoading);
      opener = trigger || null;
      lastScrollTop = 0;
      $('ctx-body').scrollTop = 0;
      render();
      present();
    },
    update(nextSnapshot, { loading: isLoading } = {}) {
      if (disposed) return;
      snapshot = nextSnapshot || null;
      if (isLoading !== undefined) loading = Boolean(isLoading);
      if (dialog.open) render();
    },
    localize() {
      if (!disposed && dialog.open) render();
    },
    restoreModal() {
      if (!disposed && dialog.open && dialog.isConnected && !dialog.matches(':popover-open')) {
        const top = lastScrollTop;
        present();
        if (top > 0) $('ctx-body').scrollTop = top;
      }
    },
    close,
    dispose() {
      disposed = true;
      themeObserver.disconnect();
      document.removeEventListener('focusin', containFocus, true);
      document.removeEventListener('keydown', containKeys, true);
      document.removeEventListener('wheel', containScroll, true);
      document.removeEventListener('touchmove', containScroll, true);
      for (const type of ['pointerdown', 'mousedown', 'click']) document.removeEventListener(type, containPointer, true);
      conceal();
      dialog.remove();
      backdrop.remove();
    },
    get isOpen() { return dialog.open; },
  };
};
