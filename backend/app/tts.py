"""Text-to-Speech using piper-tts."""

import io
import struct
import subprocess
import sys
from pathlib import Path

from piper.download_voices import download_voice

PIPER_VOICE = "en_US-lessac-medium"
PIPER_DATA_DIR = Path.home() / ".local" / "share" / "piper-voices"
SAMPLE_RATE = 22050  # Piper default output rate


def ensure_voice_downloaded() -> None:
    """Download voice model if not already present."""
    onnx_path = PIPER_DATA_DIR / f"{PIPER_VOICE}.onnx"
    if onnx_path.exists():
        return

    print(f"Downloading piper voice: {PIPER_VOICE}...")
    PIPER_DATA_DIR.mkdir(parents=True, exist_ok=True)
    download_voice(PIPER_VOICE, PIPER_DATA_DIR)
    print(f"Voice downloaded to {PIPER_DATA_DIR}")


def synthesize(text: str) -> bytes:
    """Synthesize text to raw PCM 16-bit mono audio using piper CLI.

    Returns raw PCM bytes (16-bit signed, mono, 22050Hz).
    """
    if not text.strip():
        return b""

    result = subprocess.run(
        [
            sys.executable, "-m", "piper",
            "--model", PIPER_VOICE,
            "--data-dir", str(PIPER_DATA_DIR),
            "--output-raw",
        ],
        input=text.encode("utf-8"),
        capture_output=True,
        timeout=30,
    )

    if result.returncode != 0:
        error_msg = result.stderr.decode("utf-8", errors="replace")
        print(f"Piper TTS error: {error_msg}")
        return b""

    return result.stdout


def synthesize_wav(text: str) -> bytes:
    """Synthesize text and return complete WAV file bytes."""
    pcm = synthesize(text)
    if not pcm:
        return b""

    wav_buffer = io.BytesIO()

    num_samples = len(pcm) // 2
    data_size = num_samples * 2
    header_size = 44

    wav_buffer.write(b"RIFF")
    wav_buffer.write(struct.pack("<I", header_size - 8 + data_size))
    wav_buffer.write(b"WAVE")
    wav_buffer.write(b"fmt ")
    wav_buffer.write(struct.pack("<I", 16))
    wav_buffer.write(struct.pack("<H", 1))   # PCM format
    wav_buffer.write(struct.pack("<H", 1))   # mono
    wav_buffer.write(struct.pack("<I", SAMPLE_RATE))
    wav_buffer.write(struct.pack("<I", SAMPLE_RATE * 2))
    wav_buffer.write(struct.pack("<H", 2))   # block align
    wav_buffer.write(struct.pack("<H", 16))  # bits per sample
    wav_buffer.write(b"data")
    wav_buffer.write(struct.pack("<I", data_size))
    wav_buffer.write(pcm)

    return wav_buffer.getvalue()
