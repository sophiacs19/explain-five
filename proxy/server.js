const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { URL } = require("node:url");



const PORT = Number(process.env.PORT || 8787);
const MODEL = process.env.GEMINI_MODEL || "gemini-2.0-flash";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "POST" && requestUrl.pathname === "/api/explain") {
    try {
      const body = await readJsonBody(req);
      const text = normalizeText(body.text);

      if (!text) {
        sendJson(res, 400, { error: "The request needs a text field." });
        return;
      }

      if (!GEMINI_API_KEY) {
        sendJson(res, 200, buildFallbackExplanation(text));
        return;
      }

      const explanation = await explainWithGemini(text);
      sendJson(res, 200, explanation);
      return;
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : "The proxy failed to explain the text." });
      return;
    }
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`Explain Like I'm 5 proxy listening on http://localhost:${PORT}`);
});

async function explainWithGemini(text) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: [
              "You explain complicated text to a child who is five years old.",
              "Return strict JSON with exactly these keys: simplifiedText, examples, difficultWords.",
              "simplifiedText must be 2 to 4 short sentences in plain language.",
              "examples must be an array of 2 to 4 short, practical examples.",
              "difficultWords must be an array of objects with word and meaning strings.",
              "Do not include markdown or extra keys."
            ].join(" ")
          }
        ]
      },
      generationConfig: {
        temperature: 0.4,
        responseMimeType: "application/json"
      },
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Explain this text in a child-friendly way:\n\n${text}`
            }
          ]
        }
      ]
    })
  });

  const payload = await response.json();

  if (!response.ok) {
    const message = payload && payload.error && payload.error.message ? payload.error.message : `Gemini request failed with status ${response.status}.`;
    throw new Error(message);
  }

  const contentParts = payload && payload.candidates && payload.candidates[0] && payload.candidates[0].content && Array.isArray(payload.candidates[0].content.parts)
    ? payload.candidates[0].content.parts
    : [];
  const content = contentParts.map((part) => (part && typeof part.text === "string" ? part.text : "")).join("");
  const parsed = parseJson(content);

  return normalizeExplanation(parsed, text, "gemini");
}

function buildFallbackExplanation(text) {
  const cleanedText = normalizeText(text);
  const trimmedText = cleanedText.replace(/[\s]+/g, " ");
  const shortText = trimmedText.length > 220 ? `${trimmedText.slice(0, 220).trimEnd()}…` : trimmedText;
  const sentences = splitIntoSentences(trimmedText);
  const firstSentence = sentences[0] || shortText;
  const difficultWords = pickDifficultWords(trimmedText).slice(0, 6).map((word) => ({
    word,
    meaning: guessMeaning(word)
  }));

  return normalizeExplanation(
    {
      simplifiedText: `In simple words: ${firstSentence}. It means someone is trying to say the idea in a clearer, easier way.`,
      examples: [
        `If a friend asked about this, you could say: "${shortText}" in easier words.`,
        `Think of it like explaining the idea to someone who has never seen it before.`
      ],
      difficultWords
    },
    text,
    "fallback"
  );
}

function normalizeExplanation(payload, originalText, source) {
  const simplifiedText = normalizeText(payload && payload.simplifiedText) || `Here is the main idea: ${summarizeText(originalText)}.`;
  const examples = Array.isArray(payload && payload.examples)
    ? payload.examples.map((item) => normalizeText(item)).filter(Boolean).slice(0, 4)
    : [];
  const difficultWords = Array.isArray(payload && payload.difficultWords)
    ? payload.difficultWords
        .map((item) => ({
          word: normalizeText(item && item.word),
          meaning: normalizeText(item && item.meaning)
        }))
        .filter((item) => item.word && item.meaning)
        .slice(0, 8)
    : [];

  return {
    simplifiedText,
    examples,
    difficultWords,
    source
  };
}

function summarizeText(text) {
  const sentences = splitIntoSentences(normalizeText(text));
  return sentences[0] || normalizeText(text).slice(0, 140);
}

function splitIntoSentences(text) {
  return normalizeText(text)
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function pickDifficultWords(text) {
  const stopWords = new Set(["because", "however", "therefore", "something", "someone", "important", "different", "possible", "probably", "through", "between", "against", "without", "another", "information", "understand"]);
  const words = normalizeText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 7 && !stopWords.has(word));

  return Array.from(new Set(words));
}

function guessMeaning(word) {
  if (word.endsWith("tion") || word.endsWith("sion")) {
    return "A thing that happens or a result of an action.";
  }

  if (word.endsWith("ing")) {
    return "An action or something that is happening now.";
  }

  return "A harder word that may need a simpler explanation.";
}

async function readJsonBody(req) {
  const chunks = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const text = Buffer.concat(chunks).toString("utf8");

  if (!text) {
    return {};
  }

  return parseJson(text);
}

function parseJson(value) {
  if (typeof value !== "string") {
    return value || {};
  }

  try {
    return JSON.parse(value);
  } catch {
    return { error: "The model returned invalid JSON." };
  }
}

function normalizeText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);

  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });

  res.end(body);
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

