import { useEffect, useRef, useState } from "react";

const canRecord =
  typeof window !== "undefined" &&
  typeof MediaRecorder !== "undefined" &&
  Boolean(navigator.mediaDevices?.getUserMedia);
const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
const MAX_RECORD_SECONDS = 120;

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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const discardRecordingRef = useRef(false);
  const transcribeAbortRef = useRef(null);
  const autoSpeakRef = useRef(autoSpeak);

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

          async function send(e) {
            e.preventDefault();
            const question = input.trim();
            if (!question || loading || transcribing) return;

            if (recording) cancelRecording();
            stopSpeaking();

            const history = [...messages, { role: "user", content: question }];
            setMessages([...history, { role: "assistant", content: "" }]);
            setInput("");
            setError("");
            setLoading(true);
            const controller = new AbortController();
            abortRef.current = controller;
            let answer = "";

            try {
              const res = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ messages: history, temperature, mode }),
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
                // Nothing arrived: remove the unanswered turn and restore the question.
                setMessages(messages);
                setInput(question);
              }
            } finally {
              setLoading(false);
            }
          }

          function clearChat() {
            if (recording) cancelRecording();
            transcribeAbortRef.current?.abort();
            stopSpeaking();
            setMessages([]);
            setError("");
          }

          return (
            <main className="app">
              <header>
                <h1>AI Chatbot</h1>
                <button type="button" onClick={clearChat} disabled={loading}>New chat</button>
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
                {messages.length === 0 && <p className="empty">Ask me anything — type or tap the mic.</p>}
                {messages.map((m, i) => {
                  const isStreaming = loading && i === messages.length - 1;
                  return (
                    <div key={i} className={`bubble ${m.role}`}>
                      <div>{m.content || "Thinking…"}</div>
                      {canSpeak && m.role === "assistant" && m.content && !isStreaming && (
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

              {error && <p className="error" role="alert">{error}</p>}

              <form onSubmit={send}>
                <input value={input} onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    recording
                      ? `Recording ${formatDuration(recordSeconds)}…`
                      : transcribing
                        ? "Transcribing audio…"
                        : "Type your question"
                  }
                  maxLength={4000} aria-label="Question" />
                <button
                  type="button"
                  className={`mic-btn ${recording ? "listening" : ""}`}
                  onClick={toggleMic}
                  disabled={loading || transcribing}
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
                {loading
                  ? <button key="stop" type="button" onClick={() => abortRef.current.abort()}>Stop</button>
                : <button key="send" type="submit" disabled={!input.trim() || transcribing}>Send</button>}
              </form>
            </main>
          );
        }
