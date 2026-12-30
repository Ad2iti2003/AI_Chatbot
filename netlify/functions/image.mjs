export default async (req) => {
  const imageApiKey = Netlify.env.get("IMAGE_API_KEY");
  const imageBaseUrl = Netlify.env.get("IMAGE_BASE_URL") || "https://api.openai.com/v1";
  const imageModel = Netlify.env.get("IMAGE_MODEL") || "gpt-image-1";

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { prompt, size = "768x768" } = body ?? {};
  const cleanPrompt = typeof prompt === "string" ? prompt.trim() : "";
  if (!cleanPrompt) {
    return Response.json({ error: "Enter an image prompt first." }, { status: 400 });
  }
  if (cleanPrompt.length > 1000) {
    return Response.json({ error: "Image prompt must be under 1000 characters." }, { status: 400 });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);

  try {
    if (imageApiKey) {
      const upstream = await fetch(`${imageBaseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${imageApiKey}`,
        },
        body: JSON.stringify({
          model: imageModel,
          prompt: cleanPrompt,
          size: "1024x1024",
          response_format: "b64_json",
        }),
        signal: controller.signal,
      });
      if (!upstream.ok) {
        console.error("Image API error", upstream.status, await upstream.text());
        return Response.json({ error: "Image generation failed." }, { status: 502 });
      }
      const data = await upstream.json();
      const first = data.data?.[0];
      if (first?.b64_json) {
        return Response.json({
          image: `data:image/png;base64,${first.b64_json}`,
          prompt: cleanPrompt,
          provider: imageModel,
        });
      }
      if (first?.url) {
        return Response.json({ image: first.url, prompt: cleanPrompt, provider: imageModel });
      }
      return Response.json({ error: "Image API returned no image." }, { status: 502 });
    }

    const [wRaw, hRaw] = String(size).split("x").map(Number);
    const width = Number.isFinite(wRaw) && wRaw >= 256 && wRaw <= 1024 ? Math.round(wRaw) : 768;
    const height = Number.isFinite(hRaw) && hRaw >= 256 && hRaw <= 1024 ? Math.round(hRaw) : 768;
    const seed = Math.floor(Math.random() * 1_000_000);
    const url =
      `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}` +
      `?width=${width}&height=${height}&nologo=true&seed=${seed}`;

    const upstream = await fetch(url, { signal: controller.signal });
    if (!upstream.ok) {
      console.error("Pollinations error", upstream.status, await upstream.text());
      return Response.json({ error: "Could not generate image right now. Try again." }, { status: 502 });
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return Response.json({ error: "Image service returned an unexpected response." }, { status: 502 });
    }
    const buffer = Buffer.from(await upstream.arrayBuffer());
    return Response.json({
      image: `data:${contentType};base64,${buffer.toString("base64")}`,
      prompt: cleanPrompt,
      provider: "pollinations",
    });
  } catch (err) {
    if (controller.signal.aborted) {
      return Response.json({ error: "Image generation timed out. Try again." }, { status: 504 });
    }
    console.error("Image generation error", err);
    return Response.json({ error: "Could not reach the image generation service." }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
};

export const config = {
  path: "/api/image",
  method: ["POST"],
};
