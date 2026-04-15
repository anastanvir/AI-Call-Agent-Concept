# AI Call Agent

> **Status: Work in Progress** -- This project is under active development and not yet production-ready.

A real-time voice conversation agent that lets you talk to an AI through your browser. Speak into your microphone, and the AI responds with natural-sounding speech.

## How It Works

```
Browser Mic (WebM) --> STT (faster-whisper) --> LLM (OpenRouter) --> TTS (Piper) --> Browser Speaker
```

The entire pipeline runs over a single WebSocket connection, streaming each stage for low-latency responses.

## Architecture

**Backend** -- Python (FastAPI)
- **STT**: [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (Whisper `base` model, CPU, int8)
- **LLM**: [OpenRouter](https://openrouter.ai/) with streaming SSE responses
- **TTS**: [Piper TTS](https://github.com/rhasspy/piper) (`en_US-lessac-medium` voice)
- **Transport**: WebSocket at `/ws/audio` handling bidirectional audio + text

**Frontend** -- React 19 + TypeScript (Vite)
- Browser MediaRecorder captures 3-second WebM/Opus audio chunks
- Audio queue system for sequential playback of TTS responses
- Live transcript with streaming delta updates
- Built with shadcn/ui and Tailwind CSS

## Prerequisites

- [Docker](https://www.docker.com/) and Docker Compose
- [ffmpeg](https://ffmpeg.org/) (required by the backend for audio conversion)
- An [OpenRouter](https://openrouter.ai/) API key

## Getting Started

1. **Clone the repo**

   ```bash
   git clone https://github.com/your-username/ai-call-agent.git
   cd ai-call-agent
   ```

2. **Set up environment variables**

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and add your OpenRouter API key:

   ```
   OPENROUTER_API_KEY=sk-or-v1-your-key-here
   OPENROUTER_MODEL=openrouter/free
   ```

3. **Run with Docker Compose**

   ```bash
   docker compose up --build
   ```

4. **Open in browser**

   Go to [http://localhost:3000](http://localhost:3000), click the phone button, and start talking.

### Running Without Docker

**Backend:**

```bash
cd backend
uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

**Frontend:**

```bash
cd frontend
npm install
npm run dev
```

## Project Structure

```
ai-call-agent/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI app, WebSocket endpoint
│   │   ├── stt.py           # Speech-to-text (faster-whisper)
│   │   ├── llm.py           # LLM streaming (OpenRouter)
│   │   └── tts.py           # Text-to-speech (Piper)
│   ├── Dockerfile
│   └── pyproject.toml
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── home-page.tsx         # Main UI
│   │   │   └── audio-visualizer.tsx  # Visual feedback
│   │   └── hooks/
│   │       └── use-voice-call.ts     # WebSocket + audio logic
│   ├── Dockerfile
│   └── package.json
├── docker-compose.yml
└── .env.example
```

## Known Limitations

- English only (Whisper is hardcoded to `language="en"`)
- CPU-only inference (no GPU acceleration)
- No conversation persistence (history resets on disconnect)
- CORS is wide open (`allow_origins=["*"]`)
- No authentication or rate limiting
- TTS voice is downloaded on first startup (may take a moment)

## License

MIT
