// api/generate.js
// Main pipeline: video upload -> extract audio (ffmpeg) -> transcribe (Groq Whisper)
// -> generate SEO content (Groq Llama 3.3) -> return structured JSON to the frontend.

const formidable = require("formidable");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("ffmpeg-static");
const { transcribeAudio, generateSeoContent } = require("./_lib/groq");
const { SYSTEM_PROMPT, buildUserPrompt } = require("./_lib/prompt");

ffmpeg.setFfmpegPath(ffmpegPath);

// Vercel-specific: disable the default body parser so formidable can
// stream the raw multipart upload itself.
const config = {
  api: {
    bodyParser: false,
  },
};

const ALLOWED_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const MAX_FILE_SIZE = 45 * 1024 * 1024; // 45MB safety cap for serverless environments

/**
 * Extracts a mono, 16kHz MP3 audio track from the uploaded video.
 * Lower sample rate keeps the file small and fast to transcribe without
 * hurting Whisper accuracy for speech.
 */
function extractAudio(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioBitrate("64k")
      .format("mp3")
      .on("end", () => resolve(outputPath))
      .on("error", (err) => reject(err))
      .save(outputPath);
  });
}

async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const form = formidable({
    maxFileSize: MAX_FILE_SIZE,
    uploadDir: os.tmpdir(),
    keepExtensions: true,
  });

  let videoPath, audioPath;

  try {
    const [, files] = await form.parse(req);
    const fileField = files.video?.[0];

    if (!fileField) {
      return res.status(400).json({ error: "No video file was uploaded. Field name must be 'video'." });
    }

    if (!ALLOWED_TYPES.includes(fileField.mimetype)) {
      fs.unlinkSync(fileField.filepath);
      return res.status(400).json({ error: "Unsupported file type. Please upload MP4, MOV, or WEBM." });
    }

    videoPath = fileField.filepath;
    audioPath = path.join(os.tmpdir(), `audio-${Date.now()}.mp3`);

    // 1. Extract audio from the video
    await extractAudio(videoPath, audioPath);

    // 2. Transcribe the audio with Groq Whisper
    const audioBuffer = fs.readFileSync(audioPath);
    const transcript = await transcribeAudio(audioBuffer);

    if (!transcript || transcript.trim().length < 5) {
      return res.status(422).json({
        error: "Could not detect clear speech in this video. Try a clip with clearer audio.",
      });
    }

    // 3. Generate the SEO package with Groq's Llama 3.3
    const seoData = await generateSeoContent(SYSTEM_PROMPT, buildUserPrompt(transcript));

    return res.status(200).json({
      transcript,
      seo: seoData,
    });
  } catch (err) {
    console.error("generate.js error:", err);
    return res.status(500).json({ error: err.message || "Something went wrong while processing the video." });
  } finally {
    // Always clean up temp files, even on failure
    [videoPath, audioPath].forEach((p) => {
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch (_) {
          /* ignore cleanup errors */
        }
      }
    });
  }
}

module.exports = handler;
module.exports.config = config;
