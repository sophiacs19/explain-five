const DEFAULT_PROXY_URL = "http://localhost:8787/api/explain";
const REQUEST_TIMEOUT_MS = 30000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.debug('[explain-five] onMessage received', { type: message?.type });

  if (!message || message.type !== "EXPLAIN_SELECTION") {
    console.debug('[explain-five] ignoring non-EXPLAIN_SELECTION message');
    return false;
  }

  explainSelection(message)
    .then((data) => {
      console.debug('[explain-five] explainSelection succeeded', { source: data?.source });
      sendResponse({ ok: true, data });
    })
    .catch((error) => {
      const errorMsg = error instanceof Error ? error.message : "Unable to explain the selected text.";
      console.error('[explain-five] explainSelection failed', errorMsg);
      sendResponse({ ok: false, error: errorMsg });
    });

  return true;
});

async function explainSelection(message) {
  const text = normalizeText(message.text);

  if (!text) {
    throw new Error("Select some text first.");
  }

  const proxyUrl = await getProxyUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(proxyUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text,
        pageUrl: message.pageUrl || ""
      }),
      signal: controller.signal
    });

    const payload = await readJson(response);

    if (!response.ok) {
      throw new Error(payload.error || `Proxy request failed with status ${response.status}.`);
    }

    return normalizeExplanation(payload);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The explanation request timed out.");
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function getProxyUrl() {
  const result = await chrome.storage.local.get({ proxyUrl: DEFAULT_PROXY_URL });
  const proxyUrl = normalizeText(result.proxyUrl);

  if (!proxyUrl) {
    throw new Error("No proxy URL is configured.");
  }

  return proxyUrl;
}

async function readJson(response) {
  const text = await response.text();

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function normalizeExplanation(payload) {
  const simplifiedText = normalizeText(payload.simplifiedText) || "No simplified explanation was returned.";
  const examples = Array.isArray(payload.examples)
    ? payload.examples.map((example) => normalizeText(example)).filter(Boolean).slice(0, 4)
    : [];

  const difficultWords = Array.isArray(payload.difficultWords)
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
    source: normalizeText(payload.source) || "proxy"
  };
}

function normalizeText(value) {
  return typeof value === "string" ? value.trim() : "";
}