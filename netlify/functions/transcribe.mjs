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

export default async (req) => {
  const apiKey = Netlify.env.get("LLM_API_KEY");
  const baseUrl = Netlify.env.get("LLM_BASE_URL") || "https://api.groq.com/openai/v1";
  const sttModel = Netlify.env.get("LLM_STT_MODEL") || "whisper-large-v3-turbo";

  if (!apiKey) {
    return Response.json(
      { error: "LLM_API_KEY is not configured in Netlify environment variables." },
      { status: 500 }
    );
  }

  const audioBuffer = await req.arrayBuffer();
  if (!audioBuffer || audioBuffer.byteLength === 0) {
    return Response.json({ error: "No audio received." }, { status: 400 });
  }

  const rawType = req.headers.get("content-type") || "audio/webm";
  const mime = rawType.split(";")[0].trim().toLowerCase();
  const ext = AUDIO_EXTENSIONS[mime] || "webm";

  const form = new FormData();
  form.append("file", new Blob([audioBuffer], { type: mime }), `recording.${ext}`);
  form.append("model", sttModel);

  try {
    const upstream = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });

    if (!upstream.ok) {
      console.error("STT error", upstream.status, await upstream.text());
      const error =
        upstream.status === 429 ? "Rate limit reached. Wait a minute and try again."
        : upstream.status === 401 ? "The API key was rejected. Check LLM_API_KEY in Netlify."
        : "Could not transcribe audio.";
      return Response.json({ error }, { status: 502 });
    }

    const data = await upstream.json();
    return Response.json({ text: (data.text || "").trim() });
  } catch (err) {
    console.error("Transcribe function error", err);
    return Response.json({ error: "Could not reach the transcription service." }, { status: 502 });
  }
};

export const config = {
  path: "/api/transcribe",
  method: ["POST"],
};
