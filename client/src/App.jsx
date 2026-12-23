import { useEffect, useRef, useState } from "react";

export default function App() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [mode, setMode] = useState("general");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  async function send(e) {
    e.preventDefault();
    const question = input.trim();
    if (!question || loading) return;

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
      </section>

      <section className="chat" aria-live="polite">
        {messages.length === 0 && <p className="empty">Ask me anything.</p>}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.content || "Thinking…"}</div>
        ))}
        <div ref={bottomRef} />
      </section>

      {error && <p className="error" role="alert">{error}</p>}

      <form onSubmit={send}>
        <input value={input} onChange={(e) => setInput(e.target.value)}
          placeholder="Type your question" maxLength={4000} aria-label="Question" />
        {loading
          ? <button key="stop" type="button" onClick={() => abortRef.current.abort()}>Stop</button>
          : <button key="send" type="submit" disabled={!input.trim()}>Send</button>}
      </form>
    </main>
  );
}
