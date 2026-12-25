# Upwork Shield — Client Risk & Anti-AI Pitch Assistant (v1.1.0)

[![Download Free on Gumroad](https://img.shields.io/badge/Gumroad-Get%20Free%20%28%240%2B%29-108a00?style=for-the-badge)](https://mayzlight2.gumroad.com/l/upwork-shield)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-blue?style=for-the-badge)](#60-second-installation-chrome--edge--brave)
[![100% Local BYOK](https://img.shields.io/badge/Privacy-100%25%20Local%20BYOK-success?style=for-the-badge)](./PRIVACY.md)

![Upwork Shield Banner](./docs/cover.png)

**Stop wasting Connects on ghost clients, unverified budgets, and AI-sounding proposals.**

Upwork Shield is a **100% local-first, BYOK (Bring Your Own Key)** Chrome extension that injects a clean decision card directly onto Upwork job pages and slide-over job drawers.

👉 **[Download Ready-to-Load ZIP Free on Gumroad ($0+)](https://mayzlight2.gumroad.com/l/upwork-shield)**

---

## Key Features

- **Instant Client Risk Score (0–100 Traffic Light)**: Manually triggered (zero wasted tokens while browsing) to flag low hire rates, unverified payment methods, commission-only traps, and poor Connects ROI.
- **Anti-AI Pitch Generator (60–90 Words)**: Drafts crisp, peer-to-peer English opening messages with strict bans on AI clichés (*"I am thrilled"*, *"As an experienced..."*, *"delve"*, *"leverage"*).
- **My Profile Context (New in v1.1)**: Save 1–2 lines about your stack and best case study so every generated pitch naturally weaves in a relevant proof point.
- **Zero-Token Local Cache**: Re-opening an already analyzed job loads your saved risk report from `chrome.storage.local` at 0 API cost.
- **Multi-Provider BYOK**: Built-in presets for **DeepSeek** (ultra-low cost, ~$0.0005/job), **OpenAI**, **OpenRouter**, and any OpenAI-compatible endpoint.
- **Privacy First**: Zero backend servers, zero tracking, zero subscriptions. Your API key never leaves your browser.

---

## 60-Second Installation (Chrome / Edge / Brave)

1. Download **`upwork-shield-v1.1.0.zip`** from [Gumroad ($0+)](https://mayzlight2.gumroad.com/l/upwork-shield) (or clone/download this repository) and unzip it into a permanent folder.
2. Open Chrome and navigate to `chrome://extensions/`.
3. Toggle **Developer mode** ON (top-right corner), click **Load unpacked**, and select the folder.
4. Click the **Upwork Shield** icon in your toolbar, pick your provider (**DeepSeek** or **OpenAI**), paste your API Key, optionally fill in **My Profile**, click **Test Connection**, and **Save**.
5. Open any Upwork job page or click a job in the search list — click **Analyze Client Risk** or **Draft Anti-AI Pitch**.

---

## Supported Providers

| Provider | Base URL | Recommended Model |
| :--- | :--- | :--- |
| **DeepSeek** | `https://api.deepseek.com/v1` | `deepseek-chat` |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o-mini` |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` / `deepseek/deepseek-chat` |
| **Custom** | Any OpenAI-compatible `/v1` URL | Your model ID |

---

## Privacy

See [PRIVACY.md](./PRIVACY.md). All settings, API keys, and cached analyses stay strictly inside your browser's `chrome.storage.local`.
