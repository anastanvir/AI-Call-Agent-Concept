"""Speech-to-Text using faster-whisper."""

import io
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

from faster_whisper import WhisperModel

_model: WhisperModel | None = None

WHISPER_MODEL_SIZE = "base"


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


def _convert_webm_to_wav(webm_bytes: bytes) -> bytes:
    """Convert WebM/Opus audio to WAV using ffmpeg."""
    with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tmp_in:
        tmp_in.write(webm_bytes)
        tmp_in_path = tmp_in.name

    tmp_out_path = tmp_in_path.replace(".webm", ".wav")

    try:
        result = subprocess.run(
            [
                "ffmpeg", "-y",
                "-i", tmp_in_path,
                "-ar", "16000",
                "-ac", "1",
                "-f", "wav",
                tmp_out_path,
            ],
            capture_output=True,
            timeout=10,
        )

        if result.returncode != 0:
            return b""

        return Path(tmp_out_path).read_bytes()
    finally:
        Path(tmp_in_path).unlink(missing_ok=True)
        Path(tmp_out_path).unlink(missing_ok=True)


def transcribe(audio_bytes: bytes, audio_format: str = "webm") -> TranscriptionResult:
    """Transcribe audio bytes. Supports webm and wav formats."""
    if not audio_bytes:
        return TranscriptionResult(text="", language="en", confidence=0.0)

    if audio_format == "webm":
        wav_bytes = _convert_webm_to_wav(audio_bytes)
        if not wav_bytes:
            return TranscriptionResult(text="", language="en", confidence=0.0)
        audio_input = io.BytesIO(wav_bytes)
    else:
        audio_input = io.BytesIO(audio_bytes)

    model = get_model()
    segments, info = model.transcribe(
        audio_input,
        beam_size=3,
        language="en",
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
    )

    text = " ".join(segment.text.strip() for segment in segments)

    return TranscriptionResult(
        text=text.strip(),
        language=info.language,
        confidence=info.language_probability,
    )
