import mammoth from "mammoth";
import { extractText } from "unpdf";

const MAX_DOC_CHARS = 24000;

export default async (req) => {
  const rawBuffer = await req.arrayBuffer();
  if (!rawBuffer || rawBuffer.byteLength === 0) {
    return Response.json({ error: "No file received." }, { status: 400 });
  }

  const buffer = Buffer.from(rawBuffer);
  const rawName = req.headers.get("x-file-name");
  const name = rawName ? decodeURIComponent(rawName) : "document";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";

  try {
    let text = "";
    let pageCount = null;

    if (ext === "pdf") {
      const result = await extractText(new Uint8Array(rawBuffer), { mergePages: true });
      text = Array.isArray(result.text) ? result.text.join("\n\n") : result.text || "";
      pageCount = result.totalPages ?? null;
    } else if (ext === "docx") {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value || "";
    } else if (["txt", "md", "csv"].includes(ext)) {
      text = buffer.toString("utf8");
    } else if (ext === "doc") {
      return Response.json(
        { error: "Legacy .doc files are not supported. Save it as .docx or .pdf." },
        { status: 400 }
      );
    } else {
      return Response.json(
        { error: "Unsupported file type. Upload a PDF, DOCX, TXT, MD, CSV, or image." },
        { status: 400 }
      );
    }

    const cleaned = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!cleaned) {
      return Response.json(
        {
          error:
            "No readable text found in this file. If it's a scanned PDF, upload page screenshots as images.",
        },
        { status: 400 }
      );
    }

    return Response.json({
      name,
      text: cleaned.slice(0, MAX_DOC_CHARS),
      pageCount,
      originalLength: cleaned.length,
      truncated: cleaned.length > MAX_DOC_CHARS,
    });
  } catch (err) {
    console.error("Upload parse error", err);
    return Response.json(
      { error: `Could not read "${name}". Make sure the file is valid.` },
      { status: 400 }
    );
  }
};

export const config = {
  path: "/api/upload",
  method: ["POST"],
};
