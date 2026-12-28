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
      redirect: "follow"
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

function isYouTube(url) {
  return ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(url.hostname.toLowerCase());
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
    if (!env.GEMINI_API_KEY) return json({ error: "Der KI-Schlüssel fehlt noch in den Worker-Secrets." }, 503);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Ungültige Anfrage." }, 400); }

    const raw = String(body.url || "").trim();
    if (!raw || raw.length > 2000) return json({ error: "Bitte einen gültigen Videolink einfügen." }, 400);

    let video;
    try { video = new URL(raw); } catch { return json({ error: "Das ist keine gültige URL." }, 400); }

    if (video.protocol !== "https:" || !isYouTube(video)) {
      return json({
        error: "Aktuell kann die KI-Anbindung nur öffentliche YouTube-Videos direkt analysieren. Instagram- und TikTok-Links sind noch nicht zuverlässig zugänglich."
      }, 422);
    }

    const description = await getYouTubeDescription(video.toString());

    const prompt = `Analysiere das YouTube-Video UND die zusätzlich bereitgestellte Videobeschreibung.
Die Videobeschreibung ist eine wichtige Rezeptquelle: Lies sie vollständig und übernimm daraus ausdrücklich genannte Zutaten und Mengen exakt, auch wenn sie im Video selbst nicht eingeblendet oder gesprochen werden.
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
Schätze Portionen nur, wenn es plausibel aus Video oder Beschreibung hervorgeht; sonst verwende 2.
Schreibe Zutaten und Schritte auf Deutsch und halte die Anleitung praktisch.
Wenn das Video kein Kochrezept enthält, setze title auf "Kein Rezept erkannt" und erkläre den Grund in notes.`;

    let ai;
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          model: MODEL,
          input: [
            { type: "video", uri: video.toString(), processing: "static" },
            { type: "text", text: description
              ? "ÖFFENTLICHE YOUTUBE-VIDEOBESCHREIBUNG (kann Zutaten und Mengen enthalten):\\n\\n" + description
              : "Hinweis: Die öffentliche Videobeschreibung konnte nicht automatisch geladen werden. Nutze die Angaben im Video." },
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
                ingredients: { type: "array", items: { type: "string" } },
                steps: { type: "array", items: { type: "string" } },
                notes: { type: "string" }
              },
              required: ["title", "category", "servings", "ingredients", "steps", "notes"]
            }
          }
        })
      });

      ai = await response.json();
      if (!response.ok) {
        const message = ai?.error?.message || ai?.message || "Der KI-Dienst hat die Anfrage abgelehnt.";
        return json({ error: message }, response.status === 429 ? 429 : 502);
      }
    } catch {
      return json({ error: "Der KI-Dienst ist gerade nicht erreichbar. Bitte später erneut versuchen." }, 502);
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
      return json({ error: "Die KI-Antwort ließ sich nicht als Rezept lesen. Bitte versuche es mit einem anderen öffentlichen YouTube-Video." }, 502);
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
        error: "Die KI konnte aus diesem Video keine vollständige Zutatenliste und Zubereitung erkennen. Bitte probiere ein anderes öffentliches YouTube-Video mit klar sichtbaren Zutaten und Kochschritten."
      }, 422);
    }

    return json({
      recipe: {
        title: String(data.title || data.name || data.rezeptname || "Unbenanntes Rezept"),
        category: String(data.category || data.kategorie || ""),
        servings: Math.max(1, Math.min(30, Number(data.servings || data.portions || data.portionen) || 2)),
        ingredients: ingredients.join("\n"),
        steps: steps.map((x, i) => (i + 1) + ". " + x).join("\n"),
        notes: String(data.notes || data.hinweise || ""),
        url: video.toString()
      }
    });
  }
};
