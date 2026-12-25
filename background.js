/**
 * Upwork Shield — Background Service Worker (MV3 ES Module)
 * Proxies all LLM API requests, handles timeouts, error mapping, and local storage caching.
 */

import { buildRiskAnalysisMessages, buildAntiAiPitchMessages } from "./prompts.js";

const STORAGE_SETTINGS_KEY = "uws_settings";
const STORAGE_HISTORY_KEY = "uws_history";
const MAX_HISTORY_ITEMS = 50;
const REQUEST_TIMEOUT_MS = 30000;

const DEFAULT_SETTINGS = {
  provider: "openai",
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  tone: "direct",
  language: "zh",
  userProfile: ""
};

/**
 * Load user settings from chrome.storage.local merged with defaults.
 */
async function getSettings() {
  const result = await chrome.storage.local.get(STORAGE_SETTINGS_KEY);
  return {
    ...DEFAULT_SETTINGS,
    ...(result[STORAGE_SETTINGS_KEY] || {})
  };
}

/**
 * Build the chat completions endpoint URL from a user-provided Base URL.
 * @param {string} baseUrl
 * @returns {string}
 */
function resolveChatEndpoint(baseUrl) {
  const cleaned = (baseUrl || "").trim().replace(/\/+$/, "");
  if (!cleaned) {
    throw createAppError("INVALID_CONFIG", "Base URL 不能为空，请在设置中检查。");
  }
  if (/\/chat\/completions$/i.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned}/chat/completions`;
}

/**
 * Create a structured error object that can be serialized across chrome.runtime messaging.
 */
function createAppError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Map HTTP error responses to clear, actionable messages.
 */
function mapHttpError(status, rawText) {
  let detail = "";
  try {
    const parsed = JSON.parse(rawText);
    detail = parsed?.error?.message || parsed?.message || "";
  } catch {
    detail = rawText ? rawText.slice(0, 180) : "";
  }

  const lower = detail.toLowerCase();

  if (status === 401) {
    return createAppError(
      "AUTH_ERROR",
      "API Key 无效或已过期 (401)，请在插件设置中检查 Key 是否正确。"
    );
  }
  if (
    status === 402 ||
    lower.includes("insufficient_quota") ||
    lower.includes("insufficient balance") ||
    lower.includes("billing") ||
    lower.includes("credits")
  ) {
    return createAppError(
      "INSUFFICIENT_QUOTA",
      "API 账户余额不足或配额已用尽，请前往服务商后台充值。"
    );
  }
  if (status === 429) {
    return createAppError(
      "RATE_LIMIT",
      "请求过于频繁或触发速率限制 (429)，请稍后再试。"
    );
  }
  if (status === 404) {
    return createAppError(
      "NOT_FOUND",
      `模型不存在或 Base URL 路径错误 (404)${detail ? `：${detail}` : ""}`
    );
  }
  if (status >= 500) {
    return createAppError(
      "SERVER_ERROR",
      `LLM 服务商暂时不可用 (${status})，请稍后重试。`
    );
  }
  return createAppError(
    "API_ERROR",
    `API 请求失败 (${status})${detail ? `：${detail}` : ""}`
  );
}

/**
 * Perform a chat completion request with AbortController timeout.
 */
async function callChatCompletion({
  apiKey,
  baseUrl,
  model,
  messages,
  temperature = 0.3,
  maxTokens = 600,
  expectJson = false
}) {
  if (!apiKey || !apiKey.trim()) {
    throw createAppError(
      "MISSING_API_KEY",
      "尚未配置 API Key。请点击下方按钮打开设置，填入你的 OpenAI / DeepSeek / OpenRouter Key。"
    );
  }
  if (!model || !model.trim()) {
    throw createAppError("INVALID_CONFIG", "尚未配置模型名称，请在设置中填写。");
  }

  const endpoint = resolveChatEndpoint(baseUrl);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey.trim()}`
  };

  // OpenRouter recommends identification headers
  if (endpoint.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = "https://www.upwork.com";
    headers["X-Title"] = "Upwork Shield";
  }

  const payload = {
    model: model.trim(),
    messages,
    temperature,
    max_tokens: maxTokens
  };

  // Use JSON mode on providers known to reliably support response_format
  if (expectJson && /(openai\.com|deepseek\.com)/i.test(endpoint)) {
    payload.response_format = { type: "json_object" };
  }

  const startTime = Date.now();

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const rawText = await response.text();
    if (!response.ok) {
      throw mapHttpError(response.status, rawText);
    }

    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw createAppError("PARSE_ERROR", "API 返回了非 JSON 格式的响应。");
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw createAppError("EMPTY_RESPONSE", "模型返回内容为空，请重试或更换模型。");
    }

    return {
      content: content.trim(),
      latencyMs: Date.now() - startTime,
      usage: data.usage || null
    };
  } catch (err) {
    if (err.name === "AbortError") {
      throw createAppError(
        "TIMEOUT",
        `请求超时（>${REQUEST_TIMEOUT_MS / 1000}秒），请检查网络或代理设置后重试。`
      );
    }
    if (err.code) {
      throw err;
    }
    throw createAppError(
      "NETWORK_ERROR",
      `网络连接失败：无法访问 ${endpoint}。请检查网络、代理或自定义 Base URL 是否允许 CORS。`
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Robustly parse JSON from an LLM response (handles stray markdown fences or text).
 */
function parseRiskJson(rawContent) {
  let cleaned = rawContent.trim();
  // Strip markdown code fences if present
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Fallback: extract first {...} block
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw createAppError("PARSE_ERROR", "AI 未返回有效的 JSON 格式，请重试。");
    }
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      throw createAppError("PARSE_ERROR", "AI 返回的评分 JSON 解析失败，请重试。");
    }
  }

  const rawScore = Number(parsed.score);
  const score = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : 50;

  const level = score >= 75 ? "green" : score >= 45 ? "yellow" : "red";

  const redFlags = Array.isArray(parsed.red_flags)
    ? parsed.red_flags
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];

  const greenFlags = Array.isArray(parsed.green_flags)
    ? parsed.green_flags
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 2)
    : [];

  const verdict =
    typeof parsed.verdict === "string" && parsed.verdict.trim()
      ? parsed.verdict.trim()
      : score >= 75
        ? "甲方指标健康，建议优先投递。"
        : score >= 45
          ? "存在部分不确定因素，建议核实需求后再投递。"
          : "风险较高，建议节省 Connects。";

  return {
    score,
    level,
    red_flags: redFlags,
    green_flags: greenFlags,
    verdict
  };
}

/**
 * Persist recent risk analysis locally (LRU capped at MAX_HISTORY_ITEMS).
 */
async function saveHistoryEntry(jobKey, entry) {
  if (!jobKey) return;
  try {
    const stored = await chrome.storage.local.get(STORAGE_HISTORY_KEY);
    const history = stored[STORAGE_HISTORY_KEY] || {};
    history[jobKey] = {
      ...entry,
      updatedAt: Date.now()
    };

    const keys = Object.keys(history);
    if (keys.length > MAX_HISTORY_ITEMS) {
      keys
        .sort((a, b) => (history[a].updatedAt || 0) - (history[b].updatedAt || 0))
        .slice(0, keys.length - MAX_HISTORY_ITEMS)
        .forEach((oldKey) => delete history[oldKey]);
    }

    await chrome.storage.local.set({ [STORAGE_HISTORY_KEY]: history });
  } catch {
    // Non-critical: never block UX if local cache write fails
  }
}

/**
 * Retrieve cached history entry for a specific jobKey.
 */
async function getHistoryEntry(jobKey) {
  if (!jobKey) return null;
  try {
    const stored = await chrome.storage.local.get(STORAGE_HISTORY_KEY);
    const history = stored[STORAGE_HISTORY_KEY] || {};
    return history[jobKey] || null;
  } catch {
    return null;
  }
}

/**
 * Main message router for Popup and Content Script.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    try {
      switch (message.type) {
        case "ANALYZE_RISK": {
          const settings = await getSettings();
          const messages = buildRiskAnalysisMessages(
            message.jobData || {},
            settings.language || "zh"
          );
          const result = await callChatCompletion({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            messages,
            temperature: 0.2,
            maxTokens: 500,
            expectJson: true
          });

          const analysis = parseRiskJson(result.content);
          await saveHistoryEntry(message.jobKey, {
            title: message.jobData?.title || "",
            analysis
          });

          sendResponse({
            ok: true,
            data: analysis,
            meta: { model: settings.model, latencyMs: result.latencyMs }
          });
          break;
        }

        case "GENERATE_PITCH": {
          const settings = await getSettings();
          const messages = buildAntiAiPitchMessages(
            message.jobData || {},
            settings.tone || "direct",
            settings.userProfile || ""
          );
          const result = await callChatCompletion({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            messages,
            temperature: 0.65,
            maxTokens: 260,
            expectJson: false
          });

          // Remove accidental surrounding quotes if model added them
          const pitch = result.content.replace(/^["“]+|["”]+$/g, "").trim();
          const wordCount = pitch ? pitch.split(/\s+/).filter(Boolean).length : 0;

          sendResponse({
            ok: true,
            data: { pitch, wordCount },
            meta: { model: settings.model, latencyMs: result.latencyMs }
          });
          break;
        }

        case "TEST_CONNECTION": {
          const cfg = message.config || (await getSettings());
          const result = await callChatCompletion({
            apiKey: cfg.apiKey,
            baseUrl: cfg.baseUrl,
            model: cfg.model,
            messages: [
              { role: "system", content: "Reply with OK only." },
              { role: "user", content: "Ping" }
            ],
            temperature: 0,
            maxTokens: 16,
            expectJson: false
          });

          sendResponse({
            ok: true,
            data: {
              latencyMs: result.latencyMs,
              model: cfg.model,
              reply: result.content.slice(0, 30)
            }
          });
          break;
        }

        case "GET_CACHED_ANALYSIS": {
          const cached = await getHistoryEntry(message.jobKey);
          sendResponse({ ok: true, data: cached });
          break;
        }

        case "OPEN_SETTINGS": {
          await chrome.runtime.openOptionsPage();
          sendResponse({ ok: true });
          break;
        }

        default:
          sendResponse({
            ok: false,
            error: { code: "UNKNOWN_ACTION", message: "未知的操作类型。" }
          });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: {
          code: err.code || "UNKNOWN_ERROR",
          message: err.message || "发生未知错误，请重试。"
        }
      });
    }
  })();

  // Return true to keep the message channel open for async sendResponse
  return true;
});
