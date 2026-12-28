# RecipeBox – KI-Analyse einrichten

Die KI-Schnittstelle liegt in `worker.js`. Der Gemini-Schlüssel gehört **nur** als Cloudflare-Secret in den Worker – niemals in `index.html` oder ins GitHub-Repository.

## Was die erste Version kann

- Öffentliche YouTube-Videos an Gemini zur Videoanalyse weitergeben.
- Zutaten, Mengen, Portionen und Zubereitung als Rezeptentwurf zurückgeben.
- Den Entwurf in RecipeBox zum Prüfen und Bearbeiten öffnen.
- Das Rezept wird erst gespeichert, wenn du in RecipeBox auf „Rezept speichern“ klickst.

Instagram- und TikTok-Links sind noch nicht freigeschaltet: Die Plattformen stellen die Videodaten nicht zuverlässig als direkt analysierbare öffentliche Videoquelle bereit. Der Worker weist solche Links ausdrücklich zurück, statt ein Rezept zu erfinden.

## Einrichtung – ohne kostenpflichtiges Upgrade

1. Bei Google AI Studio einen Gemini-API-Schlüssel erstellen und prüfen, ob dein Projekt den kostenlosen API-Zugang hat: https://aistudio.google.com/app/apikey
2. **Kein kostenpflichtiges Abrechnungskonto verknüpfen und kein Upgrade aktivieren.** Wenn der kostenlose Zugang nicht verfügbar ist, hier stoppen und erst gemeinsam die Optionen prüfen.
3. Bei Cloudflare ein kostenloses Konto erstellen: https://dash.cloudflare.com/sign-up
4. In Cloudflare **Workers & Pages → Create → Worker** öffnen und einen Worker anlegen.
5. Den Inhalt dieser Datei `worker.js` in den Worker-Editor kopieren und deployen.
6. Im Worker unter **Settings → Variables and Secrets** ein Secret hinzufügen:
   - Name: `GEMINI_API_KEY`
   - Value: der API-Schlüssel aus Google AI Studio
   - Typ: **Secret**, nicht Plaintext Variable.
7. Worker erneut deployen. Die öffentliche Worker-Adresse kopieren.
8. In `index.html` die Zeile `const AI_ENDPOINT='PASTE_CLOUDFLARE_WORKER_URL_HERE';` durch die echte Worker-Adresse ersetzen und die Datei in GitHub speichern.

## Kosten- und Sicherheitshinweise

- Der Worker-Code verwendet den kostenlosen Cloudflare-Worker-Tarif. Kein kostenpflichtiges Upgrade aktivieren.
- Gemini-Nutzung hängt von der tatsächlichen kostenlosen Kontingentberechtigung und den aktuellen Limits des Google-Projekts ab. Ohne aktives kostenpflichtiges Billing kann eine Anfrage bei fehlendem Free-Tier-Zugang fehlschlagen; es soll dann nicht auf einen bezahlten Tarif ausgewichen werden.
- Der Gemini-Schlüssel wird serverseitig als Cloudflare-Secret gespeichert.
- Die CORS-Prüfung lässt Browser-Anfragen nur von `https://bagerb.github.io` zu. Das ist eine zusätzliche Schutzmaßnahme, aber keine vollständige Zugangskontrolle gegen direkte API-Aufrufe. Vor einer öffentlichen Freigabe an viele Nutzer sollten wir Missbrauchsschutz/Rate-Limits ergänzen.
- Das Video wird zur Analyse an Google Gemini übermittelt. Die fertigen Rezepte bleiben anschließend lokal im Browser gespeichert.

