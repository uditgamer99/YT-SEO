// api/regenerate.js
// Powers the "Generate Again" button. Re-uses the transcript already produced
// by /api/generate so we don't re-upload the video or pay for transcription twice.

const { generateSeoContent } = require("./_lib/groq");
const { SYSTEM_PROMPT, buildUserPrompt } = require("./_lib/prompt");

async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const { transcript } = req.body || {};

    if (!transcript || typeof transcript !== "string" || transcript.trim().length < 5) {
      return res.status(400).json({ error: "A valid transcript is required to regenerate results." });
    }

    // Slightly higher temperature so "Generate Again" gives noticeably fresh variations
    const seoData = await generateSeoContent(SYSTEM_PROMPT, buildUserPrompt(transcript), 1.0);

    return res.status(200).json({ seo: seoData });
  } catch (err) {
    console.error("regenerate.js error:", err);
    return res.status(500).json({ error: err.message || "Failed to regenerate results." });
  }
}

module.exports = handler;
