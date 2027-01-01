"""Offline upper bound for byte-level BPE, including JSON escaping and framing."""

import json
from typing import Any

CHAT_INPUT, CHAT_OUTPUT = 3_000, 800
STRUCTURED_INPUT, STRUCTURED_OUTPUT = 4_000, 2_000


def estimate(body: dict[str, Any]) -> int:
    # At most one token per UTF-8 byte before merges. Reserve additional space
    # for provider chat templates, including per-message delimiters.
    wire = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    return len(wire.encode()) + 128 + 12 * len(body["messages"])


def _sample(text: str, width: int) -> str:
    # Equally spaced windows include both ends, even without section markers.
    return "\n[...]\n".join(
        text[start : start + width] for start in ((len(text) - width) * i // 4 for i in range(5))
    )


def fit_document(body: dict[str, Any], text: str) -> bool:
    """Append source to the instruction. Return whether coverage is partial."""
    message = body["messages"][-1]
    prefix = message["content"]
    text = text.strip()
    if len(text) <= STRUCTURED_INPUT:
        message["content"] = prefix + text
        if estimate(body) <= STRUCTURED_INPUT:
            return False

    low, high = 0, min(len(text), STRUCTURED_INPUT) // 5
    while low < high:
        width = (low + high + 1) // 2
        message["content"] = prefix + _sample(text, width)
        if estimate(body) <= STRUCTURED_INPUT:
            low = width
        else:
            high = width - 1
    if low < 16:
        raise ValueError("No room for evidence")
    message["content"] = prefix + _sample(text, low)
    return True


def fit_chat(body: dict[str, Any], passages: list[str]) -> int:
    """Keep instructions and the current turn. Passages arrive strongest first."""
    messages = body["messages"]
    if not messages or messages[-1]["role"] != "user":
        raise ValueError("Missing question")
    fixed = [m for m in messages[:-1] if m["role"] in ("system", "developer")]
    history = [m for m in messages[:-1] if m["role"] in ("user", "assistant")]
    question = messages[-1]["content"]
    keep = len(passages)
    while True:
        sources = "\n\n".join(f"[{i}] {p}" for i, p in enumerate(passages[:keep], 1))
        content = f"Sources:\n{sources}\n\nQuestion:\n{question}" if keep else question
        body["messages"] = [*fixed, *history, {"role": "user", "content": content}]
        if estimate(body) <= CHAT_INPUT:
            return keep
        if history:
            history.pop(0)
            while history and history[0]["role"] == "assistant":
                history.pop(0)
        elif keep > 1:
            keep -= 1
        else:
            raise ValueError("Question or strongest passage too large")


# Leave room for the structured output under the pilot 8k TPM ceiling.
TUTOR_INPUT = 6_000


def fit_tutor(body: dict[str, Any], excerpts: list[str]) -> int:
    """Keep whole numbered excerpts so returned anchors match provider input."""
    message = body["messages"][-1]
    prefix = message["content"] + "\nExcerpts:\n"
    for count in range(len(excerpts), 0, -1):
        message["content"] = prefix + json.dumps(
            dict(enumerate(excerpts[:count], 1)), ensure_ascii=False
        )
        if estimate(body) <= TUTOR_INPUT:
            return count
    raise ValueError("No room for evidence")
