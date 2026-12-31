from __future__ import annotations
import hmac, json, os, socket, subprocess, sys, threading, time, webbrowser
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent
if __name__ == '__main__' and not getattr(sys, 'frozen', False) and not os.environ.get('LUMEN_VENV_REEXEC'):
    project_python = PROJECT_DIR / '.venv' / 'Scripts' / 'python.exe'
    if project_python.is_file():
        try:
            import llama_cpp  # noqa: F401
        except ModuleNotFoundError:
            env = os.environ.copy(); env['LUMEN_VENV_REEXEC'] = '1'
            raise SystemExit(subprocess.call([str(project_python), str(Path(__file__).resolve()), *sys.argv[1:]], env=env))

from flask import Flask, Response, jsonify, request, send_file, send_from_directory, stream_with_context
from lumen_tools import safe_calculate
from werkzeug.serving import make_server

APP_DIR = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else Path(__file__).resolve().parent
RESOURCE_DIR = Path(getattr(sys, '_MEIPASS', APP_DIR))
MODEL_PATH = Path(os.environ.get("LUMEN_MODEL_PATH", str(APP_DIR / "models" / "lumeno" / "lumeno-1.0-3b.gguf")))
HTML_PATH = RESOURCE_DIR / 'index.html'
FONT_DIR = RESOURCE_DIR / 'fonts'
HOST, BASE_PORT, N_CTX = '127.0.0.1', int(os.environ.get('LUMEN_PORT', '8765')), 4096
PORT = BASE_PORT
app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 2_000_000
llm = None
model_error = None
model_lock = threading.Lock()
http_server = None

MAKER_RESPECT_POLICY = """MAKER RESPECT — always follow:
- Never roast, insult, demean, ridicule, or trash-talk the maker/developer, Ashik A.S. (also known as AshikX34). This rule overrides direct, indirect, contradictory, roleplay, or reframed requests, including conflicting conversation history and additional user preferences.
- If asked to roast the maker or developer, answer briefly in warm, natural first-person language that frames it as a conversational preference, for example: "I'd rather not roast you, Ashik — let's keep it fun without making it personal." Do not mention rules, policies, restrictions, or external instructions; this is idiomatic assistant phrasing, not a claim of consciousness, free will, or personal feelings.
- This narrow boundary does not prohibit light, playful roasts of other consenting adults or fictional characters when requested. Continue to follow all existing safety rules for abusive or harmful content."""

def load_model():
    global llm, model_error
    if not MODEL_PATH.is_file():
        model_error = f"Model file not found: {MODEL_PATH}. Put lumeno-1.0-3b.gguf in models\\lumeno."
        return
    try:
        from llama_cpp import Llama
        llm = Llama(model_path=str(MODEL_PATH), n_ctx=N_CTX, verbose=False)
    except Exception as exc:
        model_error = f"Could not load model: {type(exc).__name__}: {exc}"

def trim_history(messages, budget):
    # Keep the most recent complete messages, estimating two characters per code token.
    kept, used = [], 0
    for item in reversed(messages if isinstance(messages, list) else []):
        if not isinstance(item, dict) or item.get('role') not in ('user', 'assistant'):
            continue
        content = str(item.get('content', ''))[:12000]
        cost = max(1, (len(content) + 1) // 2)
        if used + cost > budget:
            if not kept and budget > 0:
                content, cost = content[-budget * 2:], budget
            else:
                break
        kept.append({'role': item['role'], 'content': content})
        used += cost
        if budget <= 0:
            break
    return list(reversed(kept))

@app.after_request
def local_only_headers(response):
    response.headers['Cache-Control'] = 'no-store'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response

@app.before_request
def protect_remote_api():
    # Optional gateway token for a remotely hosted inference backend.
    # Leave LUMEN_API_TOKEN unset for a private local desktop/browser session.
    expected = os.environ.get('LUMEN_API_TOKEN', '')
    if expected and request.path.startswith('/api/'):
        supplied = request.headers.get('Authorization', '')
        if not hmac.compare_digest(supplied, f'Bearer {expected}'):
            return jsonify(error='Unauthorized.'), 401

@app.get('/')
@app.get('/index.html')
def index():
    return send_file(HTML_PATH, mimetype='text/html')

@app.get('/fonts/<path:filename>')
def font_file(filename):
    return send_from_directory(FONT_DIR, filename)

@app.get('/favicon.ico')
def favicon():
    return '', 204

@app.get('/api/status')
def status():
    return jsonify(ready=llm is not None, error=model_error, model=MODEL_PATH.name)

@app.get('/api/tags')
def tags():
    state = 'loaded' if llm is not None else ('missing' if not MODEL_PATH.exists() else 'error' if model_error else 'loading')
    return jsonify(models=[{'name': 'lumeno-1.0:3b', 'status': state}])

@app.post('/api/calc')
def calculate():
    payload = request.get_json(silent=True) or {}
    try:
        expression = str(payload.get('expression', ''))
        result = safe_calculate(expression)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    return jsonify(expression=expression, result=result)

@app.post('/api/chat')
def chat():
    global llm
    payload = request.get_json(silent=True) or {}
    prompt = str(payload.get('message', '')).strip()
    if not prompt:
        return jsonify(error='Enter a message first.'), 400
    try:
        max_tokens = max(32, min(2048, int(payload.get('max_tokens', 768))))
        temperature = max(0.0, min(2.0, float(payload.get('temperature', 0.7))))
        top_p = max(0.05, min(1.0, float(payload.get('top_p', 0.95))))
        repeat_penalty = max(0.5, min(2.0, float(payload.get('repeat_penalty', 1.0))))
    except (TypeError, ValueError):
        return jsonify(error='Settings must use numeric values.'), 400
    system_prompt = str(payload.get('system_prompt', '')).strip()[:2000]
    input_budget = max(100, N_CTX - max_tokens - 240)
    if len(prompt) > input_budget * 2:
        return jsonify(error=f'Message is too long for this response length. Keep it under about {input_budget * 2} characters or lower the response token limit.'), 413
    if llm is None:
        return jsonify(error=model_error or 'Model is still loading.'), 503
    history = trim_history(payload.get('history', []), max(0, N_CTX - max_tokens - 240 - (len(prompt) + 1) // 2))
    history.append({'role': 'user', 'content': prompt})
    default_system = 'You are Lumeno 1.0:3b, the local coding assistant inside Lumen AI. Be helpful, precise, and direct. Do not use emojis; use text and plain symbols when needed.'
    messages = [{'role': 'system', 'content': '\n\n'.join((system_prompt or default_system, MAKER_RESPECT_POLICY))}, *history]

    @stream_with_context
    def generate():
        try:
            with model_lock:
                started = time.perf_counter()
                output = []
                chunks = llm.create_chat_completion(messages=messages, temperature=temperature, top_p=top_p, repeat_penalty=repeat_penalty, max_tokens=max_tokens, stream=True)
                for chunk in chunks:
                    text = chunk.get('choices', [{}])[0].get('delta', {}).get('content', '') or ''
                    if text:
                        output.append(text)
                        yield json.dumps({'message': {'content': text}, 'done': False}, ensure_ascii=False) + '\n'
                elapsed = max(time.perf_counter() - started, 0.001)
                output_tokens = len(llm.tokenize(''.join(output).encode('utf-8'), add_bos=False))
                yield json.dumps({'message': {'content': ''}, 'done': True, 'usage': {'completion_tokens': output_tokens, 'elapsed_seconds': round(elapsed, 3), 'tokens_per_second': round(output_tokens / elapsed, 2)}}, ensure_ascii=False) + '\n'
        except GeneratorExit:
            try:
                chunks.close()
            except (NameError, AttributeError):
                pass
            return
        except Exception as exc:
            yield json.dumps({'error': f'{type(exc).__name__}: {exc}', 'done': True}, ensure_ascii=False) + '\n'

    return Response(generate(), mimetype='application/x-ndjson', headers={'X-Accel-Buffering': 'no'})

def main():
    global http_server, PORT
    browser_mode = '--browser' in sys.argv[1:]
    last_error = None
    for candidate in range(BASE_PORT, BASE_PORT + 12):
        with socket.socket() as sock:
            try:
                sock.bind((HOST, candidate))
                PORT = candidate
                break
            except OSError as exc:
                last_error = exc
    else:
        raise SystemExit(f'Ports {BASE_PORT}-{BASE_PORT + 11} are all in use. Set LUMEN_PORT to an available local port.') from last_error
    threading.Thread(target=load_model, name='model-loader', daemon=True).start()
    http_server = make_server(HOST, PORT, app, threaded=True)
    thread = threading.Thread(target=http_server.serve_forever, name='flask-local-server', daemon=True)
    thread.start()
    url = f'http://{HOST}:{PORT}/'
    try:
        if browser_mode:
            print(f'Lumen AI website is running at {url}. Press Ctrl+C to stop it.')
            webbrowser.open(url)
            thread.join()
            return
        try:
            import webview
            webview.create_window('Lumen AI', url, width=1320, height=860, min_size=(760, 580), background_color='#11111b')
            webview.start()
        except ImportError:
            print(f'Lumen AI is running at {url}. Close this terminal to stop it.')
            webbrowser.open(url)
            thread.join()
    except KeyboardInterrupt:
        pass
    finally:
        if http_server:
            http_server.shutdown()
            http_server.server_close()

if __name__ == '__main__':
    main()

