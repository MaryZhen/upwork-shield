# Privacy Policy — Upwork Shield

**Effective Date:** December 25, 2026

Upwork Shield ("the Extension") is built with a **100% local-first, zero-backend** architecture.

## 1. Data Collection
- We do **not** operate any backend servers, analytics, telemetry, or tracking services.
- We do **not** collect, store, sell, or transmit your personal data, browsing history, Upwork account credentials, or API keys to the developer or any third-party analytics provider.

## 2. Local Storage
- Your LLM provider configuration (API Key, Base URL, Model name, tone/language preferences, and optional "My Profile" text) and up to 50 recent job risk analyses are stored exclusively in your browser's local storage (`chrome.storage.local`).
- You can clear this data at any time by clearing extension storage or uninstalling the Extension.

## 3. Third-Party API Requests (BYOK)
- Only when you explicitly click **Test Connection**, **Analyze Client Risk**, or **Draft Anti-AI Pitch**, the Extension sends the visible job listing text (and your optional "My Profile" summary for pitch drafting) directly from your browser to the LLM API endpoint you configured (e.g., `api.deepseek.com`, `api.openai.com`, `openrouter.ai`, or your custom endpoint).
- No automatic background scraping or unsolicited API calls occur while you browse Upwork.
- Your use of your chosen LLM provider is governed by that provider's own privacy policy and terms of service.

## 4. Permissions Justification
- `storage`: Stores your local BYOK settings and cached risk reports on your device.
- `activeTab` & `https://www.upwork.com/*`: Injects the Upwork Shield UI card on Upwork job pages so you can analyze jobs on demand.

## 5. Contact
If you have any privacy questions, please open an issue on the project repository or reply via the store listing contact page.
