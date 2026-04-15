"""Speech-to-Text using faster-whisper."""

import io
import wave
from dataclasses import dataclass

from faster_whisper import WhisperModel

_model: WhisperModel | None = None

WHISPER_MODEL_SIZE = "base"
SAMPLE_RATE = 16000
CHANNELS = 1
SAMPLE_WIDTH = 2  # 16-bit PCM


@dataclass(frozen=True)
class TranscriptionResult:
    text: str
    language: str
    confidence: float


def get_model() -> WhisperModel:
    global _model
    if _model is None:
        _model = WhisperModel(
            WHISPER_MODEL_SIZE,
            device="cpu",
            compute_type="int8",
        )
    return _model


def transcribe(pcm_audio: bytes) -> TranscriptionResult:
    """Transcribe raw PCM 16-bit mono audio at 16kHz."""
    if not pcm_audio:
        return TranscriptionResult(text="", language="en", confidence=0.0)

    # Wrap raw PCM in a WAV container for faster-whisper
    wav_buffer = io.BytesIO()
    with wave.open(wav_buffer, "wb") as wf:
        wf.setnchannels(CHANNELS)
        wf.setsampwidth(SAMPLE_WIDTH)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm_audio)

    wav_buffer.seek(0)

    model = get_model()
    segments, info = model.transcribe(
        wav_buffer,
        beam_size=3,
        language="en",
        vad_filter=True,
    )

    text = " ".join(segment.text.strip() for segment in segments)

    return TranscriptionResult(
        text=text.strip(),
        language=info.language,
        confidence=info.language_probability,
    )
