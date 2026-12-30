import { useEffect, useRef, useState } from "react";
import {
  BotAvatar,
  EchoMindMascot,
  IconBriefcase,
  IconChat,
  IconCheck,
  IconCode,
  IconCompass,
  IconCopy,
  IconDownload,
  IconFile,
  IconImage,
  IconKeyboard,
  IconMenu,
  IconMic,
  IconMoon,
  IconPaperclip,
  IconPlus,
  IconSend,
  IconSparkles,
  IconStop,
  IconSun,
  IconTrash,
  IconVolume,
  IconVolumeOff,
  IconX,
  VoiceOrb,
} from "./components/Icons.jsx";

const canRecord =
  typeof window !== "undefined" &&
  typeof MediaRecorder !== "undefined" &&
  Boolean(navigator.mediaDevices?.getUserMedia);
const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
const MAX_RECORD_SECONDS = 120;
const MAX_IMAGE_DIM = 1600;
const MAX_HISTORY = 15;
const THEME_KEY = "echo-mind-theme";
const HISTORY_KEY = "echo-mind-history";
const ACCEPTED_FILES = "image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.txt,.md,.csv";

const MODES = [
  {
    id: "general",
    label: "General",
    title: "General assistant",
    desc: "Everyday Q&A, writing & ideas",
    Icon: IconCompass,
    starters: [
      "Summarize the latest trends in AI simply",
      "Help me draft a polite follow-up email",
      "Plan a 3-day weekend itinerary",
    ],
  },
  {
    id: "tutor",
    label: "CS Tutor",
    title: "CS tutor",
    desc: "Algorithms, code & study help",
    Icon: IconCode,
    starters: [
      "Explain recursion with a simple example",
      "Compare REST vs GraphQL APIs",
      "Walk me through Big-O notation",
    ],
  },
  {
    id: "interviewer",
    label: "Interview",
    title: "Mock interviewer",
    desc: "Practice technical & HR questions",
    Icon: IconBriefcase,
    starters: [
      "Start a frontend React mock interview",
      "Ask me a behavioral teamwork question",
      "Quiz me on system design basics",
    ],
  },
];

const DOC_QUICK_ACTIONS = [
  {
    label: "Summarize",
    prompt:
      "Provide a clear, structured summary of this document including its main objective, approach/methodology, key findings, and conclusion.",
  },
  {
    label: "Key points",
    prompt: "List the most important takeaways from this document as concise bullet points.",
  },
  {
    label: "Prepare Q&A",
    prompt:
      "Prepare 10 important questions and clear, accurate answers based on this document for exam or interview preparation.",
  },
  {
    label: "Explain simply",
    prompt: "Explain this document in simple, easy-to-understand language with examples where helpful.",
  },
];

const IMAGE_QUICK_ACTIONS = [
  { label: "Describe", prompt: "Describe what you see in this image in detail." },
  { label: "Extract text", prompt: "Extract and transcribe all readable text from this image accurately." },
  { label: "Explain", prompt: "Explain what this image shows, including any diagrams, charts, or key concepts." },
];

function getSupportedAudioType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function formatChars(count) {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k chars` : `${count} chars`;
}

function formatHistoryDate(ts) {
  try {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

function readInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return "dark";
}

function readInitialHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function sanitizeForStorage(msgs) {
  return msgs
    .filter((m) => !m.generating)
    .map(({ role, content, image, generatedImage }) => ({
      role,
      content: content || (generatedImage ? "[Generated image]" : image ? "[Uploaded image]" : ""),
    }));
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Invalid or corrupted image file."));
    img.src = src;
  });
}

async function prepareImage(file) {
  const rawUrl = await readAsDataUrl(file);
  const img = await loadImageElement(rawUrl);

  if (img.width < 32 || img.height < 32) {
    throw new Error("Image must be at least 32×32 pixels.");
  }

  const needsResize = img.width > MAX_IMAGE_DIM || img.height > MAX_IMAGE_DIM;
  if (!needsResize && file.size <= 2 * 1024 * 1024) {
    return { name: file.name, url: rawUrl, width: img.width, height: img.height };
  }

  const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width, img.height));
  const width = Math.max(32, Math.round(img.width * scale));
  const height = Math.max(32, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, width, height);
  return { name: file.name, url: canvas.toDataURL("image/jpeg", 0.85), width, height };
}

export default function App() {
  const [theme, setTheme] = useState(readInitialTheme);
  const [sessions, setSessions] = useState(readInitialHistory);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [mode, setMode] = useState("general");
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [speakingIndex, setSpeakingIndex] = useState(null);
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [attachedImage, setAttachedImage] = useState(null);
  const [attachedDoc, setAttachedDoc] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [generatingImage, setGeneratingImage] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const discardRecordingRef = useRef(false);
  const transcribeAbortRef = useRef(null);
  const autoSpeakRef = useRef(autoSpeak);
  const copyTimerRef = useRef(null);

  const busy = loading || transcribing || uploading || generatingImage;
  const activeMode = MODES.find((m) => m.id === mode) || MODES[0];

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(sessions.slice(0, MAX_HISTORY)));
    } catch {}
  }, [sessions]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
    if (!autoSpeak) stopSpeaking();
  }, [autoSpeak]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  useEffect(() => {
    return () => {
      cancelRecording();
      transcribeAbortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (canSpeak) window.speechSynthesis.cancel();
    };
  }, []);

  function saveCurrentSession(nextMessages, currentMode = mode, currentId = activeSessionId) {
    const clean = sanitizeForStorage(nextMessages);
    if (clean.length === 0) return currentId;
    const firstUser = clean.find((m) => m.role === "user");
    const rawTitle = firstUser?.content?.replace(/^Generate image:\s*/i, "").trim() || "New conversation";
    const title = rawTitle.length > 48 ? `${rawTitle.slice(0, 48)}…` : rawTitle;
    const id = currentId || `chat-${Date.now()}`;
    const entry = {
      id,
      title,
      mode: currentMode,
      updatedAt: Date.now(),
      messages: clean,
    };
    setSessions((prev) => [entry, ...prev.filter((s) => s.id !== id)].slice(0, MAX_HISTORY));
    setActiveSessionId(id);
    return id;
  }

  function loadSession(session) {
    if (busy) return;
    if (recording) cancelRecording();
    stopSpeaking();
    setActiveSessionId(session.id);
    setMode(session.mode || "general");
    setMessages(session.messages || []);
    setAttachedImage(null);
    setAttachedDoc(null);
    setError("");
    setSidebarOpen(false);
  }

  function deleteSession(id, e) {
    e.stopPropagation();
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setMessages([]);
    }
  }

  function clearAllHistory() {
    setSessions([]);
    setActiveSessionId(null);
  }

  function toggleTheme() {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }

  function stopSpeaking() {
    if (canSpeak) window.speechSynthesis.cancel();
    setSpeakingIndex(null);
  }

  function speakText(text, index) {
    if (!canSpeak || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = navigator.language || "en-US";
    utterance.onend = () => setSpeakingIndex((cur) => (cur === index ? null : cur));
    utterance.onerror = () => setSpeakingIndex((cur) => (cur === index ? null : cur));
    setSpeakingIndex(index);
    window.speechSynthesis.speak(utterance);
  }

  function toggleSpeak(text, index) {
    if (speakingIndex === index) stopSpeaking();
    else speakText(text, index);
  }

  async function copyMessage(text, index) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedIndex(null), 1800);
    } catch {
      setError("Could not copy text to clipboard.");
    }
  }

  function clearTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function releaseStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }

  function stopRecording() {
    clearTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      releaseStream();
    }
    setRecording(false);
  }

  function cancelRecording() {
    discardRecordingRef.current = true;
    stopRecording();
    chunksRef.current = [];
    setRecordSeconds(0);
  }

  async function transcribeAudio(blob) {
    const controller = new AbortController();
    transcribeAbortRef.current = controller;
    setTranscribing(true);
    setError("");
    try {
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm" },
        body: blob,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not transcribe audio.");
      const text = (data.text || "").trim();
      if (!text) {
        setError("No speech detected. Try again.");
        return;
      }
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      inputRef.current?.focus();
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      transcribeAbortRef.current = null;
      setTranscribing(false);
      setRecordSeconds(0);
    }
  }

  async function toggleMic() {
    if (!canRecord) {
      setError("Audio recording is not supported in this browser.");
      return;
    }
    if (recording) {
      stopRecording();
      return;
    }

    stopSpeaking();
    setError("");
    discardRecordingRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = getSupportedAudioType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        clearTimer();
        releaseStream();
        mediaRecorderRef.current = null;
        setRecording(false);

        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (discardRecordingRef.current || chunks.length === 0) {
          setRecordSeconds(0);
          return;
        }
        const blob = new Blob(chunks, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });
        transcribeAudio(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);

      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setRecordSeconds(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
      }, 1000);
    } catch (err) {
      releaseStream();
      const msg =
        err.name === "NotAllowedError" || err.name === "PermissionDeniedError"
          ? "Microphone permission denied. Allow mic access in your browser."
          : err.name === "NotFoundError"
            ? "No microphone found on this device."
            : `Could not start recording: ${err.message}`;
      setError(msg);
    }
  }

  async function handleFile(file) {
    if (!file || busy) return;
    setError("");
    setUploading(true);

    try {
      if (file.type.startsWith("image/")) {
        const prepared = await prepareImage(file);
        setAttachedImage(prepared);
      } else {
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-File-Name": encodeURIComponent(file.name),
          },
          body: file,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not process file.");
        setAttachedDoc(data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function onFileChange(e) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  }

  function onDragOver(e) {
    e.preventDefault();
    if (!dragging) setDragging(true);
  }

  function onDragLeave(e) {
    if (e.currentTarget === e.target) setDragging(false);
  }

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  }

  async function sendMessage(overridePrompt) {
    if (busy) return;
    const rawPrompt = typeof overridePrompt === "string" ? overridePrompt : input;
    const question = rawPrompt.trim();
    const imageToSend = attachedImage;

    if (!question && !imageToSend) return;

    if (recording) cancelRecording();
    stopSpeaking();

    const userMsg = {
      role: "user",
      content: question || "Describe this image.",
      ...(imageToSend ? { image: imageToSend.url } : {}),
    };
    const history = [...messages, userMsg];
    const apiMessages = history.map(({ role, content, image }) => ({
      role,
      content,
      ...(image ? { image } : {}),
    }));

    setMessages([...history, { role: "assistant", content: "" }]);
    if (typeof overridePrompt !== "string") setInput("");
    setAttachedImage(null);
    setError("");
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let answer = "";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: apiMessages,
          temperature,
          mode,
          document: attachedDoc ? { name: attachedDoc.name, text: attachedDoc.text } : undefined,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Server is not responding.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        setMessages([...history, { role: "assistant", content: answer }]);
      }
      if (!answer) throw new Error("The model returned an empty answer. Try again.");
      saveCurrentSession([...history, { role: "assistant", content: answer }], mode, activeSessionId);
      if (autoSpeakRef.current && canSpeak) speakText(answer, history.length);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
      if (!answer) {
        setMessages(messages);
        if (typeof overridePrompt !== "string") setInput(rawPrompt);
        if (imageToSend) setAttachedImage(imageToSend);
      } else {
        saveCurrentSession([...history, { role: "assistant", content: answer }], mode, activeSessionId);
      }
    } finally {
      setLoading(false);
    }
  }

  function send(e) {
    e.preventDefault();
    sendMessage();
  }

  async function generateImage() {
    const prompt = input.trim();
    if (!prompt || busy) return;

    if (recording) cancelRecording();
    stopSpeaking();

    const history = [...messages, { role: "user", content: `Generate image: ${prompt}` }];
    setMessages([
      ...history,
      { role: "assistant", content: "Creating your image…", generating: true },
    ]);
    setInput("");
    setError("");
    setGeneratingImage(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Image generation failed.");
      const finalMsgs = [
        ...history,
        {
          role: "assistant",
          content: prompt,
          generatedImage: data.image,
        },
      ];
      setMessages(finalMsgs);
      saveCurrentSession(finalMsgs, mode, activeSessionId);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message);
      setMessages(messages);
      setInput(prompt);
    } finally {
      setGeneratingImage(false);
    }
  }

  function clearChat() {
    if (recording) cancelRecording();
    transcribeAbortRef.current?.abort();
    stopSpeaking();
    setAttachedImage(null);
    setAttachedDoc(null);
    setActiveSessionId(null);
    setMessages([]);
    setError("");
    setSidebarOpen(false);
    inputRef.current?.focus();
  }

  const placeholder = recording
    ? `Listening… ${formatDuration(recordSeconds)}`
    : transcribing
      ? "Transcribing your voice…"
      : uploading
        ? "Reading your file…"
        : generatingImage
          ? "Creating image…"
          : attachedDoc
            ? `Ask anything about ${attachedDoc.name}`
            : attachedImage
              ? "Ask about this image…"
              : "Ask Echo Mind anything, or type an image prompt…";

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      {/* Sidebar */}
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Workspace navigation">
        <div className="sidebar-brand">
          <div className="brand-id">
            <BotAvatar size={38} />
            <div>
              <div className="brand-name">Echo Mind</div>
              <span className="brand-sub">AI Assistant</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <IconX />
          </button>
        </div>

        <button
          type="button"
          className="new-chat-pill"
          onClick={clearChat}
          disabled={loading || generatingImage}
        >
          <span>New chat</span>
          <span className="pill-badge">
            <IconPlus />
          </span>
        </button>

        {/* Topics / Mode selector */}
        <section className="side-card" aria-label="Assistant mode">
          <div className="side-card-head">
            <h2 className="side-title">Topics</h2>
            <span className="side-meta">{activeMode.label}</span>
          </div>
          <div className="mode-grid">
            {MODES.map(({ id, label, desc, Icon }) => (
              <button
                key={id}
                type="button"
                className={`mode-chip ${mode === id ? "active" : ""}`}
                onClick={() => setMode(id)}
                title={desc}
                aria-pressed={mode === id}
              >
                <span className="mode-circle">
                  <Icon />
                </span>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Conversation History */}
        <section className="side-card history-card" aria-label="Conversation history">
          <div className="side-card-head">
            <h2 className="side-title">History</h2>
            {sessions.length > 0 && (
              <button type="button" className="side-text-btn" onClick={clearAllHistory}>
                Clear all
              </button>
            )}
          </div>
          <div className="history-list">
            {sessions.length === 0 ? (
              <p className="history-empty">
                Your recent chats will appear here automatically so you can jump back in anytime.
              </p>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  className={`history-item ${activeSessionId === s.id ? "active" : ""}`}
                  onClick={() => loadSession(s)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      loadSession(s);
                    }
                  }}
                >
                  <span className="history-icon">
                    <IconChat />
                  </span>
                  <span className="history-body">
                    <span className="history-title">{s.title}</span>
                    <span className="history-date">{formatHistoryDate(s.updatedAt)}</span>
                  </span>
                  <button
                    type="button"
                    className="history-del"
                    onClick={(e) => deleteSession(s.id, e)}
                    aria-label={`Delete ${s.title}`}
                    title="Delete chat"
                  >
                    <IconTrash />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Settings */}
        <section className="side-card" aria-label="Model settings">
          <div className="side-card-head">
            <h2 className="side-title">Preferences</h2>
          </div>

          <div className="setting-group">
            <label className="setting-label" htmlFor="temp-slider">
              <span>Temperature</span>
              <span className="temp-value">{temperature.toFixed(1)}</span>
            </label>
            <input
              id="temp-slider"
              className="range-slider"
              type="range"
              min="0"
              max="2"
              step="0.1"
              value={temperature}
              onChange={(e) => setTemperature(Number(e.target.value))}
            />
            <div className="setting-hint">
              <span>Focused</span>
              <span>Creative</span>
            </div>
          </div>

          {canSpeak && (
            <label className="switch-row">
              <span className="switch-label">
                <IconVolume />
                <span>Auto-speak replies</span>
              </span>
              <input
                type="checkbox"
                className="switch-input"
                checked={autoSpeak}
                onChange={(e) => setAutoSpeak(e.target.checked)}
              />
              <span className="switch-track" aria-hidden="true" />
            </label>
          )}
        </section>
      </aside>

      {/* Main Workspace */}
      <main
        className={`workspace ${dragging ? "dragging" : ""}`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragging && (
          <div className="drop-overlay" aria-live="polite">
            <IconPaperclip />
            <p>Drop your file here</p>
            <small>Supports images, PDF, Word (.docx), TXT, MD & CSV</small>
          </div>
        )}

        {/* Header */}
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <IconMenu />
            </button>
            <span className="mode-badge">
              <span className="mode-dot" aria-hidden="true" />
              <span>{activeMode.title}</span>
            </span>
            <span className="topbar-subtitle">{activeMode.desc}</span>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="theme-toggle"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? <IconSun /> : <IconMoon />}
              <span>{theme === "dark" ? "Light" : "Dark"}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={clearChat}
              disabled={loading || generatingImage}
              aria-label="Start new chat"
              title="New chat"
            >
              <IconPlus />
            </button>
          </div>
        </header>

        {/* Scrollable Chat / Welcome / Voice Area */}
        <section className="chat-scroll" aria-live="polite">
          <div className="chat-inner">
            {(recording || transcribing) && (
              <div className="voice-panel" role="status">
                <div className="voice-head">
                  <BotAvatar size={42} />
                  <h2>Voice Assistant</h2>
                  <p>
                    {transcribing
                      ? "Transcribing your message…"
                      : "Go ahead, I’m listening…"}
                  </p>
                </div>

                <VoiceOrb state={transcribing ? "transcribing" : "listening"} />

                {recording && (
                  <span className="voice-timer">{formatDuration(recordSeconds)}</span>
                )}

                <div className="voice-controls">
                  <button
                    type="button"
                    className="voice-side-btn"
                    onClick={() => {
                      if (recording) cancelRecording();
                      else transcribeAbortRef.current?.abort();
                    }}
                    aria-label="Cancel voice input"
                    title="Cancel"
                  >
                    <IconX />
                  </button>

                  <button
                    type="button"
                    className="voice-main-btn"
                    onClick={stopRecording}
                    disabled={transcribing}
                    aria-label="Finish speaking"
                    title="Stop & transcribe"
                  >
                    {transcribing ? <IconMic /> : <IconStop />}
                  </button>

                  <button
                    type="button"
                    className="voice-side-btn"
                    onClick={() => {
                      if (recording) cancelRecording();
                      inputRef.current?.focus();
                    }}
                    aria-label="Switch to typing"
                    title="Type instead"
                  >
                    <IconKeyboard />
                  </button>
                </div>
              </div>
            )}

            {!recording && !transcribing && messages.length === 0 && (
              <div className="welcome">
                <div className="welcome-top">
                  <EchoMindMascot />
                  <p className="hero-eyebrow">Meet the</p>
                  <h1 className="hero-title">Echo Mind!</h1>
                  <p className="hero-sub">
                    Chat naturally, speak with your voice, analyze PDFs & images, or generate visuals in seconds.
                  </p>
                </div>

                <div className="hero-actions">
                  <button
                    type="button"
                    className="hero-tile"
                    onClick={() => inputRef.current?.focus()}
                  >
                    <span className="hero-tile-icon">
                      <IconChat />
                    </span>
                    <span className="hero-tile-title">Chat with AI</span>
                    <span className="hero-tile-desc">Type, attach docs or images</span>
                  </button>

                  <button
                    type="button"
                    className="hero-tile"
                    onClick={toggleMic}
                    disabled={!canRecord || busy}
                    title={canRecord ? "Start voice message" : "Audio recording unsupported in this browser"}
                  >
                    <span className="hero-tile-icon">
                      <IconMic />
                    </span>
                    <span className="hero-tile-title">Talk with AI</span>
                    <span className="hero-tile-desc">
                      {canRecord ? "Voice input & transcription" : "Mic unavailable"}
                    </span>
                  </button>
                </div>

                <div className="hero-topics">
                  <span className="hero-topics-label">Quick starters · {activeMode.label}</span>
                  <div className="starter-grid">
                    {activeMode.starters.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="starter-pill"
                        onClick={() => sendMessage(prompt)}
                      >
                        <IconSparkles />
                        <span>{prompt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {!recording &&
              !transcribing &&
              messages.map((m, i) => {
                const isStreaming = loading && i === messages.length - 1;
                const isUser = m.role === "user";
                return (
                  <div key={i} className={`msg-row ${m.role}`}>
                    {!isUser && <BotAvatar size={32} />}
                    <div className="msg-body">
                      <div className={`bubble ${m.role}`}>
                        {m.image && (
                          <img className="bubble-img" src={m.image} alt="Uploaded attachment" />
                        )}
                        {m.generatedImage ? (
                          <div className="generated-wrap">
                            <img className="bubble-img" src={m.generatedImage} alt={m.content} />
                            <div className="generated-meta">
                              <span className="img-caption">{m.content}</span>
                              <a
                                className="action-chip"
                                href={m.generatedImage}
                                download="echo-mind-image.jpg"
                              >
                                <IconDownload />
                                <span>Download</span>
                              </a>
                            </div>
                          </div>
                        ) : m.content ? (
                          <div>{m.content}</div>
                        ) : (
                          <div className="typing-dots" aria-label="Thinking">
                            <span />
                            <span />
                            <span />
                          </div>
                        )}
                      </div>

                      {!isUser && m.content && !m.generatedImage && !m.generating && !isStreaming && (
                        <div className="msg-actions">
                          {canSpeak && (
                            <button
                              type="button"
                              className={`action-chip ${speakingIndex === i ? "speaking" : ""}`}
                              onClick={() => toggleSpeak(m.content, i)}
                              aria-label={speakingIndex === i ? "Stop reading reply" : "Read reply aloud"}
                            >
                              {speakingIndex === i ? <IconVolumeOff /> : <IconVolume />}
                              <span>{speakingIndex === i ? "Stop audio" : "Listen"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="action-chip"
                            onClick={() => copyMessage(m.content, i)}
                            aria-label="Copy reply"
                          >
                            {copiedIndex === i ? <IconCheck /> : <IconCopy />}
                            <span>{copiedIndex === i ? "Copied" : "Copy"}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

            <div ref={bottomRef} />
          </div>
        </section>

        {/* Bottom Composer Region */}
        <footer className="composer-region">
          <div className="composer-inner">
            {error && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="error-close"
                  onClick={() => setError("")}
                  aria-label="Dismiss error"
                >
                  <IconX />
                </button>
              </div>
            )}

            {(attachedDoc || attachedImage) && (
              <section className="attachments-tray" aria-label="Attached files">
                {attachedDoc && (
                  <div className="attachment-card">
                    <div className="attachment-info">
                      <span className="doc-badge">
                        <IconFile />
                      </span>
                      <div className="attachment-text">
                        <span className="attachment-name">{attachedDoc.name}</span>
                        <small className="attachment-meta">
                          {attachedDoc.pageCount ? `${attachedDoc.pageCount} pages • ` : ""}
                          {formatChars(attachedDoc.originalLength)}
                          {attachedDoc.truncated ? " (first 24k chars used)" : ""}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="chip-close"
                        onClick={() => setAttachedDoc(null)}
                        aria-label="Remove document"
                      >
                        <IconX />
                      </button>
                    </div>
                    <div className="quick-actions">
                      {DOC_QUICK_ACTIONS.map((a) => (
                        <button
                          key={a.label}
                          type="button"
                          className="quick-btn"
                          disabled={busy}
                          onClick={() => sendMessage(a.prompt)}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {attachedImage && (
                  <div className="attachment-card">
                    <div className="attachment-info">
                      <img className="thumb" src={attachedImage.url} alt={attachedImage.name} />
                      <div className="attachment-text">
                        <span className="attachment-name">{attachedImage.name}</span>
                        <small className="attachment-meta">
                          {attachedImage.width}×{attachedImage.height}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="chip-close"
                        onClick={() => setAttachedImage(null)}
                        aria-label="Remove image"
                      >
                        <IconX />
                      </button>
                    </div>
                    <div className="quick-actions">
                      {IMAGE_QUICK_ACTIONS.map((a) => (
                        <button
                          key={a.label}
                          type="button"
                          className="quick-btn"
                          disabled={busy}
                          onClick={() => sendMessage(a.prompt)}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            <form className="composer-form" onSubmit={send}>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_FILES}
                onChange={onFileChange}
                hidden
              />
              <button
                type="button"
                className="tool-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy || recording}
                title="Upload image, PDF, Word (.docx), or text file"
                aria-label="Attach file"
              >
                <IconPaperclip />
              </button>

              <input
                ref={inputRef}
                className="composer-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={placeholder}
                maxLength={4000}
                aria-label="Question"
              />

              <button
                type="button"
                className="tool-btn image-tool"
                onClick={generateImage}
                disabled={!input.trim() || busy || recording}
                title="Generate an image from your prompt"
                aria-label="Generate image"
              >
                <IconImage />
              </button>

              <button
                type="button"
                className={`tool-btn ${recording ? "listening" : ""}`}
                onClick={toggleMic}
                disabled={loading || transcribing || uploading || generatingImage}
                aria-pressed={recording}
                aria-label={recording ? "Stop recording" : "Record voice message"}
                title={canRecord ? "Voice message" : "Audio recording not supported in this browser"}
              >
                <IconMic />
              </button>

              {loading || generatingImage ? (
                <button
                  key="stop"
                  type="button"
                  className="send-btn stop-btn"
                  onClick={() => abortRef.current?.abort()}
                  aria-label="Stop generating"
                  title="Stop"
                >
                  <IconStop />
                </button>
              ) : (
                <button
                  key="send"
                  type="submit"
                  className="send-btn"
                  disabled={(!input.trim() && !attachedImage) || busy}
                  aria-label="Send message"
                  title="Send"
                >
                  <IconSend />
                </button>
              )}
            </form>

            <div className="composer-hint">
              <span>Press Enter to send</span>
              <span>·</span>
              <span>Drag &amp; drop PDF, DOCX or images</span>
              <span>·</span>
              <span>Click image icon to generate visuals</span>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
