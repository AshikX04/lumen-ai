FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PORT=7860 HF_HOME=/data/hf-cache
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu -r requirements.txt
COPY . ./
EXPOSE 7860
CMD ["python", "app.py"]
