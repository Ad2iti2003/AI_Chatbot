import "dotenv/config";
import express from "express";
import { PROMPTS } from "./prompts.js";

const {
  LLM_API_KEY,
  LLM_BASE_URL = "https://api.groq.com/openai/v1",
  LLM_MODEL = "openai/gpt-oss-120b",
  LLM_STT_MODEL = "whisper-large-v3-turbo",
  PORT = 5000,
} = process.env;

const MAX_HISTORY = 10; // recent messages sent to the model
const MAX_CHARS = 4000; // per user message
const AUDIO_EXTENSIONS = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
};

const app = express();
app.use(express.json({ limit: "200kb" }));

app.post("/api/chat", async (req, res) => {
  const { messages, temperature = 0.7, mode = "general" } = req.body ?? {};

  // Validate input. Clients may not send their own "system" messages.
  const valid =
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.every(
      (m) =>
        ["user", "assistant"].includes(m?.role) &&
        typeof m.content === "string" &&
        (m.role === "assistant" || m.content.length <= MAX_CHARS)
    ) &&
    messages.at(-1).role === "user" &&
    messages.at(-1).content.trim() !== "";
  if (!valid) return res.status(400).json({ error: "Invalid or too long message." });

  const temp = Number(temperature);
  if (!Number.isFinite(temp) || temp < 0 || temp > 2)
    return res.status(400).json({ error: "Temperature must be between 0 and 2." });

  if (!LLM_API_KEY)
    return res.status(500).json({ error: "LLM_API_KEY is missing in server/.env" });

  // Stop the LLM request if the browser disconnects or presses Stop.
  const controller = new AbortController();
  res.on("close", () => controller.abort());

  try {
    const upstream = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: temp,
        stream: true,
        messages: [
          { role: "system", content: Object.hasOwn(PROMPTS, mode) ? PROMPTS[mode] : PROMPTS.general },
          ...messages.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content })),
        ],
      }),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      console.error("LLM error", upstream.status, await upstream.text());
      const error =
        upstream.status === 429 ? "Rate limit reached. Wait a minute and try again."
        : upstream.status === 401 ? "The API key was rejected. Check server/.env"
        : "The AI service returned an error. See the server terminal.";
      return res.status(502).json({ error });
    }

    // Read the provider's Server-Sent Events and forward only the answer text.
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop(); // keep the incomplete line for the next chunk
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data || data === "[DONE]") continue;
        const text = JSON.parse(data).choices?.[0]?.delta?.content;
        if (text) res.write(text);
      }
    }
    res.end();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error(err);
    if (res.headersSent) res.destroy(); // tells the client the answer was cut off
    else res.status(502).json({ error: "Could not reach the AI service." });
  }
});

app.post(
  "/api/transcribe",
  express.raw({ type: ["audio/*", "application/octet-stream"], limit: "10mb" }),
  async (req, res) => {
    if (!LLM_API_KEY)
      return res.status(500).json({ error: "LLM_API_KEY is missing in server/.env" });

    if (!Buffer.isBuffer(req.body) || req.body.length === 0)
      return res.status(400).json({ error: "No audio received." });

    const mime = (req.headers["content-type"] || "audio/webm").split(";")[0].trim().toLowerCase();
    const ext = AUDIO_EXTENSIONS[mime] || "webm";

    const form = new FormData();
    form.append("file", new Blob([req.body], { type: mime }), `recording.${ext}`);
    form.append("model", LLM_STT_MODEL);

    const controller = new AbortController();
    res.on("close", () => controller.abort());

    try {
      const upstream = await fetch(`${LLM_BASE_URL}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${LLM_API_KEY}` },
        body: form,
        signal: controller.signal,
      });

      if (!upstream.ok) {
        console.error("STT error", upstream.status, await upstream.text());
        const error =
          upstream.status === 429 ? "Rate limit reached. Wait a minute and try again."
          : upstream.status === 401 ? "The API key was rejected. Check server/.env"
          : "Could not transcribe audio. See the server terminal.";
        return res.status(502).json({ error });
      }

      const data = await upstream.json();
      res.json({ text: (data.text || "").trim() });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error(err);
      res.status(502).json({ error: "Could not reach the transcription service." });
    }
  }
);

app.use((err, _req, res, next) => {
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Audio recording is too large (max 10 MB)." });
  }
  next(err);
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
