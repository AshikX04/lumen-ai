---
title: Lumen AI
sdk: docker
app_port: 7860
---

# Lumen AI

Lumen AI is a Flask web app that serves its chat interface and runs the Lumeno 1.0:3b model inside this Space. The first startup downloads the model weights from the public Hugging Face repository; later starts reuse them if persistent storage is enabled.

Built with Qwen2.5-Coder, by Alibaba Cloud. The model is provided under the Qwen Research License for non-commercial use. Keep `LICENSE` and `NOTICE` with this deployment and review them before making the service public.

This Space is a public app when deployed publicly. Anyone with the Space URL may send prompts to the model. Do not put personal or confidential information into public chat. Public traffic shares the Space's compute.
