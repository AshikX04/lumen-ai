import os
import shutil
from pathlib import Path

from huggingface_hub import hf_hub_download

# Download to writable local disk. The Space filesystem is ephemeral by default,
# so after a restart the model may need to be fetched again.
model_dir = Path(os.environ.get("LUMEN_MODEL_DIR", "/data/models/lumeno"))
model_dir.mkdir(parents=True, exist_ok=True)
model_path = model_dir / "lumeno-1.0-3b.gguf"
if not model_path.is_file():
    print("Downloading the Lumeno model onto this host (about 1.93 GB)...", flush=True)
    downloaded_path = Path(hf_hub_download(
        repo_id=os.environ.get("LUMEN_HF_REPO", "Qwen/Qwen2.5-Coder-3B-Instruct-GGUF"),
        filename=os.environ.get("LUMEN_HF_FILE", "qwen2.5-coder-3b-instruct-q4_k_m.gguf"),
        local_dir=str(model_dir),
    ))
    if downloaded_path.resolve() != model_path.resolve():
        shutil.move(str(downloaded_path), str(model_path))

os.environ["LUMEN_MODEL_PATH"] = str(model_path)
from lumen_app import app, load_model  # noqa: E402

load_model()
if app is None:
    raise RuntimeError("Flask app failed to initialize")
if app.config.get("TESTING"):
    raise RuntimeError("Unexpected Flask testing mode")

port = int(os.environ.get("PORT", "7860"))
print(f"Starting Lumen AI on 0.0.0.0:{port}", flush=True)
app.run(host="0.0.0.0", port=port, threaded=True)
