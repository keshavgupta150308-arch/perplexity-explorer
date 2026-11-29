"use strict";

/* ==================================================================
   1. SETTINGS & CONFIGURATION
   ================================================================== */
const API_BASE = "https://api.groq.com/openai/v1";
const KEY_STORAGE_NAME = "groq-playground-key";

// High-performance Groq & Open Source models
const FALLBACK_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "deepseek-r1-distill-llama-70b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "mixtral-8x7b-32768",
  "gemma2-9b-it"
];

const PREFERRED_DEFAULT_MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "deepseek-r1-distill-llama-70b"
];

// Hide audio / whisper / safety classifiers from chat dropdown
const NON_CHAT_MODEL_PATTERN = /whisper|tts|orpheus|playai|prompt-guard|llama-guard/i;

// Presets Library
const PRESETS = {
  sentiment: [
    "Classify the sentiment of each review.",
    "",
    "Input: The battery lasts all day, love it.",
    "Output: positive",
    "",
    "Input: Screen cracked after one week.",
    "Output: negative",
    "",
    "Input: The camera is decent for the price.",
    "Output:"
  ].join("\n"),

  "math-cot": [
    "Solve the following word problem. Let's think step by step to find the answer:",
    "",
    "Problem: Roger has 5 tennis balls. He buys 2 more cans of tennis balls. Each can has 3 tennis balls. How many tennis balls does he have now?",
    "Reasoning:"
  ].join("\n"),

  "json-extract": [
    "Extract the personal information from the following text into a valid JSON object.",
    "Do not include any explanation or extra text outside the JSON.",
    "",
    "Text: Sarah Connor is a 29-year-old software engineer living in Los Angeles, California. Her email is sarah.c@techcorp.io.",
    "Output format: JSON with keys (name, age, occupation, city, state, email)."
  ].join("\n"),

  translation: [
    "Translate the English phrase to French.",
    "",
    "English: Good morning -> French: Bonjour",
    "English: Thank you very much -> French: Merci beaucoup",
    "English: Where is the train station? -> French:"
  ].join("\n"),

  "role-coder": [
    "You are an expert Senior Python & Rust Systems Engineer.",
    "Review the following code snippet for memory safety, concurrency race conditions, and performance bottlenecks.",
    "Provide actionable bullets with corrected code."
  ].join("\n"),

  "negative-constraint": [
    "Write a short summary of quantum computing for a high school student.",
    "Never use the word 'qubit', 'superposition', or 'entanglement'.",
    "Do not exceed 3 sentences."
  ].join("\n")
};

const DEFAULT_PROMPT = PRESETS.sentiment;

/* ==================================================================
   2. CAPABILITY MAP
   ================================================================== */
const CAPABILITY_RULES = [
  { prefix: "openai/gpt-oss",           reasoning: "always",   effort: "low", webSearch: true },
  { prefix: "deepseek-r1",              reasoning: "always",   effort: null,  webSearch: false },
  { prefix: "qwen/qwen3",               reasoning: "optional", effort: null,  webSearch: false },
  { prefix: "minimaxai/minimax-m2",     reasoning: "always",   effort: null,  webSearch: false },
  { prefix: "meta-models/muse-spark",   reasoning: "always",   effort: "low", webSearch: false },
];
const NO_CAPABILITIES = { reasoning: "none", effort: null, webSearch: false };

function getCapabilities(modelId) {
  if (!modelId) return NO_CAPABILITIES;
  return CAPABILITY_RULES.find(rule => modelId.startsWith(rule.prefix)) || NO_CAPABILITIES;
}

/* ==================================================================
   3. APP STATE
   ================================================================== */
let conversation = [];          // [{role, content}]
let isStreaming = false;
let abortController = null;
let modelsLoadedForKey = null;
let modelsRequest = null;
let wantsReasoning = false;
let wantsWebSearch = false;
let replyCounter = 0;
let lastSentPrompt = "";

const $ = id => document.getElementById(id);

/* ==================================================================
   4. API KEY & AUTHENTICATION
   ================================================================== */
function getKey() {
  return $("apiKey").value.trim();
}

function isDemoMode() {
  return $("demoMode").checked;
}

function saveKeyIfRemembered() {
  try {
    const key = getKey();
    if ($("rememberKey").checked && key) {
      sessionStorage.setItem(KEY_STORAGE_NAME, key);
    } else {
      sessionStorage.removeItem(KEY_STORAGE_NAME);
    }
  } catch (e) {
    // SessionStorage restricted
  }
}

function restoreKey() {
  try {
    const saved = sessionStorage.getItem(KEY_STORAGE_NAME);
    if (saved) {
      $("apiKey").value = saved;
      $("rememberKey").checked = true;
    }
  } catch (e) {}
}

$("apiKey").addEventListener("input", () => {
  saveKeyIfRemembered();
  if (getKey()) {
    $("demoMode").checked = false;
    updateLiveBadge();
  }
});

$("rememberKey").addEventListener("change", saveKeyIfRemembered);

$("apiKey").addEventListener("blur", () => {
  if (getKey()) ensureModelsLoaded();
});

$("clearKey").addEventListener("click", () => {
  $("apiKey").value = "";
  saveKeyIfRemembered();
  modelsLoadedForKey = null;
  fillModelDropdown(FALLBACK_MODELS, true);
  $("modelsStatus").textContent = "Default models — enter API key to fetch live models";
  updateLiveBadge();
});

$("toggleKeyVisibility").addEventListener("click", () => {
  const input = $("apiKey");
  if (input.type === "password") {
    input.type = "text";
    $("toggleKeyVisibility").textContent = "🔒";
  } else {
    input.type = "password";
    $("toggleKeyVisibility").textContent = "👁";
  }
});

$("demoMode").addEventListener("change", () => {
  updateLiveBadge();
});

function updateLiveBadge() {
  const badge = $("liveBadge");
  const text = $("liveBadgeText");
  if (isDemoMode() && !getKey()) {
    text.textContent = "DEMO — simulated stream";
    badge.style.borderColor = "var(--amber)";
    badge.style.color = "var(--amber)";
    badge.style.background = "var(--amber-dim)";
    badge.querySelector(".pulsing-dot").style.background = "var(--amber)";
  } else {
    text.textContent = "● LIVE — real API calls";
    badge.style.borderColor = "var(--green)";
    badge.style.color = "var(--green)";
    badge.style.background = "var(--green-dim)";
    badge.querySelector(".pulsing-dot").style.background = "var(--green)";
  }
}

/* ==================================================================
   5. SLIDERS & FORM CONTROLS
   ================================================================== */
function linkSlider(rangeId, boxId) {
  const range = $(rangeId), box = $(boxId);
  range.addEventListener("input", () => { box.value = range.value; });
  box.addEventListener("input", () => { range.value = box.value; });
  box.addEventListener("change", () => { box.value = range.value; });
}
linkSlider("tempRange", "tempBox");
linkSlider("maxRange", "maxBox");

// Character counter & auto-resize
$("prompt").addEventListener("input", () => {
  const len = $("prompt").value.length;
  $("promptCharCount").textContent = len + (len === 1 ? " char" : " chars");
  schedulePromptAnalysis();
});

$("clearPromptBtn").addEventListener("click", () => {
  $("prompt").value = "";
  $("promptCharCount").textContent = "0 chars";
  schedulePromptAnalysis();
  $("prompt").focus();
});

// Presets Dropdown
$("presetSelect").addEventListener("change", e => {
  const val = e.target.value;
  if (PRESETS[val]) {
    $("prompt").value = PRESETS[val];
    $("promptCharCount").textContent = $("prompt").value.length + " chars";
    schedulePromptAnalysis();
    $("prompt").focus();
  }
  e.target.value = ""; // Reset dropdown header
});

/* ==================================================================
   6. MODEL SELECTION & CAPABILITY GATING
   ================================================================== */
function ensureModelsLoaded() {
  const key = getKey();
  if (key && key !== modelsLoadedForKey) {
    modelsLoadedForKey = key;
    modelsRequest = loadModels(key);
  }
  return modelsRequest;
}

async function loadModels(key) {
  $("modelsStatus").textContent = "Querying Groq models…";
  try {
    const resp = await fetch(API_BASE + "/models", {
      headers: { Authorization: "Bearer " + key }
    });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    const json = await resp.json();
    const ids = json.data
      .filter(m => m.active !== false && !NON_CHAT_MODEL_PATTERN.test(m.id))
      .map(m => m.id)
      .sort();
    if (ids.length === 0) throw new Error("No chat models returned");
    fillModelDropdown(ids, false);
    $("modelsStatus").textContent = ids.length + " live models loaded";
  } catch (err) {
    fillModelDropdown(FALLBACK_MODELS, true);
    $("modelsStatus").textContent = "Default models (" + err.message + ")";
  }
}

function fillModelDropdown(ids, isFallback) {
  const select = $("model");
  const previous = select.value;
  select.innerHTML = "";
  const group = document.createElement("optgroup");
  group.label = isFallback ? "Popular Models (Ready to use)" : "Live Models from Groq API";
  
  for (const id of ids) {
    const caps = getCapabilities(id);
    const extras = [];
    if (caps.reasoning !== "none") extras.push("thinking");
    if (caps.webSearch) extras.push("web search");
    const label = id + (extras.length ? "  · " + extras.join(", ") : "");
    const option = new Option(label, id);
    group.append(option);
  }
  select.append(group);

  const choice = [previous, ...PREFERRED_DEFAULT_MODELS].find(id => ids.includes(id))
    || ids.find(id => getCapabilities(id).reasoning === "none")
    || ids[0];
  select.value = choice;
  applyCapabilityGating();
}

function applyCapabilityGating() {
  const caps = getCapabilities($("model").value);

  const reasoning = $("reasoning");
  if (caps.reasoning === "none") {
    reasoning.checked = false;
    reasoning.disabled = true;
    $("reasoningReason").textContent = "This model does not feature a dedicated reasoning mode.";
  } else if (caps.reasoning === "always") {
    reasoning.checked = true;
    reasoning.disabled = true;
    $("reasoningReason").textContent = "This model always thinks — reasoning is built into every pass.";
  } else {
    reasoning.disabled = false;
    reasoning.checked = wantsReasoning;
    $("reasoningReason").textContent = "";
  }

  const web = $("webSearch");
  if (!caps.webSearch) {
    web.checked = false;
    web.disabled = true;
    $("webSearchReason").textContent = "Web search tool is only supported on GPT-OSS models.";
  } else {
    web.disabled = false;
    web.checked = wantsWebSearch;
    $("webSearchReason").textContent = "";
  }
}

$("model").addEventListener("change", applyCapabilityGating);
$("reasoning").addEventListener("change", e => { wantsReasoning = e.target.checked; });
$("webSearch").addEventListener("change", e => { wantsWebSearch = e.target.checked; });

/* ==================================================================
   7. PROMPT ANALYSIS ENGINE (Client-Side, No API Call)
   ================================================================== */
function findAnsweredPairs(lines, questionPattern, answerPattern) {
  const found = [];
  let unanswered = 0, open = false;
  for (const line of lines) {
    if (questionPattern.test(line)) {
      open = true;
      continue;
    }
    const m = line.match(answerPattern);
    if (m && open) {
      open = false;
      if (m[1].trim()) found.push(line.trim());
      else unanswered++;
    }
  }
  return { found, unanswered };
}

function normalizePrompt(text) {
  return text
    .replace(/\*\*/g, "")
    .replace(/[ \t]+((?:Output|Answer|Label|Sentiment|Category|Result|Response)\s*:)/gi, "\n$1")
    .replace(/^(\s*Q\s*:.*?)[ \t]+(A\s*:)/gm, "$1\n$2");
}

function findLabelledPairs(lines) {
  const labelled = [];
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z][A-Za-z ]{0,24}?)\s*:(.*)$/);
    if (m) labelled.push({ name: m[1], key: m[1].toLowerCase() });
  }
  const timesSeen = {};
  for (const l of labelled) timesSeen[l.key] = (timesSeen[l.key] || 0) + 1;

  let best = { found: [], unanswered: 0, names: null };
  for (let i = 0; i + 1 < labelled.length; i++) {
    const q = labelled[i], a = labelled[i + 1];
    if (q.key === a.key || timesSeen[q.key] < 2) continue;
    const result = findAnsweredPairs(lines,
      new RegExp("^\\s*" + q.key + "\\s*:", "i"),
      new RegExp("^\\s*" + a.key + "\\s*:(.*)$", "i")
    );
    if (result.found.length > best.found.length) {
      best = { ...result, names: [q.name, a.name] };
    }
  }
  return best;
}

function analyzePrompt(rawText) {
  const text = normalizePrompt(rawText);
  const lines = text.split("\n");

  const io = findAnsweredPairs(lines, /^\s*Input\s*:/i, /^\s*Output\s*:(.*)$/i);
  const qa = findAnsweredPairs(lines, /^\s*Q\s*:/i, /^\s*A\s*:(.*)$/i);
  const labelled = findLabelledPairs(lines);
  const arrows = lines.filter(l => /\S\s*(->|=>)\s*\S/.test(l)).map(l => l.trim());
  const quoted = text.match(/"[^"\n]+"\s*(->|=>)\s*"[^"\n]+"/g) || [];
  const blocks = text.split(/^\s*(?:###|---)\s*$/m).filter(b => b.trim());
  const blockExamples = blocks.length > 1 ? blocks.length - 1 : 0;

  const exampleRules = [
    { label: "Input: / Output: pairs with an answer", count: io.found.length, quotes: io.found,
      extra: io.unanswered ? io.unanswered + " pending Output: ignored — that is the current question." : "" },
    { label: "Q: / A: pairs with an answer", count: qa.found.length, quotes: qa.found,
      extra: qa.unanswered ? qa.unanswered + " pending A: ignored — that is the current query." : "" },
    { label: labelled.names
        ? 'Labelled pairs "' + labelled.names[0] + ':" / "' + labelled.names[1] + ':" with an answer'
        : "Other labelled pairs (e.g. Review: / Sentiment:)",
      count: labelled.found.length, quotes: labelled.found,
      extra: labelled.unanswered ? labelled.unanswered + " empty answer ignored." : "" },
    { label: "Lines with mapping arrows (-> or =>)", count: arrows.length, quotes: arrows, extra: "" },
    { label: 'Quoted pairs like "x" -> "y"', count: quoted.length, quotes: quoted, extra: "" },
    { label: "Delimiter blocks separated by ### or ---", count: blockExamples,
      quotes: blockExamples ? [blocks.length + " blocks detected"] : [],
      extra: blockExamples ? "Every block except the trailing one counts as an example." : "" },
  ];

  const techniqueRules = [
    { label: "Chain-of-Thought", pattern: /think step by step|let'?s think|reasoning:/i },
    { label: "Role prompting",   pattern: /you are an?\b|act as|pretend you are/i },
    { label: "Negative constraint", pattern: /\b(do not|never|avoid|without)\b/i },
    { label: "Format constraint",   pattern: /\b(json|table|bullets?|markdown|csv)\b/i },
  ].map(rule => {
    const m = text.match(rule.pattern);
    return { label: rule.label, fired: !!m, quotes: m ? [m[0]] : [] };
  });

  const exampleCount = Math.max(...exampleRules.map(r => r.count));
  return { exampleCount, exampleRules, techniqueRules };
}

function renderPromptAnalysis() {
  const boxText = $("prompt").value;
  const useLastSent = !boxText.trim() && lastSentPrompt;
  $("analysisSource").textContent = useLastSent
    ? "Prompt box is empty — analysing the last submitted prompt."
    : "Analysing prompt in real-time as you type.";
  
  const result = analyzePrompt(useLastSent ? lastSentPrompt : boxText);
  const n = result.exampleCount;
  $("verdict").textContent = n === 0 ? "ZERO-SHOT" : n === 1 ? "ONE-SHOT" : "FEW-SHOT (" + n + ")";

  const chips = $("chips");
  chips.innerHTML = "";
  for (const t of result.techniqueRules.filter(t => t.fired)) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = t.label;
    chips.append(chip);
  }

  const list = $("whyList");
  list.innerHTML = "";
  for (const r of result.exampleRules) {
    addWhyItem(list, r.count > 0, r.label + (r.count > 0 ? ": " + r.count : ": none found"), r.quotes, r.extra);
  }
  for (const t of result.techniqueRules) {
    addWhyItem(list, t.fired, t.label + (t.fired ? "" : ": not detected"), t.quotes, "");
  }
}

function addWhyItem(list, fired, label, quotes, extra) {
  const li = document.createElement("li");
  if (!fired) li.className = "off";
  li.append((fired ? "✓ " : "✗ ") + label);
  if (fired && quotes.length) {
    li.append(" — ");
    quotes.slice(0, 3).forEach((text, i) => {
      if (i > 0) li.append(", ");
      const q = document.createElement("q");
      q.textContent = text.length > 45 ? text.slice(0, 45) + "…" : text;
      li.append(q);
    });
    if (quotes.length > 3) li.append(" +" + (quotes.length - 3) + " more");
  }
  if (extra) {
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = extra;
    li.append(note);
  }
  list.append(li);
}

let analysisTimer = null;
function schedulePromptAnalysis() {
  clearTimeout(analysisTimer);
  analysisTimer = setTimeout(renderPromptAnalysis, 250);
}

/* ==================================================================
   8. MARKDOWN RENDERER
   ================================================================== */
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
             .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderMarkdown(source) {
  const parts = escapeHtml(source).split("```");
  return parts.map((part, i) => {
    if (i % 2 === 0) return renderTextBlocks(part);
    const newline = part.indexOf("\n");
    const code = newline === -1 ? part : part.slice(newline + 1);
    return '<div class="code-wrap"><button class="btn small copy-code">Copy</button>' +
           "<pre><code>" + code.replace(/\n$/, "") + "</code></pre></div>";
  }).join("");
}

function renderTextBlocks(text) {
  let html = "", listType = null, paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) html += "<p>" + paragraph.map(renderInline).join("<br>") + "</p>";
    paragraph = [];
  };
  const closeList = () => { if (listType) html += "</" + listType + ">"; listType = null; };
  const openList = type => { if (listType !== type) { closeList(); html += "<" + type + ">"; listType = type; } };

  for (const line of text.split("\n")) {
    let m;
    if ((m = line.match(/^\s*(#{1,4})\s+(.*)$/))) {
      flushParagraph(); closeList();
      const tag = m[1].length <= 2 ? "h3" : "h4";
      html += "<" + tag + ">" + renderInline(m[2]) + "</" + tag + ">";
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      flushParagraph(); openList("ul");
      html += "<li>" + renderInline(m[1]) + "</li>";
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushParagraph(); openList("ol");
      html += "<li>" + renderInline(m[1]) + "</li>";
    } else if (line.trim() === "") {
      flushParagraph(); closeList();
    } else {
      closeList(); paragraph.push(line);
    }
  }
  flushParagraph(); closeList();
  return html;
}

function renderInline(text) {
  return text.split(/(`[^`]+`)/).map((piece, i) =>
    i % 2 === 1
      ? "<code>" + piece.slice(1, -1) + "</code>"
      : piece.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  ).join("");
}

/* ==================================================================
   9. REQUEST BODY BUILDER
   ================================================================== */
function getStopSequences() {
  return $("stopSeq").value.split(",").map(s => s.trim()).filter(Boolean).slice(0, 4);
}

function buildRequestBody(pendingUserText) {
  const model = $("model").value;
  const caps = getCapabilities(model);

  const messages = [];
  const systemPrompt = $("systemPrompt").value.trim();
  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }

  for (const m of conversation) {
    messages.push({ role: m.role, content: m.content });
  }
  if (pendingUserText) {
    messages.push({ role: "user", content: pendingUserText });
  }

  const body = {
    model,
    messages,
    temperature: Number($("tempRange").value),
    max_completion_tokens: Number($("maxRange").value),
  };

  const stop = getStopSequences();
  if (stop.length) body.stop = stop;

  if (caps.reasoning === "optional") {
    if ($("reasoning").checked) body.reasoning_format = "parsed";
    else body.reasoning_effort = "none";
  } else if (caps.reasoning === "always") {
    body.include_reasoning = true;
    if (caps.effort) body.reasoning_effort = caps.effort;
  }

  if (caps.webSearch && $("webSearch").checked) {
    body.tools = [{ type: "browser_search" }];
  }

  body.stream = true;
  body.stream_options = { include_usage: true };
  return body;
}

/* ==================================================================
   10. TRANSMISSION & STREAMING ENGINE
   ================================================================== */
async function send() {
  const key = getKey();
  const text = $("prompt").value;
  const demo = isDemoMode();

  if (!key && !demo) {
    addNotice("Enter a Groq API key (or check 'Use Simulated Demo Mode') to test.");
    $("apiKey").focus();
    return;
  }
  if (!text.trim()) return;

  if (key) await ensureModelsLoaded();

  conversation.push({ role: "user", content: text });
  addUserBubble(text);
  lastSentPrompt = text;
  $("prompt").value = "";
  $("promptCharCount").textContent = "0 chars";
  schedulePromptAnalysis();

  const body = buildRequestBody();
  const view = createAssistantBubble(body);
  const run = { answer: "", thinking: "", sources: [], usage: null, finishReason: null, firstAnswerAt: null };
  const startedAt = performance.now();

  setStatus(view, body.tools ? "Searching the web..." : "Waiting for the first token...");
  setStreaming(true);
  abortController = new AbortController();

  if (demo && !key) {
    // Run Simulated Stream
    try {
      await runSimulatedStream(text, body, run, view, startedAt);
      finishReply(view, run, startedAt, false);
    } catch (err) {
      if (err.name === "AbortError") {
        finishReply(view, run, startedAt, true);
      } else {
        showError(view, err);
      }
    } finally {
      setStreaming(false);
      abortController = null;
    }
    return;
  }

  // Real Groq API Live Call
  try {
    const resp = await fetch(API_BASE + "/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: abortController.signal,
    });

    showRateLimit(resp.headers);
    if (!resp.ok) throw await apiErrorFrom(resp);

    await readStream(resp, chunk => handleChunk(chunk, run, view));
    finishReply(view, run, startedAt, false);
  } catch (err) {
    if (err.name === "AbortError") {
      finishReply(view, run, startedAt, true);
    } else {
      showError(view, err);
      if (view.el.isConnected) forgetUnansweredQuestion();
    }
  } finally {
    setStreaming(false);
    abortController = null;
  }
}

// SSE stream processor
async function readStream(resp, onChunk) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) processSseLine(line, onChunk);
  }
  processSseLine(buffer, onChunk);
}

function processSseLine(line, onChunk) {
  line = line.trim();
  if (!line.startsWith("data:")) return;
  const data = line.slice(5).trim();
  if (data === "[DONE]") return;
  let chunk;
  try { chunk = JSON.parse(data); } catch (e) { return; }
  onChunk(chunk);
}

function handleChunk(chunk, run, view) {
  if (chunk.error) throw makeApiError(0, chunk.error.message || "Error received in stream");

  const usage = (chunk.x_groq && chunk.x_groq.usage) || chunk.usage;
  if (usage) run.usage = usage;

  const choice = chunk.choices && chunk.choices[0];
  if (!choice) return;
  const delta = choice.delta || {};

  if (delta.executed_tools) handleExecutedTools(delta.executed_tools, run, view);

  // DeepSeek / GPT-OSS Reasoning tokens
  const reasoningDelta = delta.reasoning || delta.reasoning_content;
  if (reasoningDelta) {
    run.thinking += reasoningDelta;
    view.thinking.hidden = false;
    if (run.firstAnswerAt === null) view.thinking.open = true;
    view.thinkingText.textContent = run.thinking;
    view.thinkingText.scrollTop = view.thinkingText.scrollHeight;
    if (!run.sources.length && view.status.textContent.startsWith("Waiting")) view.status.hidden = true;
  }

  // Answer tokens
  if (delta.content) {
    if (run.firstAnswerAt === null) {
      run.firstAnswerAt = performance.now();
      view.thinking.open = false; // Auto-collapse thinking when output starts
      view.status.hidden = true;
    }
    run.answer += delta.content;
    renderAnswer(view, run);
  }

  if (choice.finish_reason) run.finishReason = choice.finish_reason;
  scrollTranscript();
}

function handleExecutedTools(tools, run, view) {
  for (const tool of tools) {
    const results = (tool.search_results && tool.search_results.results) || [];
    if (results.length === 0) { setStatus(view, "Searching web index…"); continue; }
    for (const r of results) {
      if (!r || !r.url || run.sources.some(s => s.url === r.url)) continue;
      run.sources.push({ title: r.title || String(r.url), url: String(r.url) });
    }
    renderSources(view, run.sources);
  }
}

// Simulated Demo Mode Streamer
async function runSimulatedStream(userText, body, run, view, startedAt) {
  const isReasoning = $("reasoning").checked;
  const delay = ms => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (abortController) {
      abortController.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      });
    }
  });

  // Simulated Thinking Phase
  if (isReasoning) {
    setStatus(view, "Reasoning through problem…");
    view.thinking.hidden = false;
    view.thinking.open = true;
    const thoughts = [
      "Analyzing input parameters and prompt format...",
      "\nDetecting prompt constraints: few-shot patterns and direct output requirements.",
      "\nEvaluating probability distribution over candidate token continuations...",
      "\nFinalizing candidate response for optimal accuracy."
    ];
    for (const step of thoughts) {
      await delay(180);
      run.thinking += step;
      view.thinkingText.textContent = run.thinking;
    }
  }

  // First answer token
  await delay(120);
  run.firstAnswerAt = performance.now();
  view.thinking.open = false;
  view.status.hidden = true;

  // Generate appropriate mock reply
  let mockReply = "";
  if (/classify.*sentiment|input:.*output:/i.test(userText)) {
    mockReply = "positive";
  } else if (/math|solve|roger/i.test(userText)) {
    mockReply = "1. Roger begins with 5 tennis balls.\n2. He buys 2 cans containing 3 tennis balls each: 2 × 3 = 6 tennis balls.\n3. In total: 5 + 6 = 11 tennis balls.\n\n**Answer:** 11";
  } else if (/json/i.test(userText)) {
    mockReply = "```json\n{\n  \"name\": \"Sarah Connor\",\n  \"age\": 29,\n  \"occupation\": \"software engineer\",\n  \"city\": \"Los Angeles\",\n  \"state\": \"California\",\n  \"email\": \"sarah.c@techcorp.io\"\n}\n```";
  } else if (/translate/i.test(userText)) {
    mockReply = "Où est la gare ?";
  } else {
    mockReply = "Here is the response generated based on your prompt and hyperparameter configuration.\n\n* **Model:** " + body.model + "\n* **Sampling Temperature:** " + body.temperature + "\n* **Context:** " + userText.slice(0, 60) + (userText.length > 60 ? "…" : "");
  }

  const words = mockReply.split(" ");
  for (let i = 0; i < words.length; i++) {
    await delay(35);
    run.answer += (i === 0 ? "" : " ") + words[i];
    renderAnswer(view, run);
    scrollTranscript();
  }

  run.finishReason = "stop";
  run.usage = {
    prompt_tokens: Math.max(12, Math.round(userText.length / 4)),
    completion_tokens: Math.max(8, Math.round(run.answer.length / 4) + (isReasoning ? 32 : 0)),
    total_tokens: 0,
    completion_tokens_details: {
      reasoning_tokens: isReasoning ? 32 : 0
    }
  };
  run.usage.total_tokens = run.usage.prompt_tokens + run.usage.completion_tokens;
}

function finishReply(view, run, startedAt, stoppedByUser) {
  const endedAt = performance.now();
  renderAnswer(view, run);

  if (view.el.isConnected) {
    if (run.answer.trim()) conversation.push({ role: "assistant", content: run.answer });
    else forgetUnansweredQuestion();
  }

  let badgeText, amber = false;
  if (stoppedByUser) {
    badgeText = "stopped: cancelled by user";
  } else if (run.finishReason === "length") {
    badgeText = "stopped: hit max tokens (" + view.maxTokens + ")";
    amber = true;
  } else if (run.finishReason === "stop") {
    badgeText = "stopped: end of sequence";
  } else if (!run.finishReason) {
    badgeText = "stopped: complete";
  } else {
    badgeText = "stopped: " + run.finishReason;
  }
  view.badge.textContent = badgeText;
  view.badge.className = "badge" + (amber ? " amber" : "");
  view.badge.hidden = false;

  if (!stoppedByUser && run.finishReason === "length" && !run.answer.trim()) {
    view.warning.textContent = "No answer emitted — the entire token budget was spent thinking. Increase Max tokens slider.";
    view.warning.hidden = false;
  }

  if (run.thinking) {
    const n = reasoningTokensOf(run.usage);
    view.thinkingSummary.textContent = n === null
      ? "Thinking (click to toggle)"
      : "Thinking (" + n + " reasoning tokens, click to toggle)";
  }

  if (run.sources.length) {
    setStatus(view, "Searched the web — " + run.sources.length + " sources cited", true);
  } else if (view.searchRequested && !stoppedByUser) {
    setStatus(view, "Web search active; no external sources required.", true);
  } else {
    view.status.hidden = true;
  }

  view.copyBtn.hidden = false;
  view.copyBtn.onclick = () => copyText(run.answer, view.copyBtn);

  showSpeed(run, startedAt, endedAt);
  showUsage(run.usage);
  scrollTranscript();
}

function forgetUnansweredQuestion() {
  const last = conversation[conversation.length - 1];
  if (last && last.role === "user") conversation.pop();
}

/* ==================================================================
   11. CHAT BUBBLE DOM CREATOR
   ================================================================== */
function addUserBubble(text) {
  const el = document.createElement("div");
  el.className = "msg user";
  el.textContent = text;
  $("transcript").append(el);
  scrollTranscript();
}

function addNotice(text) {
  const el = document.createElement("div");
  el.className = "notice";
  el.textContent = text;
  $("transcript").append(el);
  scrollTranscript();
}

function createAssistantBubble(body) {
  const id = "reply-" + (++replyCounter);
  const el = document.createElement("div");
  el.className = "msg assistant";
  el.innerHTML =
    '<details class="request"><summary>Request payload (exact JSON body POSTed)</summary><pre></pre></details>' +
    '<div class="meta"></div>' +
    '<div class="status" hidden></div>' +
    '<details class="thinking" hidden><summary>Thinking...</summary><div class="thinking-text"></div></details>' +
    '<div class="answer"></div>' +
    '<div class="sources"></div>' +
    '<div class="warning" hidden></div>' +
    '<div class="error" hidden></div>' +
    '<div class="msg-footer"><span class="badge" hidden></span><button class="btn small" hidden>Copy Reply</button></div>';
  
  el.querySelector(".request pre").textContent = JSON.stringify(body, null, 2);
  el.querySelector(".meta").textContent =
    body.model + " · temp " + body.temperature + " · max " + body.max_completion_tokens;
  
  $("transcript").append(el);
  scrollTranscript();

  const q = selector => el.querySelector(selector);
  return {
    id, el,
    maxTokens: body.max_completion_tokens,
    searchRequested: !!body.tools,
    status: q(".status"),
    thinking: q(".thinking"),
    thinkingSummary: q(".thinking summary"),
    thinkingText: q(".thinking-text"),
    answer: q(".answer"),
    sources: q(".sources"),
    warning: q(".warning"),
    error: q(".error"),
    badge: q(".badge"),
    copyBtn: q(".msg-footer button"),
  };
}

function setStatus(view, text, done) {
  view.status.textContent = text;
  view.status.className = "status" + (done ? " done" : "");
  view.status.hidden = false;
}

function renderAnswer(view, run) {
  const clean = run.answer.replace(/【[^】]*】/g, "");
  let html = renderMarkdown(clean);
  if (run.sources.length && clean.trim()) {
    html += '<p class="note" style="margin-top:10px;">Sources: ' + run.sources.map((s, i) =>
      '<a class="cite" href="#' + view.id + "-src-" + i + '">[' + (i + 1) + "]</a>").join("") + "</p>";
  }
  view.answer.innerHTML = html;
}

function renderSources(view, sources) {
  view.sources.innerHTML = "";
  sources.forEach((source, i) => {
    const card = document.createElement("a");
    card.className = "source-card";
    card.id = view.id + "-src-" + i;
    if (/^https?:\/\//i.test(source.url)) card.href = source.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.textContent = "[" + (i + 1) + "] " + source.title;
    const host = document.createElement("span");
    host.className = "host";
    host.textContent = hostnameOf(source.url);
    card.append(host);
    view.sources.append(card);
  });
}

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch (e) { return url; }
}

function scrollTranscript() {
  const t = $("transcript");
  t.scrollTop = t.scrollHeight;
}

/* ==================================================================
   12. SPEED & USAGE METRICS
   ================================================================== */
function reasoningTokensOf(usage) {
  const details = usage && usage.completion_tokens_details;
  return details && typeof details.reasoning_tokens === "number" ? details.reasoning_tokens : null;
}

function showSpeed(run, startedAt, endedAt) {
  $("speedTtft").textContent = run.firstAnswerAt ? Math.round(run.firstAnswerAt - startedAt) : "–";
  $("speedTotal").textContent = ((endedAt - startedAt) / 1000).toFixed(2);
  const u = run.usage;
  let tps = "–";
  if (u && u.completion_tokens && u.completion_time) {
    tps = Math.round(u.completion_tokens / u.completion_time);
  } else if (u && u.completion_tokens && run.firstAnswerAt) {
    tps = Math.round(u.completion_tokens / ((endedAt - run.firstAnswerAt) / 1000));
  }
  $("speedTps").textContent = tps;
}

function showUsage(usage) {
  const fmt = n => (typeof n === "number" ? n.toLocaleString() : "not reported");
  if (!usage) {
    for (const id of ["useInput", "useReasoning", "useOutput", "useTotal"]) $(id).textContent = "not reported";
    return;
  }
  const reasoning = reasoningTokensOf(usage);
  $("useInput").textContent = fmt(usage.prompt_tokens);
  $("useReasoning").textContent = fmt(reasoning);
  $("useOutput").textContent = fmt(reasoning === null ? usage.completion_tokens : usage.completion_tokens - reasoning);
  $("useTotal").textContent = fmt(usage.total_tokens);
}

function showRateLimit(headers) {
  const remaining = headers.get("x-ratelimit-remaining-tokens");
  const reset = headers.get("x-ratelimit-reset-tokens");
  const cell = $("useLeft");
  if (remaining === null) {
    cell.textContent = "not reported";
    cell.className = "num";
    $("useReset").textContent = "";
    return;
  }
  cell.textContent = Number(remaining).toLocaleString();
  cell.className = "num" + (Number(remaining) < 1000 ? " amber" : "");
  $("useReset").textContent = reset ? "resets in " + reset : "";
}

function resetInsightPanels() {
  for (const id of ["speedTtft", "speedTotal", "speedTps", "useInput", "useReasoning", "useOutput", "useTotal"]) {
    $(id).textContent = "–";
  }
  $("useLeft").textContent = "–";
  $("useReset").textContent = "";
}

/* ==================================================================
   13. ERROR HANDLING
   ================================================================== */
function makeApiError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function apiErrorFrom(resp) {
  let message = resp.statusText || "Request failed";
  try {
    const text = await resp.text();
    try { message = JSON.parse(text).error.message || text; }
    catch (e) { message = text || message; }
  } catch (e) {}
  return makeApiError(resp.status, message);
}

function friendlyError(status, message) {
  const m = (message || "").toLowerCase();
  if (status === 401) return "The provided API key was rejected. Please verify it at console.groq.com.";
  if (status === 429) return "Rate limit reached — you exceeded your free-tier tokens/minute. Wait a moment or lower Max Tokens.";
  if (status === 413 || /context.*(length|window|too long|exceed)|maximum context/.test(m)) {
    return "Conversation context length exceeded. Click 'Reset conversation'.";
  }
  if ((status === 400 || status === 404) && m.includes("model")) {
    return "This model is currently unavailable or decommissioned. Select another model from the dropdown.";
  }
  return "Groq API error" + (status ? " (HTTP " + status + ")" : "") + ".";
}

function showError(view, err) {
  let friendly;
  let raw = err.message;
  if (typeof err.status === "number") {
    friendly = friendlyError(err.status, err.message);
    if (err.status) raw = "HTTP " + err.status + ": " + err.message;
  } else if (/fetch|network|load failed/i.test(err.message)) {
    friendly = "Network connection failed. Verify internet connection or CORS settings.";
  } else {
    friendly = "An error occurred while streaming the generation.";
  }
  view.status.hidden = true;
  view.error.textContent = friendly;
  const rawEl = document.createElement("span");
  rawEl.className = "raw";
  rawEl.textContent = raw;
  view.error.append(rawEl);
  view.error.hidden = false;
  scrollTranscript();
}

/* ==================================================================
   14. CODE GENERATION MODAL (cURL, Python, JavaScript)
   ================================================================== */
function makeCurl(body) {
  const json = JSON.stringify(body, null, 2).replace(/'/g, "'\\''");
  return [
    "curl -N " + API_BASE + "/chat/completions \\",
    '  -H "Authorization: Bearer $GROQ_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    "  -d '" + json + "'",
  ].join("\n");
}

function toPython(value, indent) {
  const pad = "    ".repeat(indent + 1), end = "    ".repeat(indent);
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return "[\n" + value.map(v => pad + toPython(v, indent + 1) + ",").join("\n") + "\n" + end + "]";
  }
  return "{\n" + Object.keys(value).map(k => pad + JSON.stringify(k) + ": " + toPython(value[k], indent + 1) + ",").join("\n") + "\n" + end + "}";
}

const GROQ_ONLY_PARAMS = ["include_reasoning", "reasoning_format"];

function makePython(body) {
  const lines = [
    "import os",
    "from openai import OpenAI",
    "",
    "client = OpenAI(",
    '    base_url="https://api.groq.com/openai/v1",',
    '    api_key=os.environ.get("GROQ_API_KEY"),',
    ")",
    "",
    "response_stream = client.chat.completions.create(",
  ];
  const extra = {};
  for (const [name, value] of Object.entries(body)) {
    if (GROQ_ONLY_PARAMS.includes(name)) extra[name] = value;
    else lines.push("    " + name + "=" + toPython(value, 1) + ",");
  }
  if (Object.keys(extra).length) {
    lines.push("    extra_body=" + toPython(extra, 1) + ",");
  }
  lines.push(
    ")",
    "",
    "for chunk in response_stream:",
    "    if chunk.choices and chunk.choices[0].delta.content:",
    '        print(chunk.choices[0].delta.content, end="", flush=True)',
    "print()",
  );
  return lines.join("\n");
}

function makeJavaScript(body) {
  const bodyCopy = { ...body };
  return [
    '// Streaming Groq completion via Fetch API in Node 18+ or Modern Browsers',
    'const apiKey = process.env.GROQ_API_KEY;',
    '',
    'const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {',
    '  method: "POST",',
    '  headers: {',
    '    "Authorization": `Bearer ${apiKey}`,',
    '    "Content-Type": "application/json"',
    '  },',
    '  body: JSON.stringify(' + JSON.stringify(bodyCopy, null, 2).split('\n').map((l, i) => i === 0 ? l : '  ' + l).join('\n') + ')',
    '});',
    '',
    'const reader = response.body.getReader();',
    'const decoder = new TextDecoder();',
    '',
    'while (true) {',
    '  const { done, value } = await reader.read();',
    '  if (done) break;',
    '  const chunk = decoder.decode(value);',
    '  for (const line of chunk.split("\\n")) {',
    '    if (line.startsWith("data: ") && !line.includes("[DONE]")) {',
    '      try {',
    '        const data = JSON.parse(line.slice(6));',
    '        process.stdout.write(data.choices[0]?.delta?.content || "");',
    '      } catch(e) {}',
    '    }',
    '  }',
    '}',
  ].join("\n");
}

function openCodePanel() {
  const pending = $("prompt").value.trim() ? $("prompt").value : null;
  const body = buildRequestBody(pending);
  $("curlCode").textContent = makeCurl(body);
  $("pythonCode").textContent = makePython(body);
  $("jsCode").textContent = makeJavaScript(body);
  $("codeModal").hidden = false;
}

$("viewCodeBtn").addEventListener("click", openCodePanel);
$("closeCode").addEventListener("click", () => { $("codeModal").hidden = true; });
$("codeModal").addEventListener("click", e => { if (e.target === $("codeModal")) $("codeModal").hidden = true; });

// Tab Switching inside Modal
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    $("tabCurl").hidden = target !== "curl";
    $("tabPython").hidden = target !== "python";
    $("tabJavascript").hidden = target !== "javascript";
  });
});

/* ==================================================================
   15. EXPORT CONVERSATION
   ================================================================== */
$("exportBtn").addEventListener("click", () => {
  if (conversation.length === 0) {
    addNotice("Nothing to export — conversation is empty.");
    return;
  }
  let md = "# LLM Playground Conversation Export\n\n";
  md += "- **Model:** " + $("model").value + "\n";
  md += "- **Temperature:** " + $("tempRange").value + "\n";
  md += "- **Date:** " + new Date().toISOString() + "\n\n---\n\n";
  for (const msg of conversation) {
    md += `### ${msg.role.toUpperCase()}\n\n${msg.content}\n\n`;
  }
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `playground-chat-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
});

/* ==================================================================
   16. CLIPBOARD HELPERS
   ================================================================== */
async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const temp = document.createElement("textarea");
    temp.value = text;
    document.body.append(temp);
    temp.select();
    document.execCommand("copy");
    temp.remove();
  }
  const label = button.dataset.label || (button.dataset.label = button.textContent);
  button.textContent = "Copied! ✓";
  setTimeout(() => { button.textContent = label; }, 1200);
}

document.addEventListener("click", e => {
  const codeButton = e.target.closest(".copy-code");
  if (codeButton) copyText(codeButton.parentElement.querySelector("code").textContent, codeButton);
  const panelButton = e.target.closest("[data-copy-target]");
  if (panelButton) copyText($(panelButton.dataset.copyTarget).textContent, panelButton);
});

/* ==================================================================
   17. SHORTCUTS & INTERACTION LISTENERS
   ================================================================== */
function setStreaming(on) {
  isStreaming = on;
  $("sendBtn").textContent = on ? "Stop" : "Submit";
  $("sendBtn").className = on ? "btn stop" : "btn primary";
}

$("sendBtn").addEventListener("click", () => {
  if (isStreaming) abortController.abort();
  else send();
});

$("prompt").addEventListener("keydown", e => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (!isStreaming) send();
  }
});

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (isStreaming) abortController.abort();
  else $("codeModal").hidden = true;
});

$("resetBtn").addEventListener("click", () => {
  if (isStreaming) abortController.abort();
  conversation = [];
  lastSentPrompt = "";
  renderPromptAnalysis();
  $("transcript").innerHTML = "";
  addNotice("Conversation reset — next message will start a fresh context.");
  resetInsightPanels();
});

/* ==================================================================
   18. BOOTSTRAP INITIALIZATION
   ================================================================== */
function init() {
  $("prompt").value = DEFAULT_PROMPT;
  $("promptCharCount").textContent = $("prompt").value.length + " chars";
  restoreKey();
  fillModelDropdown(FALLBACK_MODELS, true);
  if (getKey()) {
    ensureModelsLoaded();
  } else {
    $("modelsStatus").textContent = "Default models — enter API key to fetch live models";
  }
  updateLiveBadge();
  renderPromptAnalysis();
}

init();
