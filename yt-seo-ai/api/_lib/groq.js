// api/_lib/groq.js
// Thin wrappers around the Groq API so the route handlers stay readable.
// GROQ_API_KEY is read from environment variables only — never hardcoded.

const GROQ_BASE = "https://api.groq.com/openai/v1";

/**
 * Sends an audio file (buffer) to Groq's Whisper endpoint and returns the transcript text.
 * Groq hosts whisper-large-v3-turbo which is fast and accurate for this use case.
 */
async function transcribeAudio(audioBuffer, filename = "audio.mp3") {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("Missing GROQ_API_KEY environment variable");

  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: "audio/mpeg" });
  form.append("file", blob, filename);
  form.append("model", "whisper-large-v3-turbo");
  form.append("response_format", "json");

  const res = await fetch(`${GROQ_BASE}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq transcription failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return data.text || "";
}

/**
 * Sends the system + user prompt to Groq's chat completions endpoint,
 * forcing a strict JSON object response, and returns the parsed object.
 */
async function generateSeoContent(systemPrompt, userPrompt, temperature = 0.8) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("Missing GROQ_API_KEY environment variable");

  const res = await fetch(`${GROQ_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: { type: "json_object" },
      temperature,
      max_tokens: 4096,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq generation failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || "{}";

  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error("Groq returned invalid JSON: " + err.message);
  }
}

module.exports = { transcribeAudio, generateSeoContent };
