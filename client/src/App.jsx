import { useEffect, useRef, useState } from "react";

const canRecord =
  typeof window !== "undefined" &&
  typeof MediaRecorder !== "undefined" &&
  Boolean(navigator.mediaDevices?.getUserMedia);
const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
const MAX_RECORD_SECONDS = 120;
const MAX_IMAGE_DIM = 1600;
const ACCEPTED_FILES = "image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.txt,.md,.csv";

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
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [mode, setMode] = useState("general");
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [speakingIndex, setSpeakingIndex] = useState(null);
  const [attachedImage, setAttachedImage] = useState(null);
  const [attachedDoc, setAttachedDoc] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [generatingImage, setGeneratingImage] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const discardRecordingRef = useRef(false);
  const transcribeAbortRef = useRef(null);
  const autoSpeakRef = useRef(autoSpeak);

  const busy = loading || transcribing || uploading || generatingImage;

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
    if (!autoSpeak) stopSpeaking();
  }, [autoSpeak]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  useEffect(() => {
    return () => {
      cancelRecording();
      transcribeAbortRef.current?.abort();
      if (canSpeak) window.speechSynthesis.cancel();
    };
  }, []);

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
              // Show the answer as it arrives (streaming).
              const reader = res.body.getReader();
              const decoder = new TextDecoder();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                answer += decoder.decode(value, { stream: true });
                setMessages([...history, { role: "assistant", content: answer }]);
              }
              if (!answer) throw new Error("The model returned an empty answer. Try again.");
              if (autoSpeakRef.current && canSpeak) speakText(answer, history.length);
            } catch (err) {
              if (err.name !== "AbortError") setError(err.message);
              if (!answer) {
                // Nothing arrived: remove the unanswered turn and restore input/image.
                setMessages(messages);
                if (typeof overridePrompt !== "string") setInput(rawPrompt);
                if (imageToSend) setAttachedImage(imageToSend);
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
              { role: "assistant", content: "Generating image…", generating: true },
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
              setMessages([
                ...history,
                {
                  role: "assistant",
                  content: prompt,
                  generatedImage: data.image,
                },
              ]);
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
            setMessages([]);
            setError("");
          }

          const placeholder = recording
            ? `Recording ${formatDuration(recordSeconds)}…`
            : transcribing
              ? "Transcribing audio…"
              : uploading
                ? "Reading file…"
                : generatingImage
                  ? "Generating image…"
                  : attachedDoc
                    ? `Ask anything about ${attachedDoc.name}`
                    : attachedImage
                      ? "Ask about this image…"
                      : "Type a message or image prompt";

          return (
            <main
              className={`app ${dragging ? "dragging" : ""}`}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
            >
              <header>
                <h1>AI Chatbot</h1>
                <button type="button" onClick={clearChat} disabled={loading || generatingImage}>
                  New chat
                </button>
              </header>

              <section className="settings">
                <label>
                  Mode
                  <select value={mode} onChange={(e) => setMode(e.target.value)}>
                    <option value="general">General assistant</option>
                    <option value="tutor">CS tutor</option>
                    <option value="interviewer">Mock interviewer</option>
                  </select>
                </label>
                <label>
                  Temperature: {temperature.toFixed(1)}
                  <input type="range" min="0" max="2" step="0.1" value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))} />
                  <small>Low = focused, high = varied</small>
                </label>
                {canSpeak && (
                  <label className="toggle">
                    <input type="checkbox" checked={autoSpeak}
                      onChange={(e) => setAutoSpeak(e.target.checked)} />
                    Auto-speak replies
                  </label>
                )}
              </section>

              <section className="chat" aria-live="polite">
                {messages.length === 0 && (
                  <p className="empty">
                    Ask anything, upload a picture / PDF / Word paper, record audio, or type a prompt and click Image.
                  </p>
                )}
                {messages.map((m, i) => {
                  const isStreaming = loading && i === messages.length - 1;
                  return (
            <div key={i} className={`bubble ${m.role}`}>
              {m.image && (
                <img className="bubble-img" src={m.image} alt="Uploaded attachment" />
              )}
              {m.generatedImage ? (
                <div className="generated-wrap">
                  <img className="bubble-img" src={m.generatedImage} alt={m.content} />
                  <div className="bubble-actions">
                    <span className="img-caption">{m.content}</span>
                    <a
                      className="download-btn"
                      href={m.generatedImage}
                      download="generated-image.jpg"
                    >
                      Download
                    </a>
                  </div>
                </div>
              ) : (
                <div>{m.content || "Thinking…"}</div>
              )}
              {canSpeak &&
                m.role === "assistant" &&
                m.content &&
                !m.generatedImage &&
                !m.generating &&
                !isStreaming && (
                  <div className="bubble-actions">
                    <button
                      type="button"
                      className={`speak-btn ${speakingIndex === i ? "speaking" : ""}`}
                      onClick={() => toggleSpeak(m.content, i)}
                      aria-label={speakingIndex === i ? "Stop reading reply" : "Read reply aloud"}
                    >
                      {speakingIndex === i ? "Stop audio" : "Listen"}
                    </button>
                  </div>
                )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </section>

      { error && <p className="error" role="alert">{error}</p> }

                  {
                    (attachedDoc || attachedImage) && (
                      <section className="attachments" aria-label="Attached files">
                        {attachedDoc && (
                          <div className="attachment-card">
                            <div className="attachment-info">
                              <span className="attachment-name">{attachedDoc.name}</span>
                              <small className="attachment-meta">
                                {attachedDoc.pageCount ? `${attachedDoc.pageCount} pages • ` : ""}
                                {formatChars(attachedDoc.originalLength)}
                                {attachedDoc.truncated ? " (first 24k chars used)" : ""}
                              </small>
                              <button
                                type="button"
                                className="chip-close"
                                onClick={() => setAttachedDoc(null)}
                                aria-label="Remove document"
                              >
                                ×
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
                                <span className="attachment-name">{attachedImage.name}</span>
                                <small className="attachment-meta">
                                  {attachedImage.width}×{attachedImage.height}
                                </small>
                                <button
                                  type="button"
                                  className="chip-close"
                                  onClick={() => setAttachedImage(null)}
                                  aria-label="Remove image"
                                >
                                  ×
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
                    )
                  }
        </section>
      )}

              <form onSubmit={send}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_FILES}
                  onChange={onFileChange}
                  hidden
                />
                <button
                  type="button"
                  className="attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy || recording}
                  title="Upload image, PDF, Word (.docx), or text file"
                  aria-label="Attach file"
                >
                  {uploading ? "Reading…" : "Attach"}
                </button>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={placeholder}
                  maxLength={4000}
                  aria-label="Question"
                />
                <button
                  type="button"
                  className={`mic-btn ${recording ? "listening" : ""}`}
                  onClick={toggleMic}
                  disabled={loading || transcribing || uploading || generatingImage}
                  aria-pressed={recording}
                  aria-label={recording ? "Stop recording" : "Record voice message"}
                  title={canRecord ? "Record voice message" : "Audio recording not supported in this browser"}
                >
                  {recording
                    ? `Stop ${formatDuration(recordSeconds)}`
                    : transcribing
                      ? "Transcribing…"
                      : "Mic"}
                </button>
                <button
                  type="button"
                  className="image-btn"
                  onClick={generateImage}
                  disabled={!input.trim() || busy || recording}
                  title="Generate an image from your prompt"
                >
                  {generatingImage ? "Creating…" : "Image"}
                </button>
                {loading || generatingImage
                  ? <button key="stop" type="button" onClick={() => abortRef.current?.abort()}>Stop</button>
                  : (
                    <button
                      key="send"
                      type="submit"
                      disabled={(!input.trim() && !attachedImage) || busy}
                    >
                      Send
                    </button>
                  )}
              </form>
            </main>
          );
        }
