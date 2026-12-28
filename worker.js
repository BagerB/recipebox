const ALLOWED_ORIGIN = "https://bagerb.github.io";
const MODEL = "gemini-3.5-flash-lite";

function json(data, status=200, origin=ALLOWED_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }
  });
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
        error: "Aktuell kann die KI-Anbindung nur öffentliche YouTube-Videos direkt analysieren. Instagram- und TikTok-Links sind noch nicht zuverlässig zugänglich; wir ergänzen diese Plattformen separat."
      }, 422);
    }

    const prompt = `Analysiere das Video und extrahiere ausschließlich das darin gezeigte oder erklärte Rezept.
Erfinde keine Zutaten oder Mengen. Wenn eine Menge nicht erkennbar ist, schreibe "Menge nicht angegeben".
Antworte ausschließlich als gültiges JSON mit genau diesen Feldern:
{
 "title": "Rezeptname",
 "category": "passende Kategorie",
 "servings": 2,
 "ingredients": ["Zutat mit Menge", "Zutat mit Menge"],
 "steps": ["Schritt 1", "Schritt 2"],
 "notes": "Unsicherheiten oder fehlende Angaben"
}
Schätze Portionen nur, wenn es plausibel aus dem Video hervorgeht; sonst 2. Zutaten und Schritte in deutscher Sprache. Halte die Anleitung klar und praktisch. Wenn das Video kein Kochrezept enthält, gib title als "Kein Rezept erkannt" und erkläre es in notes.`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    let ai;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [
            { fileData: { fileUri: video.toString(), mimeType: "video/mp4" } },
            { text: prompt }
          ]}],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 3000 }
        })
      });
      ai = await response.json();
      if (!response.ok) {
        const message = ai?.error?.message || "Der KI-Dienst hat die Anfrage abgelehnt.";
        return json({ error: message }, response.status === 429 ? 429 : 502);
      }
    } catch {
      return json({ error: "Der KI-Dienst ist gerade nicht erreichbar. Bitte später erneut versuchen." }, 502);
    }

    const text = ai?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
    if (!text) return json({ error: "Die KI hat kein lesbares Rezept zurückgegeben." }, 502);
    let recipe;
    try { recipe = JSON.parse(text.replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "")); }
    catch { return json({ error: "Die KI-Antwort ließ sich nicht als Rezept lesen." }, 502); }

    if (!recipe || !Array.isArray(recipe.ingredients) || !Array.isArray(recipe.steps)) {
      return json({ error: "Die KI-Antwort enthält kein vollständiges Rezept." }, 502);
    }
    return json({
      recipe: {
        title: String(recipe.title || "Unbenanntes Rezept"),
        category: String(recipe.category || ""),
        servings: Math.max(1, Math.min(30, Number(recipe.servings) || 2)),
        ingredients: recipe.ingredients.map(x => String(x)).join("\n"),
        steps: recipe.steps.map((x, i) => (i + 1) + ". " + String(x)).join("\n"),
        notes: String(recipe.notes || ""),
        url: video.toString()
      }
    });
  }
};
