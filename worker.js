const ALLOWED_ORIGIN = "https://bagerb.github.io";
const MODEL = "gemini-3.5-flash-lite";

function json(data, status=200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }
  });
}


async function getYouTubeDescription(videoUrl) {
  try {
    const page = await fetch(videoUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; RecipeBox/1.0)",
        "Accept-Language": "de-DE,de;q=0.9,en;q=0.8"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(10000)
    });
    if (!page.ok) return "";
    const html = await page.text();

    // YouTube embeds the full public description in its player response.
    const match = html.match(/"shortDescription"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (match) {
      try {
        const decoded = JSON.parse('"'+match[1]+'"');
        if (decoded.trim()) return decoded.slice(0, 12000);
      } catch {}
    }

    // Fallback: the Open Graph description is often available even when
    // the full player response is not.
    const meta = html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']*)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["'](?:og:description|description)["']/i);
    if (meta?.[1]) {
      return meta[1]
        .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .slice(0, 12000);
    }
  } catch {}
  return "";
}


async function uploadVideoToGemini(file, apiKey) {
  const mimeType = file.type || "video/mp4";
  const start = await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files", {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(file.size),
      "X-Goog-Upload-Header-Content-Type": mimeType,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ file: { display_name: (file.name || "recipebox-video").slice(0, 100) } })
  });
  if (!start.ok) throw new Error("Google konnte den Video-Upload nicht starten: " + (await start.text()).slice(0, 500));
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Google hat keine Upload-Adresse zurückgegeben.");
  const uploaded = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize"
    },
    body: file.bytes
  });
  const result = await uploaded.json();
  if (!uploaded.ok || !result.file?.name || !result.file?.uri) {
    throw new Error(result.error?.message || "Der Video-Upload bei Google ist fehlgeschlagen.");
  }
  return { name: result.file.name, uri: result.file.uri, mimeType: result.file.mimeType || mimeType };
}

async function waitForGeminiFile(fileName, apiKey) {
  for (let attempt = 0; attempt < 18; attempt++) {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/" + fileName, {
      headers: { "x-goog-api-key": apiKey }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "Der Video-Status konnte nicht abgefragt werden.");
    if (data.state === "ACTIVE") return data;
    if (data.state === "FAILED") throw new Error("Google konnte das Video nicht verarbeiten.");
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error("Die Videoverarbeitung dauert zu lange. Bitte versuche es mit einem kürzeren Clip erneut.");
}

async function deleteGeminiFile(fileName, apiKey) {
  if (!fileName) return;
  try {
    await fetch("https://generativelanguage.googleapis.com/v1beta/" + fileName, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey }
    });
  } catch {}
}

function isYouTube(url) {
  return ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(url.hostname.toLowerCase());
}
function isInstagram(url) {
  return ["instagram.com", "www.instagram.com", "m.instagram.com"].includes(url.hostname.toLowerCase());
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function readMeta(html, wanted) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3] ?? match[4] ?? "");
    }
    const key = String(attrs.property || attrs.name || "").toLowerCase();
    if (wanted.includes(key) && attrs.content) return attrs.content.trim();
  }
  return "";
}

async function getInstagramMetadata(permalink) {
  const result = {
    title: "", caption: "", captionSource: "", imageUrl: "",
    oembedAvailable: false, embedAvailable: false, oembedType: ""
  };
  const pageUrl = new URL(permalink);
  pageUrl.search = "";
  pageUrl.hash = "";
  const oembedUrl = "https://graph.facebook.com/v27.0/instagram_oembed?url=" +
    encodeURIComponent(pageUrl.toString()) + "&hidecaption=false&omitscript=true";

  const [embedResult, pageResult] = await Promise.allSettled([
    fetch(oembedUrl, { headers: { "Accept": "application/json" }, signal: AbortSignal.timeout(10000) }),
    fetch(pageUrl.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; RecipeBox/1.0)",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "de-DE,de;q=0.9,en;q=0.8"
      },
      redirect: "follow"
    })
  ]);

  if (embedResult.status === "fulfilled" && embedResult.value.ok) {
    try {
      const data = await embedResult.value.json();
      result.oembedAvailable = true;
      result.embedAvailable = typeof data.html === "string" && data.html.length > 0;
      result.oembedType = String(data.type || "");
      const embeddedText = decodeHtml(String(data.html || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
      if (embeddedText.length > 25) {
        result.caption = embeddedText;
        result.captionSource = "oEmbed HTML";
      }
    } catch {}
  }

  if (pageResult.status === "fulfilled" && pageResult.value.ok) {
    try {
      const html = (await pageResult.value.text()).slice(0, 3_000_000);
      result.title = readMeta(html, ["og:title", "twitter:title"]) ||
        decodeHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
      result.imageUrl = readMeta(html, ["og:image", "twitter:image"]);
      const pageCaption = readMeta(html, ["og:description", "description", "twitter:description"]);
      if (pageCaption.length > result.caption.length) {
        result.caption = pageCaption;
        result.captionSource = "öffentliche Seiten-Metadaten";
      }
    } catch {}
  }

  result.caption = decodeHtml(result.caption).replace(/\s+/g, " ").trim().slice(0, 12000);
  result.title = decodeHtml(result.title).replace(/\s+/g, " ").trim().slice(0, 500);
  return result;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (origin !== ALLOWED_ORIGIN) return new Response("Forbidden", { status: 403 });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Vary": "Origin"
      }});
    }

    if (request.method !== "POST") return json({ error: "Nur POST ist erlaubt." }, 405);

    let body = {};
    let uploadedFile = null;
    let uploadedFileName = "";
    const contentType = request.headers.get("Content-Type") || "";
    if (contentType.includes("multipart/form-data")) {
      let form;
      try { form = await request.formData(); } catch { return json({ error: "Die Videodatei konnte nicht gelesen werden." }, 400); }
      const file = form.get("video");
      if (!(file instanceof File) || !file.size) return json({ error: "Bitte wähle eine Videodatei aus." }, 400);
      if (file.size > 50 * 1024 * 1024) return json({ error: "Das Video ist größer als 50 MB. Bitte wähle einen kürzeren Clip." }, 413);
      const allowedTypes = ["video/mp4", "video/quicktime", "video/webm", "video/x-m4v", "video/3gpp", "video/x-msvideo", "video/x-matroska"];
      if (file.type && !allowedTypes.includes(file.type) && !file.type.startsWith("video/")) return json({ error: "Bitte lade eine Videodatei hoch (MP4, MOV oder WebM)." }, 415);
      try {
        uploadedFile = { name: file.name || "recipebox-video", size: file.size, type: file.type || "video/mp4", bytes: await file.arrayBuffer() };
      } catch { return json({ error: "Die Videodatei konnte nicht verarbeitet werden." }, 400); }
    } else {
      try { body = await request.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }
    }

    let video = null;
    let description = "";
    let instagramTextOnly = false;
    let instagramMetadata = null;
    if (!uploadedFile) {
      const raw = String(body.url || "").trim();
      if (!raw || raw.length > 2000) return json({ error: "Bitte wähle ein Video aus oder füge einen YouTube-Link ein." }, 400);
      try { video = new URL(raw); } catch { return json({ error: "Das ist keine gültige URL." }, 400); }
      if (video.protocol !== "https:") return json({ error: "Bitte verwende einen HTTPS-Link." }, 400);
      if (isYouTube(video)) {
        description = await getYouTubeDescription(video.toString());
      } else if (isInstagram(video)) {
        instagramTextOnly = true;
        instagramMetadata = await getInstagramMetadata(video.toString());
        if (body.inspectInstagram === true) {
          return json({ instagramMetadata });
        }
        description = String(body.text || "").trim().slice(0, 12000);
        if (!description || description.length < 25) {
          description = instagramMetadata.caption || "";
        }
        if (!description || description.length < 25) {
          return json({
            error: "Instagram hat den Link erkannt, aber keine öffentlich lesbare Rezept-Caption mitgeliefert. Die Einbettungsdaten reichen nicht für eine Videoanalyse. Wenn dein Gerät eine Videodatei teilt, können wir diese analysieren; sonst füge bitte die Caption ein.",
            instagramMetadata
          }, 422);
        }
      } else {
        return json({ error: "Für die automatische Videoanalyse werden aktuell öffentliche YouTube-Videos unterstützt. Instagram kann derzeit nur anhand des beim Teilen mitgelieferten Rezepttexts ausgewertet werden." }, 422);
      }
    }

    if (!env.GEMINI_API_KEY) return json({ error: "Der KI-Schlüssel fehlt noch in den Worker-Secrets." }, 503);

    const prompt = `Analysiere das bereitgestellte Rezeptmaterial.
Die Beschreibung bzw. der geteilte Text ist eine wichtige Rezeptquelle: Lies ihn vollständig und übernimm daraus ausdrücklich genannte Zutaten und Mengen exakt.
Wenn Video und Beschreibung unterschiedliche Mengen nennen, weise in notes kurz darauf hin und bevorzuge keine davon stillschweigend.
Erfinde keine Zutaten oder Mengen. Schreibe nur dann "Menge nicht angegeben", wenn weder in der Beschreibung noch im Video eine Menge auffindbar ist.
Antworte ausschließlich mit gültigem JSON und genau diesen Feldern:
{
  "title": "Rezeptname",
  "category": "passende Kategorie",
  "servings": 2,
  "ingredients": ["Zutat mit Menge", "Zutat mit Menge"],
  "steps": ["Schritt 1", "Schritt 2"],
  "notes": "Unsicherheiten oder fehlende Angaben"
}
Gib die erkannte Original-Portionszahl an. Wenn keine verlässliche Portionszahl erkennbar ist, verwende 0 statt zu raten.
Schreibe Zutaten und Schritte auf Deutsch und halte die Anleitung praktisch.
Wenn das bereitgestellte Material kein Kochrezept enthält, setze title auf "Kein Rezept erkannt" und erkläre den Grund in notes.
Wenn ein Video vorliegt, bestimme zusätzlich den Zeitstempel in Sekunden für einen klaren Frame, auf dem das fertige Gericht appetitlich und vollständig angerichtet zu sehen ist. Bevorzuge den Moment nach dem Anrichten, nicht Zwischenschritte. Wenn kein passender Moment erkennbar ist, gib 0 zurück.
Ergänze das JSON-Feld "image_timestamp_seconds" als Zahl.`;

    let ai;
    try {
      if (uploadedFile) {
        const fileRef = await uploadVideoToGemini(uploadedFile, env.GEMINI_API_KEY);
        uploadedFileName = fileRef.name;
        uploadedFile.uri = fileRef.uri;
        uploadedFile.mimeType = fileRef.mimeType;
        await waitForGeminiFile(uploadedFileName, env.GEMINI_API_KEY);
      }
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          model: MODEL,
          store: false,
          input: [
            ...(uploadedFile ? [{ type: "video", uri: uploadedFile.uri, mime_type: uploadedFile.mimeType }] : instagramTextOnly ? [] : [{ type: "video", uri: video.toString(), processing: "static" }]),
            ...(!uploadedFile ? [{ type: "text", text: description
              ? (instagramTextOnly ? "VOM NUTZER AUS INSTAGRAM MITGETEILTER REZEPTTEXT / CAPTION:\\n\\n" : "ÖFFENTLICHE YOUTUBE-VIDEOBESCHREIBUNG:\\n\\n") + description
              : "Hinweis: Es wurde keine zusätzliche Beschreibung übermittelt. Nutze die Angaben im Video." }] : []),
            { type: "text", text: prompt }
          ],
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                title: { type: "string" },
                category: { type: "string" },
                servings: { type: "integer" },
                image_timestamp_seconds: { type: "number" },
                ingredients: { type: "array", items: { type: "string" } },
                steps: { type: "array", items: { type: "string" } },
                notes: { type: "string" }
              },
              required: ["title", "category", "servings", "ingredients", "steps", "notes", "image_timestamp_seconds"]
            }
          }
        })
      });

      ai = await response.json();
      if (uploadedFileName) await deleteGeminiFile(uploadedFileName, env.GEMINI_API_KEY);
      if (!response.ok) {
        const message = ai?.error?.message || ai?.message || "Der KI-Dienst hat die Anfrage abgelehnt.";
        return json({ error: message }, response.status === 429 ? 429 : 502);
      }
    } catch (error) {
      if (uploadedFileName) await deleteGeminiFile(uploadedFileName, env.GEMINI_API_KEY);
      return json({ error: error?.message || "Der KI-Dienst ist gerade nicht erreichbar. Bitte später erneut versuchen." }, 502);
    }

    const outputText = ai?.output_text ||
      ai?.steps?.filter(step => step.type === "model_output")
        ?.flatMap(step => step.content || [])
        ?.filter(part => part.type === "text")
        ?.map(part => part.text || "")
        ?.join("\n")
        ?.trim();

    if (!outputText) return json({ error: "Die KI hat kein lesbares Rezept zurückgegeben." }, 502);

    let recipe;
    try {
      const cleaned = outputText.replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
      recipe = JSON.parse(cleaned);
    } catch {
      return json({ error: "Die KI-Antwort ließ sich nicht als Rezept lesen. Bitte versuche es mit einem anderen Video." }, 502);
    }

    // Normalize common model variations: arrays, newline-separated text,
    // localized field names, or a nested "recipe" object.
    const data = recipe?.recipe && typeof recipe.recipe === "object" ? recipe.recipe : recipe;
    const toList = (value) => {
      if (Array.isArray(value)) return value.map(x => typeof x === "string" ? x : JSON.stringify(x)).filter(Boolean);
      if (typeof value === "string") return value.split(/\r?\n/).map(x => x.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
      if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => `${k}: ${v}`);
      return [];
    };

    const ingredients = toList(data?.ingredients ?? data?.ingredienten ?? data?.zutaten ?? data?.ingredients_list);
    const steps = toList(data?.steps ?? data?.instructions ?? data?.zubereitung ?? data?.preparation ?? data?.anleitung);

    if (!ingredients.length || !steps.length) {
      return json({
        error: "Die KI konnte aus dem geteilten Material keine vollständige Zutatenliste und Zubereitung erkennen. Bitte ergänze den Rezepttext oder probiere ein anderes Video."
      }, 422);
    }

    return json({
      recipe: {
        title: String(data.title || data.name || data.rezeptname || "Unbenanntes Rezept"),
        category: String(data.category || data.kategorie || ""),
        servings: Math.max(0, Math.min(30, Number(data.servings ?? data.portions ?? data.portionen) || 0)),
        imageTimestampSeconds: Math.max(0, Number(data.image_timestamp_seconds || data.imageTimestampSeconds) || 0),
        ingredients: ingredients.join("\n"),
        steps: steps.map((x, i) => (i + 1) + ". " + x).join("\n"),
        notes: String(data.notes || data.hinweise || ""),
        url: video ? video.toString() : ""
      }
    });
  }
};
