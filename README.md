# Lumen AI — Netlify / Vercel deployment

This folder deploys the Lumen chat website and its serverless chat API to **Netlify or Vercel**. The page has a ChatGPT-style interface, streaming replies, local browser chat history, settings, code copying and `.txt` code downloads, a calculator, and export. Auto, Lumeno, and Kyros are top-level model choices; the Lumeno and Kyros versions are organized in their own dropdowns. Visitors do not install anything.

The website provides text responses only. Code blocks can be downloaded as `.txt`; it does not generate images, video, or audio.

The response-length setting requests up to each selected Kyros model's published output ceiling of 128,000 tokens. Other models remain capped at 2,048 tokens. Provider and serverless execution limits still apply, so a large setting cannot guarantee a complete 5,000-line answer. Longer CoArena requests use more of the account-level daily allowance.

## How the AI hosting works

Netlify/Vercel serve the site and securely run the `/api/chat` function. Auto, Lumeno 1.0, and Lumeno 2.0 Code/Pro/Research use the server-side `OPENROUTER_API_KEY` and free-model fallback chains. Kyros 1.0, 1.1, 2.0, 2.1, and 2.3 use fixed CoArena model routes and the server-side `COARENA_API_KEY`. The app requests only their pinned model IDs, never falls back to another model or provider, and checks CoArena's public catalog before each request. It blocks the request unless all five allowlisted IDs still have zero prompt, completion, and override prices in the catalog; missing, malformed, unavailable, or nonzero pricing fails closed before any model request. This check uses the `pricing` fields, not `list_pricing`. CoArena's daily quota is account-level and shared by everyone using this public site. CoArena states that it stores Model API requests, replies, reasoning, tool calls, and usage regardless of the client's `store` setting, and may use them in datasets ([developer docs](https://coarena.ai/developers), [privacy policy](https://coarena.ai/privacy)); do not send confidential information. Current-news search and user-supplied webpage inspection require a server-side `TAVILY_API_KEY`; multiple supplied pages can be compared when all pages are successfully extracted. No provider key belongs in `public/` or browser code.

The Kyros dropdown maps Kyros 1.0 to `deepseek-v4-1-flash-1017`, Kyros 1.1 to `gpt-6-luna`, Kyros 2.0 to `gpt-6-1-terra`, Kyros 2.1 to `gpt-6-1-sol`, and Kyros 2.3 to `gpt-6-2-sol`. The CoArena catalog currently reports zero prompt and completion pricing for these five models, while its separate `list_pricing` fields are nonzero. The free allowance can change and has account-level daily limits. Do not add credits or top up the CoArena account; credits can enable billed access. A catalog price change or catalog outage disables Kyros requests until zero pricing is verifiable again.

If an API key is ever exposed, revoke it with the provider and create a replacement. Store provider keys only as server-side environment variables; never put them in chat, source code, `public/`, or client-side variables. Do not use public chat for confidential information.

Automatic chat history and optional memory are stored only in the visitor's browser. Memory is opt-in, can be reviewed/deleted in Settings, is omitted in private chats, and is sent only with chat requests while enabled; it is not persisted by the server.

## Deploy on Netlify

1. Create an OpenRouter API key and add it to Netlify as **`OPENROUTER_API_KEY`**. Optionally add a CoArena key as **`COARENA_API_KEY`** for Kyros and a Tavily key as **`TAVILY_API_KEY`** for web search. Keep all values secret.
2. Deploy this project as a Git-connected Netlify site with the project root as the base directory. `netlify.toml` sets `public/` as the publish directory and deploys the functions. A drag-and-drop upload of only `public/` does not deploy the chat function.
3. Redeploy after setting `OPENROUTER_API_KEY`. Visit `/api/status`; it should return `ready: true`.

The included `Deploy to Netlify.bat` uses Netlify CLI from the project root. It requires Node.js/npm and a Netlify account login.

## Deploy on Vercel

1. Revoke the CoArena key that was exposed in chat, then create a fresh API key in your CoArena account. Do not reuse or share the exposed key.
2. In Vercel, open the project → **Settings → Environment Variables → Add New**. Set the name to **`COARENA_API_KEY`**, paste the fresh key as its value, select **Production** (and **Preview** or **Development** only if you use those environments), then save. Do not use a `NEXT_PUBLIC_` variable, commit it, or paste it into chat.
3. Add **`OPENROUTER_API_KEY`** for Auto/Lumeno and **`TAVILY_API_KEY`** only if web search is enabled. These are separate optional integrations.
4. Redeploy the Vercel project so the serverless function receives the new environment variable. `vercel.json` publishes `public/`, and `api/` contains the serverless handlers. `Deploy to Vercel.bat` deploys to the existing project and domain using `VERCEL_TOKEN`; it does not change project environment variables.

## Costs and public access

The application routes use free OpenRouter variants. OpenRouter free-model requests share the configured API key's quota (usually 50 requests/day and 20/minute for accounts below the all-time credit threshold; check the current dashboard because limits can vary). Every fallback is another request. Visitors can cap model attempts per reply in Settings. When OpenRouter returns its platform free-request limit headers, the app stops further fallbacks and asks the user to wait rather than spending more requests; provider-specific 429s may try another free model, and exhausted rate limits return a clear 429 rather than a generic unavailable message. Check `GET /api/v1/key` or the OpenRouter dashboard for remaining quota and reset information. Free request limits reset on their schedule (daily request quota resets at 00:00 UTC); purchased credit balance does not refresh daily. Spending at least $10 in credits historically raises the free-model daily request ceiling to 1,000, but does not make paid model routes free. Neither the per-request cap nor evaluation tools can track provider usage from other applications. This is a public chat endpoint: anyone who can access the site can use the configured provider account. A basic per-instance rate limit is included, but public use can still consume quota. Review `LICENSE` and keep `NOTICE` with the project.

## Model evaluation

Run `node scripts/model-evaluation.mjs` for a dry-run plan; it makes no provider requests. Add `--run` to execute the fixed scorecard prompts against Code, Pro, Research, and Auto (one model attempt per app request by default). `--attempts=2` raises the fallback cap and request-budget estimate; the harness refuses plans over the default 50-request daily quota or 20-request-per-minute rate. Reports include latency, completion/fallback metadata, source checks, objective signals, and blank manual quality scores. They omit generated replies and credentials. Check provider usage pages before running: the harness cannot see quota used by other applications on shared keys.

`--include-free-candidate` adds the Nemotron 3.5 Super VL `:free` model (120B total / 12B active) for eligible code/general prompts using `OPENROUTER_API_KEY` set in the local environment; this remains scorecard-only and is not an application route. Nemotron 3 Ultra (550B total / 55B active) remains in the current free fallback chain. DeepSeek V4.1 Flash and Kimi K3.1 Pro remain excluded as paid options.

## Included files

- `public/` — chat website and local fonts.
- `netlify/functions/` — Netlify chat, status, and calculator functions.
- `api/` — Vercel serverless handlers and shared provider proxy.
- `netlify.toml`, `vercel.json` — hosting configuration.
- `LICENSE`, `NOTICE` — model license and attribution.

`huggingface-space/` is an alternate Flask-host deployment package and is not used by the Netlify/Vercel deployment.
