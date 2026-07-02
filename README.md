# Explain Like I'm 5 Chrome Extension

Highlight text on any page, click the floating bubble, and get a simpler version, practical examples, and notes on difficult words.

## What is implemented

- Manifest V3 extension scaffold
- Selection detection on any webpage
- Floating in-page bubble UI
- Background service worker that calls a proxy endpoint
- Minimal Node proxy with Gemini support and a fallback demo mode

## Run the proxy

1. Copy `proxy/.env.example` to `proxy/.env` or export the variables in your shell.
2. Set `GEMINI_API_KEY`.
3. From this folder, run `npm run proxy`.

If no API key is set, the proxy still returns a structured fallback response so the UI can be tested.

## Load the extension

1. Open Chrome and go to `chrome://extensions`.
2. Turn on Developer mode.
3. Click Load unpacked.
4. Select this `explain-five` folder.

## Notes

- The extension points to `http://localhost:8787/api/explain` by default.
- You can change the proxy URL in `background.js` or store a different one in `chrome.storage.local`.
- The current version focuses on the highlight-to-explain flow and keeps the UI lightweight.