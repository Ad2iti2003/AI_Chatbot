# AI Chatbot (React + Node.js + LLM API)

Ask questions and get streamed answers. Includes 3 prompt modes, a temperature
slider, multi-turn memory, a Stop button and error handling.

## Run it (Node.js 20 or newer)
1. Get a free API key at https://console.groq.com/keys
2. `npm run install:all`
3. Copy `server/.env.example` to `server/.env` and paste your key
4. Terminal 1: `npm run server`
5. Terminal 2: `npm run client`, then open http://localhost:5173

## How it works
React -> POST /api/chat -> Express (adds system prompt) -> LLM API
The answer streams back the same way.

## Concepts 
- **LLM:** a model that generates text by predicting the next token.
- **Prompt engineering:** writing instructions that shape the output. See `server/prompts.js`.
- **API integration:** the backend calls the LLM so the API key never reaches the browser.
- **Temperature:** controls randomness. Low picks likely tokens; high gives more variety.
  It does not make answers more correct.
- **Memory:** the API is stateless, so recent messages are sent with every request.
- **Streaming:** tokens are shown as they arrive, so the user waits less.

## Limitations
Chats are lost on refresh, and there is no login or per-user rate limit.
Add these before making it public.

live demo - https://echo-mind-chatbot-kappa.vercel.app/
