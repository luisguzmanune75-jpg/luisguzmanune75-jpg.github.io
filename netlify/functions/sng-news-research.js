const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const ZONES = {
  "France": { query: "France", language: "fr" },
  "Espagne": { query: "España OR Espagne", language: "es" },
  "République dominicaine": { query: "República Dominicana OR République dominicaine", language: "es" },
  "International": { query: "international world", language: "fr" },
  "Économie": { query: "économie France économie mondiale", language: "fr" },
  "Sports": { query: "sport football actualités", language: "fr" },
  "Sciences et technologie": { query: "science technologie", language: "fr" }
};

function respond(statusCode, payload) {
  return { statusCode, headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(payload) };
}

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  if (event.httpMethod !== "POST") return respond(405, { error: "Méthode non autorisée." });

  const NEWS_API_KEY = process.env.NEWS_API_KEY;
  const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  if (!NEWS_API_KEY || !OPENAI_API_KEY) {
    return respond(503, { error: "Configuration serveur incomplète : NEWS_API_KEY ou OPENAI_API_KEY absent." });
  }

  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return respond(400, { error: "JSON invalide." }); }

  const zone = ZONES[body.zone] ? body.zone : "France";
  const format = typeof body.format === "string" ? body.format.slice(0, 100) : "Article court pour SNG Portal";
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 180) : "";
  const manualSources = typeof body.sources === "string" ? body.sources.trim().slice(0, 5000) : "";
  const config = ZONES[zone];
  const query = [config.query, topic].filter(Boolean).join(" ");
  const newsUrl = new URL("https://newsapi.org/v2/everything");
  newsUrl.searchParams.set("q", query);
  newsUrl.searchParams.set("language", config.language);
  newsUrl.searchParams.set("sortBy", "publishedAt");
  newsUrl.searchParams.set("pageSize", "8");
  newsUrl.searchParams.set("apiKey", NEWS_API_KEY);

  try {
    const newsResponse = await fetch(newsUrl.toString());
    const newsData = await newsResponse.json().catch(() => ({}));
    if (!newsResponse.ok || newsData.status === "error") {
      console.error("SNG NEWS search error:", newsData);
      return respond(502, { error: "La recherche d’actualités a échoué. Vérifiez la configuration NEWS_API_KEY du serveur." });
    }

    const articles = (newsData.articles || []).filter(a => a && a.title && a.url).slice(0, 8).map(a => ({
      title: String(a.title).slice(0, 300),
      description: String(a.description || "").slice(0, 700),
      source: String(a.source?.name || "Source non précisée").slice(0, 120),
      publishedAt: a.publishedAt || "",
      url: a.url
    }));

    if (!articles.length && !manualSources) {
      return respond(200, { reply: "Aucun article récent exploitable n’a été trouvé pour cette recherche. Modifiez le sujet ou ajoutez des sources manuellement.", articles: [] });
    }

    const sourceText = articles.map((a, i) => "[" + (i + 1) + "] " + a.title + "\nMédia : " + a.source + "\nDate : " + a.publishedAt + "\nRésumé : " + a.description + "\nURL : " + a.url).join("\n\n");
    const prompt = "Zone : " + zone + "\nFormat : " + format + "\nSujet demandé : " + (topic || "Les principales actualités récentes") + "\n\nARTICLES RETOURNÉS PAR LE MOTEUR DE RECHERCHE :\n" + sourceText + "\n\nSOURCES AJOUTÉES PAR L’ÉDITEUR :\n" + (manualSources || "Aucune") + "\n\nRÈGLES ÉDITORIALES STRICTES : rédige en français. Utilise uniquement les informations explicitement présentes dans les articles et sources ci-dessus. N’invente aucun fait, chiffre, date, citation ou contexte. Ne présente pas une information d’un titre seul comme confirmée si le résumé ne l’étaye pas. Si les sources se contredisent ou sont trop pauvres, dis-le et limite le texte. Indique les dates et médias disponibles. N’affirme pas que tu as lu l’article complet : tu disposes seulement des titres, résumés et métadonnées retournés. Prépare le format demandé, puis ajoute « Sources consultées » avec les URL exactes et « Points à vérifier ». Si les articles ne permettent pas un article fiable, produis une fiche de vérification au lieu de combler les lacunes.";

    const aiResponse = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + OPENAI_API_KEY },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "Tu es SNG NEWS, assistant de rédaction journalistique. Priorité absolue à l’exactitude, à la traçabilité et à la prudence. N’invente jamais de faits ou de sources." },
          { role: "user", content: prompt }
        ],
        max_tokens: 1100,
        temperature: 0.2
      })
    });
    const aiData = await aiResponse.json().catch(() => ({}));
    if (!aiResponse.ok) {
      console.error("SNG NEWS OpenAI error:", aiData);
      return respond(502, { error: "Les articles ont été trouvés, mais la rédaction IA a échoué." });
    }

    const reply = aiData.choices?.[0]?.message?.content || "La rédaction n’a pas renvoyé de texte.";
    return respond(200, { reply, articles });
  } catch (error) {
    console.error("SNG NEWS research error:", error);
    return respond(500, { error: "Erreur technique pendant la recherche d’actualités." });
  }
}
