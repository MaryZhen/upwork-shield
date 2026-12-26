/**
 * Upwork Shield — Popup & Options Settings Script
 * Manages BYOK provider presets, chrome.storage.local persistence, and connection testing.
 */

const STORAGE_SETTINGS_KEY = "uws_settings";

const PROVIDER_PRESETS = {
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    suggestions: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
    keyUrl: "https://aistudio.google.com/apikey",
    keyLabel: "30 秒免费获取 Gemini Key →"
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    suggestions: ["deepseek-chat", "deepseek-reasoner"],
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyLabel: "获取 DeepSeek Key →"
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    suggestions: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
    keyUrl: "https://platform.openai.com/api-keys",
    keyLabel: "获取 OpenAI Key →"
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    suggestions: [
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-haiku",
      "deepseek/deepseek-chat"
    ],
    keyUrl: "https://openrouter.ai/keys",
    keyLabel: "获取 OpenRouter Key →"
  },
  custom: {
    baseUrl: "",
    defaultModel: "",
    suggestions: [],
    keyUrl: "",
    keyLabel: ""
  }
};

const els = {
  form: document.getElementById("settings-form"),
  provider: document.getElementById("provider"),
  apiKey: document.getElementById("apiKey"),
  getKeyLink: document.getElementById("getKeyLink"),
  toggleKeyBtn: document.getElementById("toggleKeyBtn"),
  baseUrl: document.getElementById("baseUrl"),
  model: document.getElementById("model"),
  modelSuggestions: document.getElementById("modelSuggestions"),
  tone: document.getElementById("tone"),
  language: document.getElementById("language"),
  userProfile: document.getElementById("userProfile"),
  statusBox: document.getElementById("statusBox"),
  testBtn: document.getElementById("testBtn"),
  saveBtn: document.getElementById("saveBtn")
};

function showStatus(type, message) {
  els.statusBox.className = `status-box ${type}`;
  els.statusBox.textContent = message;
}

function hideStatus() {
  els.statusBox.className = "status-box hidden";
  els.statusBox.textContent = "";
}

function updateGetKeyLink(providerKey) {
  if (!els.getKeyLink) return;
  const preset = PROVIDER_PRESETS[providerKey] || PROVIDER_PRESETS.custom;
  if (preset.keyUrl) {
    els.getKeyLink.href = preset.keyUrl;
    els.getKeyLink.textContent = preset.keyLabel || "获取 API Key →";
    els.getKeyLink.classList.remove("hidden");
  } else {
    els.getKeyLink.classList.add("hidden");
  }
}

function renderModelSuggestions(providerKey) {
  const preset = PROVIDER_PRESETS[providerKey] || PROVIDER_PRESETS.custom;
  els.modelSuggestions.innerHTML = "";

  preset.suggestions.forEach((modelName) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "suggestion-chip";
    chip.textContent = modelName;
    chip.addEventListener("click", () => {
      els.model.value = modelName;
    });
    els.modelSuggestions.appendChild(chip);
  });
}

function readFormConfig() {
  return {
    provider: els.provider.value,
    apiKey: els.apiKey.value.trim(),
    baseUrl: els.baseUrl.value.trim(),
    model: els.model.value.trim(),
    tone: els.tone.value,
    language: els.language.value,
    userProfile: els.userProfile.value.trim()
  };
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(STORAGE_SETTINGS_KEY);
  const cfg = {
    provider: "gemini",
    apiKey: "",
    baseUrl: PROVIDER_PRESETS.gemini.baseUrl,
    model: PROVIDER_PRESETS.gemini.defaultModel,
    tone: "direct",
    language: "zh",
    userProfile: "",
    ...(stored[STORAGE_SETTINGS_KEY] || {})
  };

  els.provider.value = PROVIDER_PRESETS[cfg.provider] ? cfg.provider : "custom";
  els.apiKey.value = cfg.apiKey || "";
  els.baseUrl.value = cfg.baseUrl || "";
  els.model.value = cfg.model || "";
  els.tone.value = cfg.tone || "direct";
  els.language.value = cfg.language || "zh";
  els.userProfile.value = cfg.userProfile || "";

  renderModelSuggestions(els.provider.value);
  updateGetKeyLink(els.provider.value);
}

els.provider.addEventListener("change", () => {
  const key = els.provider.value;
  const preset = PROVIDER_PRESETS[key];
  if (preset && key !== "custom") {
    els.baseUrl.value = preset.baseUrl;
    els.model.value = preset.defaultModel;
  }
  renderModelSuggestions(key);
  updateGetKeyLink(key);
  hideStatus();
});

els.toggleKeyBtn.addEventListener("click", () => {
  const isPassword = els.apiKey.type === "password";
  els.apiKey.type = isPassword ? "text" : "password";
  els.toggleKeyBtn.textContent = isPassword ? "隐藏" : "显示";
});

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const cfg = readFormConfig();

  if (!cfg.baseUrl) {
    showStatus("error", "请填写有效的 Base URL。");
    return;
  }
  if (!cfg.model) {
    showStatus("error", "请填写模型名称。");
    return;
  }

  await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: cfg });
  showStatus("success", "✓ 配置已保存到本地浏览器。");
});

els.testBtn.addEventListener("click", async () => {
  const cfg = readFormConfig();

  if (!cfg.apiKey) {
    showStatus("error", "请先填入 API Key 再测试连接。");
    return;
  }
  if (!cfg.baseUrl || !cfg.model) {
    showStatus("error", "请完整填写 Base URL 和模型名称。");
    return;
  }

  els.testBtn.disabled = true;
  els.testBtn.textContent = "测试中...";
  showStatus("info", `正在连接 ${cfg.baseUrl} (${cfg.model})...`);

  try {
    const response = await chrome.runtime.sendMessage({
      type: "TEST_CONNECTION",
      config: cfg
    });

    if (response?.ok) {
      const ms = response.data?.latencyMs ?? 0;
      showStatus("success", `✓ 连接成功！模型 ${response.data.model} 响应正常（耗时 ${ms}ms）。`);
    } else {
      showStatus("error", `✕ ${response?.error?.message || "连接测试失败，请检查配置。"}`);
    }
  } catch (err) {
    showStatus("error", `✕ 无法与插件后台通信：${err.message || err}`);
  } finally {
    els.testBtn.disabled = false;
    els.testBtn.textContent = "测试连接";
  }
});

loadSettings();
