"""AI Call Agent — FastAPI backend.

Streaming pipeline:
Browser mic → STT (faster-whisper, chunked) → LLM (Gemini, streaming) → TTS (piper, chunked) → Browser speaker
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

WORD_CHUNK_SIZE = 15  # Send to LLM after this many words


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
    """WebSocket endpoint for streaming voice conversation."""
    await websocket.accept()
    conversation = Conversation()
    audio_buffer = bytearray()

    try:
        while True:
            raw = await websocket.receive_text()
            message = json.loads(raw)
            msg_type = message.get("type")

            if msg_type == "start":
                conversation = Conversation()
                audio_buffer.clear()
                await websocket.send_json({
                    "type": "status",
                    "status": "listening",
                })

            elif msg_type == "stop":
                if audio_buffer:
                    await _process_audio_streaming(
                        websocket, conversation, bytes(audio_buffer)
                    )
                    audio_buffer.clear()
                await websocket.send_json({
                    "type": "status",
                    "status": "idle",
                })

            elif msg_type == "audio":
                audio_data = message.get("data", "")
                if audio_data:
                    pcm_bytes = base64.b64decode(audio_data)
                    audio_buffer.extend(pcm_bytes)

            elif msg_type == "end_of_speech":
                if audio_buffer:
                    chunk = bytes(audio_buffer)
                    audio_buffer.clear()
                    await _process_audio_streaming(
                        websocket, conversation, chunk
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


async def _process_audio_streaming(
    websocket: WebSocket,
    conversation: Conversation,
    pcm_audio: bytes,
) -> None:
    """Process audio with streaming: STT → streaming LLM → chunked TTS."""
    # Step 1: Speech-to-Text (fast, runs in thread)
    stt_result = await asyncio.to_thread(transcribe, pcm_audio)

    if not stt_result.text:
        await websocket.send_json({"type": "status", "status": "listening"})
        return

    # Send user transcript immediately
    await websocket.send_json({
        "type": "transcript",
        "role": "user",
        "text": stt_result.text,
    })

    await websocket.send_json({"type": "status", "status": "speaking"})

    # Step 2: Stream LLM response and TTS in chunks
    # Collect words and synthesize+send every WORD_CHUNK_SIZE words
    word_buffer: list[str] = []
    full_response: list[str] = []

    async for text_chunk in generate_response_stream(conversation, stt_result.text):
        # Send partial text to frontend for live transcript
        await websocket.send_json({
            "type": "transcript_delta",
            "role": "assistant",
            "delta": text_chunk,
        })

        # Split chunk into words and buffer
        words = text_chunk.split()
        word_buffer.extend(words)
        full_response.extend(words)

        # When we have enough words, synthesize and send audio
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

    # Send complete transcript
    await websocket.send_json({
        "type": "transcript",
        "role": "assistant",
        "text": " ".join(full_response),
    })

    await websocket.send_json({"type": "status", "status": "listening"})
