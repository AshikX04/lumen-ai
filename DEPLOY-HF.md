# Lumen AI: deploy the hosted model app

## What this deployment does

This Docker Space runs the Flask website and the model in one hosted service. On first startup, the container downloads the public 1.93 GB GGUF from its official model repository and loads it using llama.cpp. Visitors then chat with the hosted instance through the Lumen page. No Ollama or software installation is needed by visitors.

The app uses the same Flask routes and UI as the local project. Chat history remains in each visitor's browser. The model is CPU-only in this setup; expect slower generation than a GPU service. The CPU Basic Space has 2 vCPU and 16 GB RAM. Hugging Face currently requires an individual PRO subscription ($9/month) to run a Docker Space on compute; CPU Basic has no additional hourly compute charge. Check current provider pricing before publishing.

The Space's default disk is ephemeral, so it may download the model again after a restart. A persistent Hugging Face Storage Bucket mounted at `/data` can preserve it, but storage is billed separately. This deployment does not include a paid bucket or GPU.

## Deploy steps

1. Create/sign into a Hugging Face account and subscribe to PRO. The current listed individual price is $9/month; check Hugging Face pricing before proceeding.
2. Create a new **Space**, select **Docker**, and set visibility to **Public** if you want everyone to use it. Public visitors can send prompts and share its compute.
3. Clone the new Space's Git repository to your computer. Hugging Face shows the clone URL on the Space page. For example:

   ```powershell
   git clone https://huggingface.co/spaces/YOUR-USERNAME/lumen-ai
   ```

4. Copy the contents of this `huggingface-space` folder into the cloned repository:

   ```powershell
   robocopy "C:\path\to\Lumen-AI\huggingface-space" ".\lumen-ai" /E
   cd .\lumen-ai
   git add .
   git commit -m "Deploy Lumen AI Flask app"
   git push
   ```

5. Hugging Face builds and starts the Space. The first launch downloads about 1.93 GB and loads the model, so wait for the build/runtime logs to show that the app is running. Open the Space's **App** page to use it.

The file `LUMEN_MODEL_PATH` is set at runtime by `app.py`. To use a different compatible GGUF, change `LUMEN_HF_REPO` and `LUMEN_HF_FILE` in the Space variables, and ensure its license allows your use.

## Important limits

- This is a public inference endpoint if the Space is public; it has no visitor accounts or per-user quotas. Keep an eye on traffic and hosting usage.
- The 2-vCPU CPU tier can be slow, and the Space can stop while idle. First response after a sleep includes model download/load time.
- Model use is non-commercial under the Qwen Research License. Keep `LICENSE` and `NOTICE` and review the exact terms before publishing.
- Visible credit: **Built with Qwen2.5-Coder, by Alibaba Cloud**.
- This folder is a Hugging Face Docker Space source, not a Netlify static deploy. Netlify can host the static site, but standard Netlify Functions have a 60-second request ceiling and are a poor relay for slow model streams. Deploy the whole Flask app to the Space to use its URL directly.
