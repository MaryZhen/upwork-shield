/**
 * Upwork Shield — Prompt Templates
 * Encapsulates Client Risk Scoring and Anti-AI Pitch Generation prompts.
 */

export const TONE_PRESETS = {
  direct: {
    label: "Direct & Peer-to-Peer (Recommended)",
    instruction:
      "Write like a confident senior peer texting a founder: crisp, no fluff, concrete technical/business insight, zero sycophancy."
  },
  consultative: {
    label: "Consultative & Analytical",
    instruction:
      "Write like a pragmatic specialist diagnosing a bottleneck: calm, structured, focused on ROI, edge cases, and clear next steps."
  },
  friendly: {
    label: "Warm & Conversational",
    instruction:
      "Write like a approachable, sharp human freelancer: natural contractions, warm yet concise, immediately helpful without sounding salesy."
  }
};

/**
 * Format extracted Upwork job & client data into a compact, token-efficient block.
 * @param {object} jobData
 * @returns {string}
 */
function formatJobContext(jobData) {
  const c = jobData.client || {};
  const description = (jobData.description || "Not visible").slice(0, 2800);

  return [
    `Job Title: ${jobData.title || "Not visible"}`,
    `Budget Type: ${jobData.budgetType || "Not visible"}`,
    `Budget / Rate: ${jobData.budgetAmount || "Not visible"}`,
    `Connects Required: ${jobData.connects || "Not visible"}`,
    ``,
    `--- Client History ---`,
    `Payment Verified: ${c.paymentVerified || "Not visible"}`,
    `Rating: ${c.rating || "Not visible"}`,
    `Reviews: ${c.reviewCount || "Not visible"}`,
    `Total Spent: ${c.totalSpent || "Not visible"}`,
    `Hire Rate: ${c.hireRate || "Not visible"}`,
    `Jobs Posted: ${c.jobsPosted || "Not visible"}`,
    `Country / Location: ${c.country || "Not visible"}`,
    `Avg Hourly Rate Paid: ${c.avgHourlyRate || "Not visible"}`,
    ``,
    `--- Job Description ---`,
    description
  ].join("\n");
}

/**
 * Build messages for Client Risk Assessment (strict JSON output).
 * @param {object} jobData
 * @param {"zh" | "en"} language
 * @returns {Array<{role: string, content: string}>}
 */
export function buildRiskAnalysisMessages(jobData, language = "zh") {
  const langInstruction =
    language === "en"
      ? "Write all string values (red_flags, green_flags, verdict) in concise, natural English."
      : "Write all string values (red_flags, green_flags, verdict) in concise, natural Simplified Chinese (简体中文).";

  const systemPrompt = `You are a veteran Upwork top-rated freelancer and risk analyst. Your job is to protect freelancers from wasting Connects on low-intent, unverified, underpaying, or scope-creep clients.

Evaluate the job post and client history objectively using these heuristics:
- Payment Unverified + 0 spent = notable risk (unless JD is extraordinarily specific and credible).
- Hire Rate < 35% with multiple jobs posted = high ghosting / tire-kicker risk.
- High Connects cost (12+) combined with low budget or vague JD = poor ROI.
- Low Avg Hourly Rate Paid (e.g. < $15/hr) vs complex technical scope = budget mismatch.
- Strong signals: Payment Verified, Hire Rate >= 60%, significant Total Spent ($5K+), Rating >= 4.7, clear scope.
- If a field is "Not visible", do NOT fabricate data; simply note limited visibility only if it meaningfully affects risk.

Scoring bands:
- 75 to 100: High quality client & clear ROI (Recommended)
- 45 to 74: Mixed signals or missing history (Proceed with caution)
- 0 to 44: Major red flags or poor Connects ROI (Avoid)

${langInstruction}

CRITICAL OUTPUT FORMAT:
Return ONLY a single valid JSON object. Do NOT wrap it in markdown code fences. Do NOT include any extra text before or after the JSON.
Schema:
{
  "score": <integer 0-100>,
  "red_flags": [<up to 3 short, punchy risk strings; empty array if none>],
  "green_flags": [<up to 2 short, punchy positive strings; empty array if none>],
  "verdict": "<one concise actionable sentence telling the freelancer whether to spend Connects>"
}`;

  const userPrompt = `Analyze this Upwork job and client profile:\n\n${formatJobContext(jobData)}`;

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ];
}

/**
 * Build messages for Anti-AI Pitch Generation (60-90 English words).
 * @param {object} jobData
 * @param {string} toneKey
 * @param {string} userProfile
 * @returns {Array<{role: string, content: string}>}
 */
export function buildAntiAiPitchMessages(jobData, toneKey = "direct", userProfile = "") {
  const tone = TONE_PRESETS[toneKey] || TONE_PRESETS.direct;
  const cleanProfile = String(userProfile || "").trim().slice(0, 600);
  const profileRule = cleanProfile
    ? `\n7. Freelancer Proof Point: Naturally weave in at most ONE concrete, relevant detail from the freelancer's background below—never copy-paste it verbatim, never brag, and keep total length strictly 60–90 words.`
    : "";

  const systemPrompt = `You are an elite Upwork proposal copywriter who writes short, human, high-reply opening messages.

STRICT RULES:
1. Language: Natural, idiomatic English ONLY.
2. Length: Strictly 60 to 90 words total. Count carefully.
3. FORBIDDEN AI CLICHÉS (never use any of these or close variants):
   - "I am writing to express"
   - "I am thrilled" / "I am excited" / "I'd love to"
   - "As an experienced..." / "With X years of experience"
   - "I came across your job posting" / "I read your job description carefully"
   - "Look no further" / "I am confident that I am the perfect fit"
   - "Dear Hiring Manager" / "To whom it may concern"
   - Buzzwords: "delve", "leverage", "seamless", "game-changer", "tapestry", "testament", "elevate", "robust solution"
4. Structure:
   - Line 1: Jump straight into the client's specific pain point, deliverable, or hidden technical/business nuance from the JD.
   - Middle: Share 1 concrete observation or quick angle on how you'd solve it (shows competence without bragging).
   - Closing: End with ONE sharp, low-friction diagnostic question that invites the client to reply.
5. Tone: ${tone.instruction}
6. Output ONLY the ready-to-send pitch text. No subject line, no quotation marks, no preamble, no placeholders like [Your Name] or [Portfolio Link].${profileRule}`;

  const profileSection = cleanProfile
    ? `\n\n--- Freelancer Background ---\n${cleanProfile}`
    : "";

  const userPrompt = `Draft an Anti-AI Upwork opening pitch for this job:\n\n${formatJobContext(jobData)}${profileSection}`;

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ];
}
