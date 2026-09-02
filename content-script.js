(() => {
  const HOST_ID = "explain-five-host";
  const MAX_SELECTION_LENGTH = 1200;
  const VIEWPORT_MARGIN = 16;
  const PANEL_WIDTH = 380;
  const PANEL_HEIGHT = 320;

  const state = {
    mode: "hidden",
    selectionText: "",
    rect: null,
    loading: false,
    explanation: null,
    error: ""
  };

  let host = null;
  let shadowRoot = null;
  let layer = null;
  let positionFrame = 0;
  let refreshTimer = 0;

  init();

  function init() {
    ensureHost();

    document.addEventListener("mouseup", handleSelectionIntent, true);
    document.addEventListener("keyup", handleSelectionIntent, true);
    document.addEventListener("selectionchange", handleSelectionChange, true);
    document.addEventListener("mousedown", handleDocumentMouseDown, true);
    document.addEventListener("keydown", handleDocumentKeyDown, true);
    window.addEventListener("resize", scheduleRefresh, true);
    window.addEventListener("scroll", scheduleRefresh, true);
  }

  function ensureHost() {
    if (host) {
      return;
    }

    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.pointerEvents = "none";

    shadowRoot = host.attachShadow({ mode: "open" });

    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = chrome.runtime.getURL("bubble.css");
    shadowRoot.appendChild(style);

    layer = document.createElement("div");
    layer.className = "ef-layer";
    layer.addEventListener("click", handleLayerClick);
    shadowRoot.appendChild(layer);

    document.documentElement.appendChild(host);
  }

  function handleSelectionIntent(event) {
    if (event.type === "keyup" && !isSelectionKey(event)) {
      return;
    }

    scheduleRefresh();
  }

  function handleSelectionChange() {
    if (state.loading) {
      return;
    }

    if (state.mode !== "launcher") {
      return;
    }

    const snapshot = getSelectionSnapshot();

    if (!snapshot) {
      console.debug('[explain-five] handleSelectionChange: selection cleared, calling hideBubble');
      hideBubble();
    }
  }

  function scheduleRefresh() {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      const snapshot = getSelectionSnapshot();

      if (!snapshot) {
        if (!state.loading) {
          hideBubble();
        }

        return;
      }

      if(state.loading) {
        return;
      }
      
      state.mode = "launcher";
      state.selectionText = snapshot.text;
      state.rect = snapshot.rect;
      state.loading = false;
      state.error = "";
      state.explanation = null;
      render();
    }, 40);
  }

  function getSelectionSnapshot() {
    const selection = window.getSelection();

    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return null;
    }

    const text = normalizeText(selection.toString()).slice(0, MAX_SELECTION_LENGTH);

    if (!text) {
      return null;
    }

    const range = selection.getRangeAt(0).cloneRange();
    const rect = getRangeRect(range);

    if (!rect) {
      return null;
    }

    return { text, rect };
  }

  function getRangeRect(range) {
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0);
    const rect = rects[0] || range.getBoundingClientRect();

    if (!rect || (rect.width === 0 && rect.height === 0)) {
      return null;
    }

    return {
      top: rect.top,
      left: rect.left,
      bottom: rect.bottom,
      right: rect.right,
      width: rect.width,
      height: rect.height
    };
  }

  function handleDocumentMouseDown(event) {
    if (event.composedPath().includes(host)) {
      return;
    }

    if (state.loading) {
      return;
    }

    if (state.mode !== "launcher") {
      return;
    }

    console.debug('[explain-five] handleDocumentMouseDown: outside bubble, calling hideBubble');
    hideBubble();
  }

  function handleDocumentKeyDown(event) {
    if (event.key === "Escape") {
      clearSelection();
      hideBubble();
    }
  }

  function handleLayerClick(event) {
    const target = event.target;

    if (!(target instanceof HTMLElement)) {
      return;
    }

    // Use closest() to find the actionable element, supporting nested targets
    const actionElement = target.closest('[data-action]');
    if (!actionElement || !(actionElement instanceof HTMLElement)) {
      console.debug('[explain-five] click missed actionable element', { target, actionElement });
      return;
    }

    // Stop the click from bubbling to handleDocumentMouseDown
    event.stopPropagation();

    const action = actionElement.dataset.action;
    console.debug('[explain-five] handleLayerClick action:', action);

    if (action === "explain") {
      requestExplanation();
      return;
    }

    if (action === "dismiss") {
      clearSelection();
      hideBubble();
    }
  }

  function clearSelection() {
    const selection = window.getSelection();

    if (!selection) {
      return;
    }

    if (selection.rangeCount > 0) {
      selection.removeAllRanges();
    } else if (typeof selection.empty === "function") {
      selection.empty();
    }
  }

  async function requestExplanation() {
    if (!state.selectionText || state.loading) {
      return;
    }

    state.mode = "panel";
    state.loading = true;
    state.error = "";
    state.explanation = null;
    render();

    try {
      console.debug('[explain-five] sending EXPLAIN_SELECTION message', { text: state.selectionText.slice(0, 50) });
      const response = await chrome.runtime.sendMessage({
        type: "EXPLAIN_SELECTION",
        text: state.selectionText,
        pageUrl: window.location.href
      });
      console.debug('[explain-five] received response', response);

      if (!response || !response.ok) {
        throw new Error(response && response.error ? response.error : "The proxy could not explain the selected text.");
      }

      state.loading = false;
      state.explanation = response.data;
      state.error = "";
      state.mode = "explanation";
      render();
    } catch (error) {
      state.loading = false;
      state.error = error instanceof Error ? error.message : "Something went wrong while explaining the text.";
      render();
    }
  }

  function hideBubble() {
    state.mode = "hidden";
    state.selectionText = "";
    state.rect = null;
    state.loading = false;
    state.explanation = null;
    state.error = "";
    clearSelection();
    render();
  }

  function render() {
    console.debug('[explain-five] render() called', { mode: state.mode, hasExplanation: !!state.explanation, error: state.error });
    
    if (state.mode === "hidden") {
      layer.innerHTML = "";
      return;
    }

    const position = getBubblePosition(state.rect);

    if (state.mode === "launcher") {
      const html = `
        <div class="ef-shell ef-shell--trigger" style="left:${position.left}px; top:${position.top}px;">
          <button class="ef-trigger" type="button" data-action="explain" aria-label="Explain selected text">
            <span class="ef-trigger-icon" aria-hidden="true">💡</span>
          </button>
        </div>
      `;

      layer.innerHTML = html;
      return;
    }

    const body = renderBody();

    const html = `
      <div class="ef-shell" style="left:${position.left}px; top:${position.top}px;">
        <div class="ef-card ${state.mode === "panel" ? "ef-card--open" : ""}">
          ${renderHeader()}
          ${body}
        </div>
      </div>
    `;
    
    layer.innerHTML = html;
  }

  function renderHeader() {
    return `
      <div class="ef-header">
        <div>
          <div class="ef-kicker">Explain like I'm 5</div>
          <div class="ef-title">Turn hard text into something simple</div>
        </div>
        <button class="ef-icon-button" data-action="dismiss" aria-label="Close explanation">×</button>
      </div>
    `;
  }

  function renderBody() {
    console.debug({ selectionText: state.selectionText.slice(0, 50) });
    if (state.mode === "launcher") {
      console.debug('[explain-five] launcher');
      return `
        <div class="ef-launcher">
          <p class="ef-snippet">${escapeHtml(truncate(state.selectionText, 160))}</p>
          <button class="ef-primary-button" data-action="explain">Explain it simply</button>
        </div>
      `;
    }

    if (state.loading) {
      console.debug('[explain-five] loading');
      return `
        <div class="ef-panel-content">
          <div class="ef-loading">
            <span class="ef-spinner" aria-hidden="true"></span>
            <p>Creating a simpler version, examples, and tricky-word notes.</p>
          </div>
        </div>
      `;
    }

    if (state.error) {
      console.debug('[explain-five] error', { error: state.error });
      return `
        <div class="ef-panel-content">
          <div class="ef-error">${escapeHtml(state.error)}</div>
          <button class="ef-secondary-button" data-action="explain">Try again</button>
        </div>
      `;
    }

    if (!state.explanation) {
      console.debug('[explain-five] no explanation');
      return `
        <div class="ef-panel-content">
          <p class="ef-snippet">${escapeHtml(truncate(state.selectionText, 160))}</p>
          <button class="ef-primary-button" data-action="explain">Explain it simply</button>
        </div>
      `;
    }

    return `
      <div class="ef-panel-content">
        <section class="ef-section">
          <h3>Simple version</h3>
          <p>${escapeHtml(state.explanation.simplifiedText)}</p>
        </section>
        ${renderExamples()}
        ${renderWords()}
      </div>
    `;
  }

  function renderExamples() {
    const examples = Array.isArray(state.explanation.examples) ? state.explanation.examples : [];

    if (!examples.length) {
      return "";
    }

    return `
      <section class="ef-section">
        <h3>Examples</h3>
        <ul class="ef-list">
          ${examples.map((example) => `<li>${escapeHtml(example)}</li>`).join("")}
        </ul>
      </section>
    `;
  }

  function renderWords() {
    const words = Array.isArray(state.explanation.difficultWords) ? state.explanation.difficultWords : [];

    if (!words.length) {
      return "";
    }

    return `
      <section class="ef-section">
        <h3>Difficult words</h3>
        <div class="ef-word-grid">
          ${words
            .map(
              (item) => `
                <article class="ef-word-card">
                  <strong>${escapeHtml(item.word)}</strong>
                  <p>${escapeHtml(item.meaning)}</p>
                </article>
              `
            )
            .join("")}
        </div>
      </section>
    `;
  }

  function getBubblePosition(rect) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    if (!rect) {
      return {
        left: VIEWPORT_MARGIN,
        top: VIEWPORT_MARGIN
      };
    }

    if (state.mode === "launcher") {
      const preferredLeft = rect.right - 18;
      const left = clamp(preferredLeft, VIEWPORT_MARGIN, viewportWidth - 56);
      const preferredTop = rect.top - 44;
      const top = clamp(preferredTop, VIEWPORT_MARGIN, viewportHeight - 56);

      return { left, top };
    }

    const preferredLeft = rect.left + rect.width / 2 - PANEL_WIDTH / 2;
    const left = clamp(preferredLeft, VIEWPORT_MARGIN, viewportWidth - PANEL_WIDTH - VIEWPORT_MARGIN);

    const preferredTop = rect.bottom + 12;
    const fallbackTop = rect.top - PANEL_HEIGHT - 12;
    const top = preferredTop + PANEL_HEIGHT <= viewportHeight - VIEWPORT_MARGIN ? preferredTop : Math.max(VIEWPORT_MARGIN, fallbackTop);

    return {
      left: clamp(left, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, viewportWidth - PANEL_WIDTH - VIEWPORT_MARGIN)),
      top
    };
  }

  function normalizeText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function truncate(value, limit) {
    if (value.length <= limit) {
      return value;
    }

    return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
  }

  function escapeHtml(value) {
    return normalizeText(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function isSelectionKey(event) {
    return event.key === "Shift" || event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Enter";
  }
})();