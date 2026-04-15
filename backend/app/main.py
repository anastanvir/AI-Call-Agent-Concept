"""AI Call Agent — FastAPI backend.

Streaming pipeline:
Browser mic (WebM) → STT (faster-whisper) → LLM (OpenRouter, streaming) → TTS (piper, chunked) → Browser speaker
"""

import asyncio
import base64
import json
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.llm import Conversation, generate_response_stream
from app.stt import transcribe
from app.tts import ensure_voice_downloaded, synthesize_wav

load_dotenv()

WORD_CHUNK_SIZE = 15


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from app.stt import get_model
    print("Loading Whisper model...")
    get_model()
    print("Ensuring TTS voice is downloaded...")
    ensure_voice_downloaded()
    print("AI Call Agent backend ready")
    yield
    print("AI Call Agent backend shutting down")


app = FastAPI(title="AI Call Agent", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.websocket("/ws/audio")
async def audio_websocket(websocket: WebSocket) -> None:
    """WebSocket endpoint for streaming voice conversation.

    Client sends 3-second WebM audio chunks from MediaRecorder.
    Server transcribes, generates LLM response, and streams back TTS audio.
    """
    await websocket.accept()
    conversation = Conversation()

    try:
        while True:
            raw = await websocket.receive_text()
            message = json.loads(raw)
            msg_type = message.get("type")

            if msg_type == "start":
                conversation = Conversation()
                await websocket.send_json({
                    "type": "status",
                    "status": "listening",
                })

            elif msg_type == "stop":
                await websocket.send_json({
                    "type": "status",
                    "status": "idle",
                })

            elif msg_type == "audio":
                audio_b64 = message.get("data", "")
                audio_format = message.get("format", "webm")
                if audio_b64:
                    audio_bytes = base64.b64decode(audio_b64)
                    await _process_audio(
                        websocket, conversation, audio_bytes, audio_format
                    )

    except WebSocketDisconnect:
        print("Client disconnected")
    except Exception as e:
        print(f"WebSocket error: {e}")
        try:
            await websocket.send_json({
                "type": "error",
                "message": str(e),
            })
        except Exception:
            pass


async def _process_audio(
    websocket: WebSocket,
    conversation: Conversation,
    audio_bytes: bytes,
    audio_format: str,
) -> None:
    """Process a single audio chunk: STT → streaming LLM → chunked TTS."""
    # Step 1: Speech-to-Text
    stt_result = await asyncio.to_thread(transcribe, audio_bytes, audio_format)

    if not stt_result.text:
        # No speech detected — stay listening
        return

    # Send user transcript
    await websocket.send_json({
        "type": "transcript",
        "role": "user",
        "text": stt_result.text,
    })

    await websocket.send_json({"type": "status", "status": "speaking"})

    # Step 2: Stream LLM response and TTS in chunks
    word_buffer: list[str] = []
    full_response: list[str] = []

    async for text_chunk in generate_response_stream(conversation, stt_result.text):
        await websocket.send_json({
            "type": "transcript_delta",
            "role": "assistant",
            "delta": text_chunk,
        })

        words = text_chunk.split()
        word_buffer.extend(words)
        full_response.extend(words)

        if len(word_buffer) >= WORD_CHUNK_SIZE:
            sentence = " ".join(word_buffer)
            word_buffer.clear()
            wav_audio = await asyncio.to_thread(synthesize_wav, sentence)
            if wav_audio:
                audio_b64 = base64.b64encode(wav_audio).decode("ascii")
                await websocket.send_json({
                    "type": "audio",
                    "data": audio_b64,
                })

    # Flush remaining words
    if word_buffer:
        sentence = " ".join(word_buffer)
        wav_audio = await asyncio.to_thread(synthesize_wav, sentence)
        if wav_audio:
            audio_b64 = base64.b64encode(wav_audio).decode("ascii")
            await websocket.send_json({
                "type": "audio",
                "data": audio_b64,
            })

    # Send final transcript
    await websocket.send_json({
        "type": "transcript",
        "role": "assistant",
        "text": " ".join(full_response),
    })

    await websocket.send_json({"type": "status", "status": "listening"})
