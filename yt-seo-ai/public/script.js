// public/script.js
// All client-side logic: file selection, upload with progress, rendering
// the AI results, copy-to-clipboard, and TXT/JSON export.
// No API keys or secrets ever live in this file — everything sensitive stays server-side.

const MAX_FILE_SIZE = 45 * 1024 * 1024; // must match api/generate.js
const ALLOWED_TYPES = ["video/mp4", "video/quicktime", "video/webm"];

// ---- Element refs ----
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("fileInput");
const fileChip = document.getElementById("fileChip");
const fileNameEl = document.getElementById("fileName");
const clearFileBtn = document.getElementById("clearFile");
const processBtn = document.getElementById("processBtn");
const uploadError = document.getElementById("uploadError");

const uploadSection = document.getElementById("upload-section");
const progressSection = document.getElementById("progress-section");
const progressFill = document.getElementById("progressFill");
const progressPct = document.getElementById("progressPct");
const resultsSection = document.getElementById("results");

const regenBtn = document.getElementById("regenBtn");
const exportTxtBtn = document.getElementById("exportTxt");
const exportJsonBtn = document.getElementById("exportJson");
const startOverBtn = document.getElementById("startOverBtn");
const toast = document.getElementById("toast");

let selectedFile = null;
let lastTranscript = "";
let lastSeoData = null;
let toastTimer = null;

// ============================================================
// FILE SELECTION
// ============================================================

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") fileInput.click();
});

["dragover", "dragenter"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  })
);
["dragleave", "drop"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
  })
);
dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer.files?.[0];
  if (file) handleFile(file);
});

fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleFile(file);
});

clearFileBtn.addEventListener("click", () => {
  selectedFile = null;
  fileInput.value = "";
  fileChip.hidden = true;
  processBtn.disabled = true;
});

function handleFile(file) {
  hideError();

  if (!ALLOWED_TYPES.includes(file.type)) {
    showError("Unsupported format. Please upload an MP4, MOV, or WEBM video.");
    return;
  }
  if (file.size > MAX_FILE_SIZE) {
    showError(`File is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max size is 45MB.`);
    return;
  }

  selectedFile = file;
  fileNameEl.textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)}MB`;
  fileChip.hidden = false;
  processBtn.disabled = false;
}

function showError(msg) {
  uploadError.textContent = msg;
  uploadError.hidden = false;
}
function hideError() {
  uploadError.hidden = true;
}

// ============================================================
// UPLOAD + PROCESS
// ============================================================

processBtn.addEventListener("click", () => {
  if (!selectedFile) return;
  runPipeline(selectedFile);
});

function setStep(stepName, state) {
  // state: 'active' | 'done'
  const el = progressSection.querySelector(`[data-step="${stepName}"]`);
  if (!el) return;
  if (state === "active") {
    el.classList.add("active");
    el.classList.remove("done");
  } else if (state === "done") {
    el.classList.remove("active");
    el.classList.add("done");
  }
}

function runPipeline(file) {
  uploadSection.hidden = true;
  progressSection.hidden = false;
  resultsSection.hidden = true;
  progressFill.style.width = "0%";
  progressPct.textContent = "0%";
  buildWaveBars();

  const formData = new FormData();
  formData.append("video", file);

  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/generate");

  setStep("upload", "active");

  // Real upload progress from the browser (covers 0-40% of the bar —
  // the remaining stages happen server-side with no native progress events,
  // so we advance the bar with a gentle simulated crawl for perceived speed).
  xhr.upload.addEventListener("progress", (e) => {
    if (!e.lengthComputable) return;
    const uploadPct = (e.loaded / e.total) * 40;
    updateProgress(uploadPct);
    if (e.loaded === e.total) {
      setStep("upload", "done");
      setStep("audio", "active");
      startSimulatedCrawl();
    }
  });

  xhr.onload = () => {
    stopSimulatedCrawl();
    let data;
    try {
      data = JSON.parse(xhr.responseText);
    } catch (_) {
      return handlePipelineError("The server returned an unexpected response. Please try again.");
    }

    if (xhr.status !== 200) {
      return handlePipelineError(data.error || "Something went wrong while processing your video.");
    }

    setStep("audio", "done");
    setStep("transcribe", "done");
    setStep("seo", "done");
    updateProgress(100);

    lastTranscript = data.transcript;
    lastSeoData = data.seo;

    setTimeout(() => renderResults(data.transcript, data.seo), 400);
  };

  xhr.onerror = () => handlePipelineError("Network error — check your connection and try again.");

  xhr.send(formData);
}

let crawlInterval = null;
function startSimulatedCrawl() {
  // Gently advances 40% -> 92% while waiting on ffmpeg + Groq calls server-side.
  let pct = 40;
  crawlInterval = setInterval(() => {
    pct += Math.random() * 2.5;
    if (pct >= 92) {
      pct = 92;
      clearInterval(crawlInterval);
    }
    updateProgress(pct);
    if (pct > 55) { setStep("audio", "done"); setStep("transcribe", "active"); }
    if (pct > 78) { setStep("transcribe", "done"); setStep("seo", "active"); }
  }, 350);
}
function stopSimulatedCrawl() {
  if (crawlInterval) clearInterval(crawlInterval);
}

function updateProgress(pct) {
  const clamped = Math.min(100, Math.max(0, pct));
  progressFill.style.width = clamped + "%";
  progressPct.textContent = Math.round(clamped) + "%";
}

function buildWaveBars() {
  const wave = document.getElementById("wave");
  wave.innerHTML = "";
  for (let i = 0; i < 24; i++) {
    const bar = document.createElement("span");
    bar.style.animationDelay = `${(i % 8) * 0.08}s`;
    wave.appendChild(bar);
  }
}

function handlePipelineError(message) {
  progressSection.hidden = true;
  uploadSection.hidden = false;
  showError(message);
}

// ============================================================
// RENDER RESULTS
// ============================================================

function renderResults(transcript, seo) {
  progressSection.hidden = true;
  resultsSection.hidden = false;

  document.getElementById("transcriptText").textContent = transcript;

  renderList("titlesList", seo.titles, true);
  renderList("shortsList", seo.shortsTitles, true);
  renderDescriptions(seo.descriptions);
  renderChips("hashtagsCloud", seo.hashtags);
  renderChips("tagsCloud", seo.tags);
  renderThumbnails(seo.thumbnailText, seo.viralHook);
  renderAnalysis(seo);
  renderScore(seo.seoScore, seo.estimatedCTR);

  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderList(elId, items, withCharCount) {
  const el = document.getElementById(elId);
  el.innerHTML = "";
  (items || []).forEach((item) => {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.textContent = item;
    li.appendChild(span);
    if (withCharCount) {
      const count = document.createElement("small");
      count.style.marginLeft = "auto";
      count.style.color = "var(--text-low)";
      count.style.fontFamily = "var(--font-mono)";
      count.style.fontSize = "11px";
      count.style.flexShrink = "0";
      count.textContent = `${item.length}ch`;
      li.appendChild(count);
    }
    el.appendChild(li);
  });
}

function renderDescriptions(descriptions) {
  const el = document.getElementById("descCards");
  el.innerHTML = "";
  (descriptions || []).forEach((desc) => {
    const card = document.createElement("div");
    card.className = "desc-card";
    const p = document.createElement("p");
    p.textContent = desc;
    const count = document.createElement("div");
    count.className = "char-count";
    count.textContent = `${desc.length} characters`;
    card.appendChild(p);
    card.appendChild(count);
    el.appendChild(card);
  });
}

function renderChips(elId, items) {
  const el = document.getElementById(elId);
  el.innerHTML = "";
  (items || []).forEach((tag) => {
    const span = document.createElement("span");
    span.textContent = tag;
    el.appendChild(span);
  });
}

function renderThumbnails(thumbs, hook) {
  const el = document.getElementById("thumbIdeas");
  el.innerHTML = "";
  (thumbs || []).forEach((t) => {
    const div = document.createElement("div");
    div.className = "thumb-idea";
    div.textContent = t;
    el.appendChild(div);
  });
  document.getElementById("hookText").textContent = hook || "—";
}

function renderAnalysis(seo) {
  const el = document.getElementById("analysisGrid");
  el.innerHTML = "";
  const fields = [
    ["Main keyword", seo.mainKeyword],
    ["Target audience", seo.targetAudience, true],
    ["Category", seo.videoCategory],
    ["Search intent", seo.searchIntent],
    ["Suggested filename", seo.suggestedFilename],
    ["Best upload time", seo.suggestedUploadTime, true],
    ["Secondary keywords", (seo.secondaryKeywords || []).join(", "), true],
  ];
  fields.forEach(([label, value, full]) => {
    const item = document.createElement("div");
    item.className = "analysis-item" + (full ? " full" : "");
    item.innerHTML = `<p class="a-label">${label}</p><p class="a-value">${escapeHtml(value || "—")}</p>`;
    el.appendChild(item);
  });

  const tipsList = document.getElementById("tipsList");
  tipsList.innerHTML = "";
  (seo.titleImprovementTips || []).forEach((tip) => {
    const li = document.createElement("li");
    li.textContent = tip;
    tipsList.appendChild(li);
  });
}

function renderScore(score, ctr) {
  const num = Math.max(0, Math.min(100, Number(score) || 0));
  document.getElementById("seoScoreNum").textContent = num;
  document.getElementById("ctrDetail").textContent = `Estimated CTR: ${ctr || "—"}`;

  const circumference = 264;
  const offset = circumference - (circumference * num) / 100;
  const ring = document.getElementById("ringFill");
  requestAnimationFrame(() => {
    ring.style.strokeDashoffset = offset;
  });

  // Color the ring by score band
  ring.style.stroke = num >= 75 ? "#4FD1C5" : num >= 45 ? "#FFB454" : "#FF8080";
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ============================================================
// GENERATE AGAIN
// ============================================================

regenBtn.addEventListener("click", async () => {
  if (!lastTranscript) return;
  regenBtn.disabled = true;
  regenBtn.textContent = "Generating…";

  try {
    const res = await fetch("/api/regenerate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript: lastTranscript }),
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || "Failed to regenerate results.");

    lastSeoData = data.seo;
    renderResults(lastTranscript, data.seo);
    showToast("New variation generated");
  } catch (err) {
    showToast(err.message);
  } finally {
    regenBtn.disabled = false;
    regenBtn.textContent = "↻ Generate again";
  }
});

// ============================================================
// COPY TO CLIPBOARD
// ============================================================

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".copy-btn");
  if (!btn) return;
  const section = btn.dataset.copy;
  const text = buildCopyText(section);
  navigator.clipboard.writeText(text).then(() => {
    btn.classList.add("copied");
    const original = btn.textContent;
    btn.textContent = "Copied ✓";
    setTimeout(() => {
      btn.classList.remove("copied");
      btn.textContent = original;
    }, 1500);
  });
});

function buildCopyText(section) {
  if (!lastSeoData) return "";
  const seo = lastSeoData;
  switch (section) {
    case "transcript":
      return lastTranscript;
    case "titles":
      return [
        "LONG-FORM TITLES:",
        ...(seo.titles || []),
        "",
        "SHORTS TITLES:",
        ...(seo.shortsTitles || []),
      ].join("\n");
    case "descriptions":
      return (seo.descriptions || []).join("\n\n---\n\n");
    case "hashtags":
      return (seo.hashtags || []).join(" ");
    case "tags":
      return (seo.tags || []).join(", ");
    case "thumbnail":
      return [
        "THUMBNAIL TEXT IDEAS:",
        ...(seo.thumbnailText || []),
        "",
        "VIRAL HOOK:",
        seo.viralHook || "",
      ].join("\n");
    case "analysis":
      return [
        `Main keyword: ${seo.mainKeyword}`,
        `Secondary keywords: ${(seo.secondaryKeywords || []).join(", ")}`,
        `Target audience: ${seo.targetAudience}`,
        `Category: ${seo.videoCategory}`,
        `Search intent: ${seo.searchIntent}`,
        `SEO score: ${seo.seoScore}/100`,
        `Estimated CTR: ${seo.estimatedCTR}`,
        `Suggested filename: ${seo.suggestedFilename}`,
        `Suggested upload time: ${seo.suggestedUploadTime}`,
        "",
        "Title improvement tips:",
        ...(seo.titleImprovementTips || []).map((t) => `- ${t}`),
      ].join("\n");
    default:
      return "";
  }
}

function showToast(msg) {
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 2200);
}

// ============================================================
// EXPORT
// ============================================================

exportTxtBtn.addEventListener("click", () => {
  if (!lastSeoData) return;
  const seo = lastSeoData;
  const content = [
    "YT SEO AI — RESULTS",
    "=".repeat(40),
    "",
    "TRANSCRIPT:",
    lastTranscript,
    "",
    "=".repeat(40),
    buildCopyText("titles"),
    "",
    "=".repeat(40),
    "DESCRIPTIONS:",
    buildCopyText("descriptions"),
    "",
    "=".repeat(40),
    "HASHTAGS:",
    buildCopyText("hashtags"),
    "",
    "=".repeat(40),
    "TAGS:",
    buildCopyText("tags"),
    "",
    "=".repeat(40),
    buildCopyText("thumbnail"),
    "",
    "=".repeat(40),
    "SEO ANALYSIS:",
    buildCopyText("analysis"),
  ].join("\n");

  downloadFile(content, "yt-seo-results.txt", "text/plain");
});

exportJsonBtn.addEventListener("click", () => {
  if (!lastSeoData) return;
  const payload = { transcript: lastTranscript, seo: lastSeoData };
  downloadFile(JSON.stringify(payload, null, 2), "yt-seo-results.json", "application/json");
});

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================
// START OVER
// ============================================================

startOverBtn.addEventListener("click", () => {
  selectedFile = null;
  lastTranscript = "";
  lastSeoData = null;
  fileInput.value = "";
  fileChip.hidden = true;
  processBtn.disabled = true;
  hideError();
  resultsSection.hidden = true;
  uploadSection.hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
});
