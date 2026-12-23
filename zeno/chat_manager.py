"""
Chat lifecycle and retention manager for Zeno.
- Generates concise 3-5 word topics based on initial user prompts.
- Flags inactive chats for deletion after 3 days of inactivity.
- Permanently purges flagged chats after 4 days (24 hours after flagging) if untouched.
- Allows user to unflag and keep chats.
- Persists chat sessions and metadata in chats.json.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import re
import time
from typing import Any, Optional

from zeno.settings import (
    CHAT_RETENTION_FLAG_DAYS,
    CHAT_RETENTION_PURGE_DAYS,
    CHATS_METADATA_PATH,
)
from zeno.persistence import atomic_write_json

# 1 day in seconds
SECONDS_PER_DAY = 86400


def generate_chat_topic(initial_message: str) -> str:
    """
    Generate an intelligent, concise topic (3-5 words) from the user's first prompt.
    Extracts core task intent instead of raw string copying.
    """
    clean = initial_message.strip()
    lower = clean.lower()

    if any(k in lower for k in ["battery", "system info", "cpu", "ram", "uptime", "specs"]):
        return "System Diagnostic & Specs"
    if "screenshot" in lower or ("capture" in lower and ("screen" in lower or "tab" in lower or "display" in lower)):
        return "Screen & Tab Capture"
    if any(k in lower for k in ["summary.docx", "word document", "create document", "docx"]):
        return "Document Synthesis & Export"
    if any(k in lower for k in ["downloads", "documents", "list directory", "search files"]):
        return "Workspace File Inspection"
    if any(k in lower for k in ["run python", "execute python", "script", "benchmark"]):
        return "Python Code Runner Task"
    if any(k in lower for k in ["organize", "clean folder", "sort files"]):
        return "File Organization Task"
    if any(k in lower for k in ["web search", "google", "search online", "research"]):
        return "Online Information Retrieval"
    if any(k in lower for k in ["plan", "agentic", "build project", "workspace"]):
        return "Agentic Multi-Step Project"

    # Fallback heuristic: extract primary action verbs and subject
    words = [w for w in re.sub(r"[^\w\s]", "", clean).split() if len(w) > 2]
    stop_words = {"what", "how", "can", "you", "please", "the", "and", "for", "with", "from", "about"}
    meaningful = [w.capitalize() for w in words if w.lower() not in stop_words]

    if meaningful:
        return " ".join(meaningful[:4])
    return "New Conversation"


def _to_epoch_seconds(value: Any, default: float) -> float:
    """Convert an epoch float/int or ISO-8601 timestamp string to epoch seconds."""
    if isinstance(value, (int, float)):
        return float(value) / 1000.0 if value > 1e12 else float(value)
    if isinstance(value, str) and value.strip():
        try:
            iso = value.strip().replace("Z", "+00:00")
            return datetime.fromisoformat(iso).timestamp()
        except Exception:
            pass
    return default


def process_chat_retention(
    chats: list[dict[str, Any]],
    current_time_epoch: Optional[float] = None,
    flag_days: Optional[int] = None,
    grace_days: Optional[int] = None,
    enabled: bool = True,
) -> tuple[list[dict[str, Any]], list[str]]:
    """
    Audit chats against retention policy:
    - Inactive >= flag_days: flag for deletion.
    - Flagged and past grace_days after flagging: permanently delete.
    Returns (retained_chats, purged_chat_ids).
    """
    now = current_time_epoch if current_time_epoch is not None else time.time()
    if not enabled:
        retained: list[dict[str, Any]] = []
        for chat in chats:
            chat["flagged_for_deletion"] = False
            chat["flagged_at"] = None
            chat["hours_until_purge"] = None
            retained.append(chat)
        return retained, []

    effective_flag_days = max(1, int(flag_days)) if flag_days is not None else CHAT_RETENTION_FLAG_DAYS
    effective_grace_days = (
        max(1, int(grace_days))
        if grace_days is not None
        else max(1, CHAT_RETENTION_PURGE_DAYS - CHAT_RETENTION_FLAG_DAYS)
    )
    flag_threshold_seconds = effective_flag_days * SECONDS_PER_DAY
    grace_seconds = effective_grace_days * SECONDS_PER_DAY

    retained = []
    purged_ids: list[str] = []

    for chat in chats:
        raw_last = chat.get("last_activity") or chat.get("updated_at") or chat.get("created_at") or now
        last_active = _to_epoch_seconds(raw_last, now)
        inactive_seconds = now - last_active

        # Check if chat is flagged and has exceeded its grace period -> purge
        if chat.get("flagged_for_deletion", False):
            raw_flagged_at = chat.get("flagged_at")
            flagged_at = _to_epoch_seconds(raw_flagged_at, last_active + flag_threshold_seconds) if raw_flagged_at else (last_active + flag_threshold_seconds)
            if inactive_seconds >= flag_threshold_seconds and (now - flagged_at) >= grace_seconds:
                purged_ids.append(chat["id"])
                continue

        # Check if inactive >= flag_days -> flag
        if inactive_seconds >= flag_threshold_seconds:
            chat["flagged_for_deletion"] = True
            if not chat.get("flagged_at"):
                chat["flagged_at"] = now
            flagged_at = _to_epoch_seconds(chat["flagged_at"], now)
            seconds_left = max(0, (flagged_at + grace_seconds) - now)
            chat["hours_until_purge"] = int(seconds_left // 3600)
        else:
            chat["flagged_for_deletion"] = False
            chat["flagged_at"] = None
            chat["hours_until_purge"] = None

        retained.append(chat)

    return retained, purged_ids


def unflag_chat(chat: dict[str, Any]) -> dict[str, Any]:
    """Remove deletion flag and renew chat activity timestamp."""
    chat["flagged_for_deletion"] = False
    chat["last_activity"] = time.time()
    chat.pop("flagged_at", None)
    chat.pop("hours_until_purge", None)
    return chat


def save_chats_metadata(chats: list[dict[str, Any]]) -> None:
    """Persist chats metadata to disk."""
    try:
        atomic_write_json(CHATS_METADATA_PATH, chats)
    except Exception as exc:
        raise OSError(f"Failed to save chat metadata to {CHATS_METADATA_PATH}: {exc}") from exc


def load_chats_metadata() -> list[dict[str, Any]]:
    """Load chats metadata from disk."""
    if CHATS_METADATA_PATH.exists():
        try:
            with open(CHATS_METADATA_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list):
                    return data
                raise ValueError("Stored chat metadata must be a JSON array.")
        except Exception as exc:
            raise OSError(f"Failed to load chat metadata from {CHATS_METADATA_PATH}: {exc}") from exc
    return []
