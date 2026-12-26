/**
 * Upwork Shield — Content Script
 * Handles Upwork SPA navigation, resilient job/client extraction, and uws- UI card injection.
 */

(() => {
  if (window.__UPWORK_SHIELD_LOADED__) return;
  window.__UPWORK_SHIELD_LOADED__ = true;

  const CARD_ID = "uws-shield-card";
  const NOT_VISIBLE = "Not visible";

  let currentJobKey = null;
  let lastUrl = location.href;
  let scanTimer = null;

  /* -------------------------------------------------------------------------- */
  /*  Utilities                                                                 */
  /* -------------------------------------------------------------------------- */

  function cleanText(str) {
    if (!str) return "";
    return String(str).replace(/\s+/g, " ").trim();
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isVisibleElement(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 120 && rect.height > 120;
  }

  function sendMessage(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            resolve({
              ok: false,
              error: {
                code: "RUNTIME_ERROR",
                message: "插件后台通信中断，请刷新当前 Upwork 页面后重试。"
              }
            });
            return;
          }
          resolve(response || { ok: false, error: { code: "EMPTY", message: "未收到后台响应。" } });
        });
      } catch {
        resolve({
          ok: false,
          error: {
            code: "CONTEXT_INVALIDATED",
            message: "插件已更新或重新加载，请刷新当前页面。"
          }
        });
      }
    });
  }

  /* -------------------------------------------------------------------------- */
  /*  Active Job View Detection (Full Page + Slide-over Drawer)                 */
  /* -------------------------------------------------------------------------- */

  function isJobDetailUrl(url) {
    return /upwork\.com\/(jobs\/|nx\/search\/jobs\/details\/|freelance-jobs\/apply\/|ab\/proposals\/job\/)/i.test(
      url
    );
  }

  /**
   * Detect Cloudflare challenges, 403 block pages, or Upwork Access Denied / unavailable job views.
   */
  function isBlockedOrErrorContainer(container) {
    const docTitle = document.title || "";
    if (/attention required|just a moment|请稍候|cloudflare|access denied/i.test(docTitle)) {
      return true;
    }

    if (
      document.querySelector(
        '#cf-wrapper, #challenge-running, #challenge-form, iframe[src*="challenges.cloudflare.com"]'
      )
    ) {
      return true;
    }

    if (!container) return false;
    const text = container.innerText || "";
    if (
      /sorry,\s*you have been blocked|attention required!\s*\|\s*cloudflare|this job is private and can only be viewed|this job is no longer available|we couldn['’]t find that job/i.test(
        text
      )
    ) {
      return true;
    }

    const heading = container.querySelector("h1, h2");
    if (heading && /^(access denied|sorry, you have been blocked|page not found|404)$/i.test(cleanText(heading.textContent))) {
      return true;
    }

    return false;
  }

  /**
   * Verify that a container actually holds rendered Upwork job-detail content.
   */
  function hasRealJobContent(container) {
    if (!container) return false;
    if (
      container.querySelector(
        '[data-test="Description"], [data-test="job-description-text"], [data-test="about-client-container"], [data-test="job-details-title"], [data-test="client-info"]'
      )
    ) {
      return true;
    }

    const text = container.innerText || "";
    return (
      text.length > 150 &&
      /About the client|Activity on this job|Skills and Expertise|Send a proposal|Apply now|Submit a Proposal|Required Connects/i.test(
        text
      )
    );
  }

  /**
   * Find the active slide-over job drawer if one is currently open.
   * Returns { el, blocked } so an Access Denied modal stops fallback injection onto the background page.
   */
  function findActiveDrawer() {
    const drawerSelectors = [
      '[data-test="job-details-slider"]',
      '[data-test="slider"]',
      '[role="dialog"]',
      ".air3-slider",
      ".up-slider"
    ];

    for (const sel of drawerSelectors) {
      const candidates = Array.from(document.querySelectorAll(sel)).filter(isVisibleElement);
      for (const el of candidates) {
        if (isBlockedOrErrorContainer(el)) {
          return { el, blocked: true };
        }
        if (hasRealJobContent(el)) {
          return { el, blocked: false };
        }
      }
    }
    return null;
  }

  /**
   * Determine the active job container root, or null if not viewing a valid job.
   */
  function getActiveJobRoot() {
    if (isBlockedOrErrorContainer(document.body)) {
      return null;
    }

    const drawer = findActiveDrawer();
    if (drawer) {
      if (drawer.blocked) return null;
      return { root: drawer.el, isDrawer: true };
    }

    // Search-page slider URLs render job details inside a modal/drawer; don't inject into the background list
    if (/upwork\.com\/nx\/search\/jobs\/details\//i.test(location.href)) {
      return null;
    }

    if (isJobDetailUrl(location.href)) {
      const main =
        document.querySelector('[data-test="job-details-page"]') ||
        document.querySelector("main");
      if (main && !isBlockedOrErrorContainer(main) && hasRealJobContent(main)) {
        return { root: main, isDrawer: false };
      }
    }

    return null;
  }

  /* -------------------------------------------------------------------------- */
  /*  Resilient Upwork Data Extraction (Semantic Selectors + Regex Fallbacks)   */
  /* -------------------------------------------------------------------------- */

  function queryFirstText(root, selectors) {
    for (const sel of selectors) {
      try {
        const el = root.querySelector(sel);
        if (el && !el.closest(`#${CARD_ID}`)) {
          const t = cleanText(el.innerText || el.textContent);
          if (t) return t;
        }
      } catch {
        // Ignore invalid selector
      }
    }
    return "";
  }

  /**
   * Locate the "About the client" container inside the active job view.
   */
  function findClientSection(root) {
    const directSelectors = [
      '[data-test="about-client-container"]',
      '[data-test="client-info"]',
      '[data-test="AboutClient"]',
      'aside'
    ];

    for (const sel of directSelectors) {
      const el = root.querySelector(sel);
      if (el && /About the client|Payment|hire rate|total spent|jobs? posted/i.test(el.innerText || "")) {
        return el;
      }
    }

    // Fallback: locate heading containing "About the client" and walk up to its section
    const headings = root.querySelectorAll("h2, h3, h4, h5, strong");
    for (const h of headings) {
      if (/about the client/i.test(h.textContent || "")) {
        const section = h.closest("section, aside, div");
        if (section && (section.innerText || "").length > 40) {
          return section;
        }
      }
    }

    return root;
  }

  /**
   * Extract structured job & client fields with graceful "Not visible" fallbacks.
   */
  function extractJobData(root) {
    const cloneCleanText = (el) => {
      if (!el) return "";
      // Exclude our own injected card from text scanning
      const card = el.querySelector(`#${CARD_ID}`);
      const raw = el.innerText || "";
      if (!card) return raw;
      const cardText = card.innerText || "";
      return cardText ? raw.replace(cardText, "") : raw;
    };

    const fullText = cloneCleanText(root);
    const clientSection = findClientSection(root);
    const clientText = cloneCleanText(clientSection);

    // 1. Job Title
    let title = queryFirstText(root, [
      '[data-test="job-details-title"]',
      '[data-test="JobTileTitle"]',
      "header h1",
      "header h2",
      "header h4",
      "h1",
      "h4"
    ]);
    if (!title || /^about the client$/i.test(title)) {
      title = NOT_VISIBLE;
    }

    // 2. Job Description
    let description = queryFirstText(root, [
      '[data-test="Description"]',
      '[data-test="job-description-text"]',
      '[data-test="description"]',
      ".job-description"
    ]);
    if (!description) {
      // Fallback: pick the longest meaningful <p> or <section> block
      const blocks = Array.from(root.querySelectorAll("section, [data-test*='desc'], p"))
        .filter((el) => !el.closest(`#${CARD_ID}`))
        .map((el) => cleanText(el.innerText))
        .filter((t) => t.length > 80 && !/About the client/i.test(t.slice(0, 40)));
      blocks.sort((a, b) => b.length - a.length);
      description = blocks[0] || NOT_VISIBLE;
    }

    // 3. Budget Type & Amount
    let budgetType = NOT_VISIBLE;
    let budgetAmount = NOT_VISIBLE;

    const hourlyRangeMatch = fullText.match(
      /(\$[\d,.]+(?:\s*[-–]\s*\$[\d,.]+)?\s*(?:\/\s*hr|per\s*hour)?)\s*(?:\n|\s)*Hourly/i
    ) || fullText.match(
      /Hourly[:\s]*(\$[\d,.]+(?:\s*[-–]\s*\$[\d,.]+)?(?:\s*\/\s*hr)?)/i
    );

    const fixedMatch = fullText.match(
      /(\$[\d,.]+(?:\.\d{2})?)\s*(?:\n|\s)*Fixed[- ]price/i
    ) || fullText.match(
      /Fixed[- ]price[\s\S]{0,40}?(\$[\d,.]+(?:\.\d{2})?)/i
    );

    if (hourlyRangeMatch) {
      budgetType = "Hourly";
      budgetAmount = cleanText(hourlyRangeMatch[1]);
    } else if (fixedMatch) {
      budgetType = "Fixed-price";
      budgetAmount = cleanText(fixedMatch[1]);
    } else {
      if (/\bHourly\b/i.test(fullText)) budgetType = "Hourly";
      else if (/\bFixed[- ]price\b/i.test(fullText)) budgetType = "Fixed-price";

      const rawBudget = queryFirstText(root, [
        '[data-test="budget"]',
        '[data-test="hourly-rate"]',
        '[data-test="is-fixed-price"]'
      ]);
      if (rawBudget) budgetAmount = rawBudget;
    }

    // 4. Connects Required
    let connects = NOT_VISIBLE;
    const connectsMatch =
      fullText.match(/(?:Required\s+Connects|Send\s+a\s+proposal\s+for)[^0-9\n]{0,25}(\d+)\s*Connects?/i) ||
      fullText.match(/\b(\d+)\s+Connects\b/i);
    if (connectsMatch) {
      connects = `${connectsMatch[1]} Connects`;
    }

    // 5. Client History
    let paymentVerified = NOT_VISIBLE;
    if (/Payment\s+method\s+verified/i.test(clientText) || /Payment\s+verified/i.test(clientText)) {
      paymentVerified = "Verified";
    } else if (
      /Payment\s+method\s+not\s+verified/i.test(clientText) ||
      /Payment\s+unverified/i.test(clientText)
    ) {
      paymentVerified = "Unverified";
    }

    let rating = NOT_VISIBLE;
    const ratingMatch =
      clientText.match(/Rating\s+is\s+(\d(?:\.\d{1,2})?)\s+out\s+of\s+5/i) ||
      clientText.match(/(\d\.\d{1,2})\s*(?:of\s*5|stars?)/i) ||
      clientText.match(/\b([0-5]\.\d{1,2})\b(?=\s*(?:of\s*5|\(\d+\s*reviews?\)|\d+\s*reviews?))/i);
    if (ratingMatch) {
      rating = `${ratingMatch[1]} / 5`;
    } else {
      const ratingElText = queryFirstText(clientSection, ['[data-test="buyer-rating"]']);
      const elMatch = ratingElText.match(/([0-5](?:\.\d{1,2})?)/);
      if (elMatch) rating = `${elMatch[1]} / 5`;
    }

    let reviewCount = NOT_VISIBLE;
    const reviewMatch = clientText.match(/(\d[\d,]*)\s+reviews?/i);
    if (reviewMatch) {
      reviewCount = `${reviewMatch[1]} reviews`;
    }

    let totalSpent = NOT_VISIBLE;
    const spentMatch =
      clientText.match(/(\$[\d.,]+[KMB]?\+?)\s*total\s*spent/i) ||
      clientText.match(/total\s*spent[:\s]*(\$[\d.,]+[KMB]?\+?)/i);
    if (spentMatch) {
      totalSpent = spentMatch[1];
    } else {
      const spentEl = queryFirstText(clientSection, ['[data-test="client-spend"]']);
      if (spentEl) totalSpent = spentEl;
    }

    let hireRate = NOT_VISIBLE;
    const hireRateMatch = clientText.match(/(\d{1,3}%)\s*hire\s*rate/i);
    if (hireRateMatch) {
      hireRate = hireRateMatch[1];
    }

    let jobsPosted = NOT_VISIBLE;
    const jobsPostedMatch = clientText.match(/(\d[\d,]*)\s+jobs?\s+posted/i);
    if (jobsPostedMatch) {
      jobsPosted = `${jobsPostedMatch[1]} jobs posted`;
    }

    let avgHourlyRate = NOT_VISIBLE;
    const avgRateMatch =
      clientText.match(/(\$[\d.,]+\s*\/?\s*hr)\s*avg\s*hourly\s*rate\s*paid/i) ||
      clientText.match(/avg\s*hourly\s*rate\s*paid[:\s]*(\$[\d.,]+\s*\/?\s*hr)/i);
    if (avgRateMatch) {
      avgHourlyRate = cleanText(avgRateMatch[1]);
    }

    let country = queryFirstText(clientSection, [
      '[data-test="client-country"] strong',
      '[data-test="client-country"]',
      '[data-test="client-location"] strong',
      '[data-test="client-location"]'
    ]);
    if (country) {
      // Strip trailing city/time lines if present
      country = cleanText(country.split("\n")[0]);
    } else {
      // Fallback: line directly before a local time like "3:42 PM" or "10:15 am"
      const lines = clientText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const timeIdx = lines.findIndex((l) => /\b\d{1,2}:\d{2}\s*(?:am|pm)\b/i.test(l));
      if (timeIdx > 0) {
        const candidate = lines[timeIdx - 1];
        if (candidate && candidate.length <= 45 && !/\d/.test(candidate)) {
          country = candidate;
        }
      }
    }
    if (!country) country = NOT_VISIBLE;

    return {
      url: location.href,
      title,
      description,
      budgetType,
      budgetAmount,
      connects,
      client: {
        paymentVerified,
        rating,
        reviewCount,
        totalSpent,
        hireRate,
        jobsPosted,
        country,
        avgHourlyRate
      }
    };
  }

  /**
   * Build a stable identifier for the currently viewed job.
   */
  function computeJobKey(jobData) {
    const idMatch = location.href.match(/(~\w{10,})/);
    if (idMatch) return `upwork_${idMatch[1]}`;
    const basis = `${jobData.title || ""}|${(jobData.description || "").slice(0, 60)}`;
    let hash = 0;
    for (let i = 0; i < basis.length; i++) {
      hash = (hash << 5) - hash + basis.charCodeAt(i);
      hash |= 0;
    }
    return `upwork_hash_${Math.abs(hash)}`;
  }

  /* -------------------------------------------------------------------------- */
  /*  UI Injection & Rendering                                                  */
  /* -------------------------------------------------------------------------- */

  function findInjectionAnchor(root) {
    // Prefer inserting directly above the job title heading
    const titleCandidates = [
      '[data-test="job-details-title"]',
      '[data-test="JobTileTitle"]',
      "header h1",
      "header h2",
      "header h4",
      "h1",
      "h4"
    ];

    for (const sel of titleCandidates) {
      const el = root.querySelector(sel);
      if (el && !el.closest(`#${CARD_ID}`) && el.parentElement) {
        return { parent: el.parentElement, beforeNode: el };
      }
    }

    // Fallback: top of root container
    return { parent: root, beforeNode: root.firstElementChild };
  }

  function getStatusMeta(level) {
    if (level === "green") {
      return { emoji: "🟢", label: "推荐投递 · Recommended" };
    }
    if (level === "yellow") {
      return { emoji: "🟡", label: "谨慎观望 · Proceed with Caution" };
    }
    return { emoji: "🔴", label: "建议避坑 · High Risk" };
  }

  function renderSnapshotChips(jobData) {
    const c = jobData.client || {};
    const chips = [
      {
        label: "Payment",
        value: c.paymentVerified,
        cls:
          c.paymentVerified === "Verified"
            ? "uws-chip-ok"
            : c.paymentVerified === "Unverified"
              ? "uws-chip-warn"
              : ""
      },
      { label: "Hire Rate", value: c.hireRate, cls: "" },
      { label: "Spent", value: c.totalSpent, cls: "" },
      { label: "Connects", value: jobData.connects, cls: "" }
    ];

    return chips
      .map(
        (ch) => `
        <span class="uws-chip ${ch.cls}">
          <span class="uws-chip-label">${escapeHtml(ch.label)}:</span>
          <span class="uws-chip-value">${escapeHtml(ch.value || NOT_VISIBLE)}</span>
        </span>
      `
      )
      .join("");
  }

  function renderSkeleton(labelText) {
    return `
      <div class="uws-skeleton-wrap">
        <div class="uws-skeleton-row uws-skeleton-w40"></div>
        <div class="uws-skeleton-row uws-skeleton-w85"></div>
        <div class="uws-skeleton-row uws-skeleton-w65"></div>
        <div class="uws-loading-note">${escapeHtml(labelText)}</div>
      </div>
    `;
  }

  function renderErrorBox(error) {
    const showSettingsBtn = ["MISSING_API_KEY", "AUTH_ERROR", "INVALID_CONFIG", "NOT_FOUND"].includes(
      error?.code
    );
    return `
      <div class="uws-error">
        <div class="uws-error-title">⚠ ${escapeHtml(error?.message || "请求失败，请重试。")}</div>
        ${
          showSettingsBtn
            ? `<div class="uws-error-actions">
                 <button type="button" class="uws-btn uws-btn-primary uws-open-settings-btn">打开插件设置 (配置 API Key)</button>
               </div>`
            : ""
        }
      </div>
    `;
  }

  function renderRiskResult(analysis, metaText = "") {
    const level = analysis.level || (analysis.score >= 75 ? "green" : analysis.score >= 45 ? "yellow" : "red");
    const status = getStatusMeta(level);

    const redItems = (analysis.red_flags || []).length
      ? `<ul class="uws-flag-list">${analysis.red_flags
          .map((f) => `<li>${escapeHtml(f)}</li>`)
          .join("")}</ul>`
      : `<div class="uws-flag-empty">未发现明显红旗风险</div>`;

    const greenItems = (analysis.green_flags || []).length
      ? `<ul class="uws-flag-list">${analysis.green_flags
          .map((f) => `<li>${escapeHtml(f)}</li>`)
          .join("")}</ul>`
      : `<div class="uws-flag-empty">暂无突出优势指标</div>`;

    return `
      <div class="uws-result uws-level-${level}">
        <div class="uws-score-row">
          <div class="uws-score-left">
            <div class="uws-score-circle">${escapeHtml(analysis.score)}</div>
            <span class="uws-status-pill">${status.emoji} ${status.label}</span>
          </div>
          ${metaText ? `<span class="uws-meta-text">${escapeHtml(metaText)}</span>` : ""}
        </div>
        <div class="uws-verdict">${escapeHtml(analysis.verdict)}</div>
        <div class="uws-flags-grid">
          <div class="uws-flag-box">
            <div class="uws-flag-heading uws-flag-heading-red">🚩 风险警告 (Red Flags)</div>
            ${redItems}
          </div>
          <div class="uws-flag-box">
            <div class="uws-flag-heading uws-flag-heading-green">✅ 优势亮点 (Green Flags)</div>
            ${greenItems}
          </div>
        </div>
      </div>
    `;
  }

  function renderPitchPanel(pitchData) {
    return `
      <div class="uws-pitch-panel">
        <div class="uws-pitch-header">
          <div class="uws-pitch-title">
            ✍️ Anti-AI Pitch
            <span class="uws-word-count">${escapeHtml(pitchData.wordCount)} words</span>
          </div>
          <div class="uws-pitch-actions">
            <button type="button" class="uws-btn uws-btn-ghost uws-copy-pitch-btn">Copy</button>
            <button type="button" class="uws-btn uws-btn-ghost uws-regen-pitch-btn">Regenerate</button>
          </div>
        </div>
        <p class="uws-pitch-text">${escapeHtml(pitchData.pitch)}</p>
      </div>
    `;
  }

  function createShieldCard(root, jobKey, initialJobData) {
    const card = document.createElement("section");
    card.id = CARD_ID;
    card.className = "uws-card";
    card.dataset.jobKey = jobKey;

    card.innerHTML = `
      <div class="uws-header">
        <div class="uws-brand">
          <span class="uws-logo" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              <path d="m9 12 2 2 4-4"/>
            </svg>
          </span>
          <div class="uws-title-group">
            <span class="uws-title">Upwork Shield</span>
            <span class="uws-badge-local">Local BYOK</span>
          </div>
        </div>
        <div class="uws-header-actions">
          <button type="button" class="uws-icon-btn uws-settings-btn" title="API 设置">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          </button>
          <button type="button" class="uws-icon-btn uws-toggle-btn" title="折叠 / 展开">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="18 15 12 9 6 15"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="uws-body">
        <div class="uws-snapshot">${renderSnapshotChips(initialJobData)}</div>
        <div class="uws-actions">
          <button type="button" class="uws-btn uws-btn-primary uws-analyze-btn">
            Analyze Client Risk
          </button>
          <button type="button" class="uws-btn uws-btn-secondary uws-pitch-btn">
            Draft Anti-AI Pitch
          </button>
        </div>
        <div class="uws-risk-slot"></div>
        <div class="uws-pitch-slot"></div>
        <div class="uws-pro-foot">
          <span>Want custom pitch templates &amp; auto-filtering?</span>
          <a href="https://mayzlight2.gumroad.com/" target="_blank" rel="noopener noreferrer">Get Pro →</a>
        </div>
      </div>
    `;

    const riskSlot = card.querySelector(".uws-risk-slot");
    const pitchSlot = card.querySelector(".uws-pitch-slot");
    const snapshotEl = card.querySelector(".uws-snapshot");
    const analyzeBtn = card.querySelector(".uws-analyze-btn");
    const pitchBtn = card.querySelector(".uws-pitch-btn");
    const settingsBtn = card.querySelector(".uws-settings-btn");
    const toggleBtn = card.querySelector(".uws-toggle-btn");

    let currentPitchText = "";

    function bindOpenSettings(container) {
      const btn = container.querySelector(".uws-open-settings-btn");
      if (btn) {
        btn.addEventListener("click", () => {
          sendMessage({ type: "OPEN_SETTINGS" });
        });
      }
    }

    async function handleAnalyze() {
      // Re-extract right before clicking in case Upwork lazily loaded client history
      const freshJobData = extractJobData(root);
      snapshotEl.innerHTML = renderSnapshotChips(freshJobData);

      analyzeBtn.disabled = true;
      riskSlot.innerHTML = renderSkeleton("正在分析甲方历史数据与职位风险...");

      const res = await sendMessage({
        type: "ANALYZE_RISK",
        jobKey,
        jobData: freshJobData
      });

      analyzeBtn.disabled = false;

      if (!res.ok) {
        riskSlot.innerHTML = renderErrorBox(res.error);
        bindOpenSettings(riskSlot);
        return;
      }

      const latencySec = res.meta?.latencyMs ? `${(res.meta.latencyMs / 1000).toFixed(1)}s` : "";
      const metaText = [res.meta?.model, latencySec].filter(Boolean).join(" · ");
      riskSlot.innerHTML = renderRiskResult(res.data, metaText);
      analyzeBtn.textContent = "Re-Analyze Risk";
    }

    async function handleGeneratePitch() {
      const freshJobData = extractJobData(root);
      snapshotEl.innerHTML = renderSnapshotChips(freshJobData);

      pitchBtn.disabled = true;
      pitchSlot.innerHTML = renderSkeleton("正在根据 JD 痛点生成去 AI 味英文开场白 (60-90词)...");

      const res = await sendMessage({
        type: "GENERATE_PITCH",
        jobKey,
        jobData: freshJobData
      });

      pitchBtn.disabled = false;

      if (!res.ok) {
        pitchSlot.innerHTML = renderErrorBox(res.error);
        bindOpenSettings(pitchSlot);
        return;
      }

      currentPitchText = res.data.pitch;
      pitchSlot.innerHTML = renderPitchPanel(res.data);

      const copyBtn = pitchSlot.querySelector(".uws-copy-pitch-btn");
      const regenBtn = pitchSlot.querySelector(".uws-regen-pitch-btn");

      if (copyBtn) {
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(currentPitchText);
            copyBtn.textContent = "✓ Copied";
            setTimeout(() => {
              copyBtn.textContent = "Copy";
            }, 1800);
          } catch {
            // Fallback for older clipboard restrictions
            const ta = document.createElement("textarea");
            ta.value = currentPitchText;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            copyBtn.textContent = "✓ Copied";
            setTimeout(() => {
              copyBtn.textContent = "Copy";
            }, 1800);
          }
        });
      }

      if (regenBtn) {
        regenBtn.addEventListener("click", handleGeneratePitch);
      }
    }

    analyzeBtn.addEventListener("click", handleAnalyze);
    pitchBtn.addEventListener("click", handleGeneratePitch);
    settingsBtn.addEventListener("click", () => sendMessage({ type: "OPEN_SETTINGS" }));
    toggleBtn.addEventListener("click", () => {
      card.classList.toggle("uws-collapsed");
    });

    // Load local cached risk analysis if previously analyzed (0 API tokens consumed)
    sendMessage({ type: "GET_CACHED_ANALYSIS", jobKey }).then((res) => {
      if (res?.ok && res.data?.analysis && !riskSlot.innerHTML.trim()) {
        riskSlot.innerHTML = renderRiskResult(res.data.analysis, "本地缓存 · 0 Token");
        analyzeBtn.textContent = "Re-Analyze Risk";
      }
    });

    return card;
  }

  /* -------------------------------------------------------------------------- */
  /*  SPA Lifecycle Orchestrator                                                */
  /* -------------------------------------------------------------------------- */

  function removeAllCards() {
    document.querySelectorAll(`#${CARD_ID}`).forEach((el) => el.remove());
  }

  function syncCard() {
    const active = getActiveJobRoot();

    if (!active) {
      if (currentJobKey !== null || document.getElementById(CARD_ID)) {
        removeAllCards();
        currentJobKey = null;
      }
      return;
    }

    const { root } = active;
    const jobData = extractJobData(root);

    // Wait until title or description has loaded in the SPA view
    if (jobData.title === NOT_VISIBLE && jobData.description === NOT_VISIBLE) {
      return;
    }

    const jobKey = computeJobKey(jobData);
    const existingCard = root.querySelector(`#${CARD_ID}`);

    if (existingCard && existingCard.dataset.jobKey === jobKey) {
      // Same job is already mounted; refresh snapshot chips silently in case client stats finished hydrating
      const snapshotEl = existingCard.querySelector(".uws-snapshot");
      if (snapshotEl) {
        snapshotEl.innerHTML = renderSnapshotChips(jobData);
      }
      return;
    }

    // New job detected (or drawer switched): clean up any stale card and inject fresh one
    removeAllCards();
    currentJobKey = jobKey;

    const anchor = findInjectionAnchor(root);
    const card = createShieldCard(root, jobKey, jobData);

    if (anchor.beforeNode && anchor.parent.contains(anchor.beforeNode)) {
      anchor.parent.insertBefore(card, anchor.beforeNode);
    } else {
      anchor.parent.prepend(card);
    }
  }

  function scheduleSync(delayMs = 280) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      try {
        syncCard();
      } catch {
        // Never break Upwork's page if DOM structure unexpectedly changes
      }
    }, delayMs);
  }

  // 1. Observe DOM mutations for SPA drawer open/close & hydration
  const observer = new MutationObserver((mutations) => {
    // Ignore mutations inside our own card
    const onlyInternal = mutations.every(
      (m) => m.target instanceof Element && m.target.closest(`#${CARD_ID}`)
    );
    if (onlyInternal) return;
    scheduleSync(300);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // 2. Poll URL changes for SPA history.pushState / replaceState transitions
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      scheduleSync(350);
    }
  }, 600);

  // 3. Initial run
  scheduleSync(400);
})();
