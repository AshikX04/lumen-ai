"""Production WSGI entry point; load the GGUF once per single worker."""
import lumen_app

lumen_app.load_model()
app = lumen_app.app
