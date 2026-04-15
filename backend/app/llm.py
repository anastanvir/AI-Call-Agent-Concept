"""LLM conversation using OpenRouter (free models) with streaming."""

import asyncio
import json
import os
from collections.abc import AsyncGenerator
from dataclasses import dataclass, field

import httpx

OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_MODEL = os.environ.get("OPENROUTER_MODEL", "openrouter/free")

SYSTEM_INSTRUCTION = (
    "You are a friendly and helpful AI voice assistant. "
    "Keep your responses concise — ideally 1-3 sentences. "
    "Speak naturally as if having a phone call. "
    "Do not use markdown, bullet points, or special formatting. "
    "Do not use emojis. "
    "Respond in plain conversational English."
)


@dataclass
class Conversation:
    history: list[dict[str, str]] = field(default_factory=list)

    def add_user_message(self, text: str) -> None:
        self.history = [*self.history, {"role": "user", "content": text}]

    def add_assistant_message(self, text: str) -> None:
        self.history = [*self.history, {"role": "assistant", "content": text}]

    def get_messages(self) -> list[dict[str, str]]:
        """Return messages in OpenAI-compatible format."""
        return [
            {"role": "system", "content": SYSTEM_INSTRUCTION},
            *self.history,
        ]


def _get_api_key() -> str:
    api_key = os.environ.get("OPENROUTER_API_KEY", "")
    if not api_key:
        raise RuntimeError("OPENROUTER_API_KEY environment variable is required")
    return api_key


def _get_headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {_get_api_key()}",
        "Content-Type": "application/json",
        "X-OpenRouter-Title": "AI Call Agent",
    }


def generate_response(conversation: Conversation, user_text: str) -> str:
    """Generate a non-streaming response (fallback)."""
    conversation.add_user_message(user_text)

    with httpx.Client(timeout=30) as client:
        response = client.post(
            OPENROUTER_API_URL,
            headers=_get_headers(),
            json={
                "model": OPENROUTER_MODEL,
                "messages": conversation.get_messages(),
                "temperature": 0.7,
                "max_tokens": 256,
            },
        )

    response.raise_for_status()
    data = response.json()
    assistant_text = (
        data.get("choices", [{}])[0]
        .get("message", {})
        .get("content", "I'm sorry, I didn't quite get that.")
    )
    conversation.add_assistant_message(assistant_text)
    return assistant_text


async def generate_response_stream(
    conversation: Conversation, user_text: str
) -> AsyncGenerator[str, None]:
    """Stream response from OpenRouter, yielding text chunks."""
    conversation.add_user_message(user_text)

    full_response: list[str] = []

    async with httpx.AsyncClient(timeout=30) as client:
        async with client.stream(
            "POST",
            OPENROUTER_API_URL,
            headers=_get_headers(),
            json={
                "model": OPENROUTER_MODEL,
                "messages": conversation.get_messages(),
                "temperature": 0.7,
                "max_tokens": 256,
                "stream": True,
            },
        ) as response:
            response.raise_for_status()

            async for line in response.aiter_lines():
                if not line.startswith("data: "):
                    continue

                data_str = line[6:]  # Remove "data: " prefix
                if data_str.strip() == "[DONE]":
                    break

                try:
                    data = json.loads(data_str)
                    delta = (
                        data.get("choices", [{}])[0]
                        .get("delta", {})
                        .get("content", "")
                    )
                    if delta:
                        full_response.append(delta)
                        yield delta
                except (json.JSONDecodeError, IndexError, KeyError):
                    continue

    assistant_text = "".join(full_response) or "I'm sorry, I didn't quite get that."
    conversation.add_assistant_message(assistant_text)
