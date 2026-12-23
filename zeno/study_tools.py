"""
Study Tools persistence, AI generation, and grading backend for ZenoThistle.

Stores state in `ZENO_STUDY_TOOLS_FILE` (default: `zeno/study_tools.json`)
so Focus Mode, Flashcards, Mermaid Diagrams, Summaries, Assessments, Scratchpad
notes, and Study Stats all work offline/locally through the desktop bridge
without requiring an external HTTP server.
"""

from __future__ import annotations

import json
import os
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional

AiCallFn = Callable[[str], str]

_STORE_LOCK = threading.Lock()


def _store_path() -> Path:
    env = os.environ.get("ZENO_STUDY_TOOLS_FILE")
    if env:
        return Path(env)
    from zeno.settings import BASE_DIR, USER_DATA_DIR

    user_store = USER_DATA_DIR / "study_tools.json"
    local_store = BASE_DIR / "study_tools.json"
    if user_store.exists():
        return user_store
    try:
        if os.access(BASE_DIR, os.W_OK) and (not local_store.exists() or os.access(local_store, os.W_OK)):
            return local_store
    except OSError:
        pass
    return user_store


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _default_store() -> dict[str, Any]:
    return {
        "focusSession": {
            "active": False,
            "reason": None,
            "attemptId": None,
            "startedAt": None,
            "endsAt": None,
        },
        "presets": [],
        "attempts": [],
        "diagrams": [],
        "flashcards": [],
        "summaries": [],
        "scratchpads": {},
        "sessions": [],
    }


def _load_store() -> dict[str, Any]:
    path = _store_path()
    if not path.exists():
        return _default_store()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return _default_store()
        base = _default_store()
        for k, v in base.items():
            if k not in raw or not isinstance(raw[k], type(v)):
                raw[k] = v
        return raw
    except Exception:
        return _default_store()


def _save_store(data: dict[str, Any]) -> None:
    path = _store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def _extract_json_block(text: str) -> Any:
    cleaned = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()

    def _try_parse(candidate: str) -> Any:
        try:
            return json.loads(candidate)
        except Exception:
            # Strip trailing commas before ] or }
            repaired = re.sub(r",\s*([\]}])", r"\1", candidate)
            return json.loads(repaired)

    try:
        return _try_parse(cleaned)
    except Exception:
        pass
    for opener, closer in (("[", "]"), ("{", "}")):
        start = cleaned.find(opener)
        end = cleaned.rfind(closer)
        if start != -1 and end > start:
            try:
                return _try_parse(cleaned[start : end + 1])
            except Exception:
                pass
    # Recover complete JSON objects from a truncated array
    arr_start = cleaned.find("[")
    if arr_start != -1:
        recovered: list[Any] = []
        decoder = json.JSONDecoder()
        pos = arr_start + 1
        while pos < len(cleaned):
            while pos < len(cleaned) and cleaned[pos] in " \t\r\n,":
                pos += 1
            if pos >= len(cleaned) or cleaned[pos] == "]":
                break
            try:
                obj, next_pos = decoder.raw_decode(cleaned, pos)
                recovered.append(obj)
                pos = next_pos
            except Exception:
                break
        if recovered:
            return recovered
    raise ValueError("AI response did not contain valid JSON.")


def _strip_code_fence(text: str) -> str:
    cleaned = (text or "").strip()
    fence = re.search(r"```(?:\w+)?\s*([\s\S]*?)```", cleaned)
    if fence:
        return fence.group(1).strip()
    return cleaned


def _build_material_prompt_section(material: str, custom_prompt: str = "", max_chars: int = 18000) -> str:
    mat = (material or "").strip()
    prompt = (custom_prompt or "").strip()
    parts: list[str] = []
    if prompt:
        parts.append(f"USER REQUEST / FOCUS:\n{prompt}")
    if mat:
        parts.append(f"SOURCE MATERIAL:\n{mat[:max_chars]}")
    if not parts:
        raise ValueError("Provide a custom prompt, choose a file, or load study notes first.")
    return "\n\n".join(parts)


# ---------------------------------------------------------------------------
# Focus Mode
# ---------------------------------------------------------------------------

def get_focus() -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        focus = dict(store.get("focusSession") or {})
        if focus.get("active") and focus.get("endsAt"):
            try:
                ends_dt = datetime.fromisoformat(str(focus["endsAt"]).replace("Z", "+00:00"))
                if datetime.now(timezone.utc) >= ends_dt:
                    focus = _default_store()["focusSession"]
                    store["focusSession"] = focus
                    _save_store(store)
            except Exception:
                pass
        return focus


def start_focus(
    duration_minutes: Optional[int] = None,
    reason: str = "manual",
    attempt_id: Optional[str] = None,
) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        now = datetime.now(timezone.utc)
        ends_at = (now + timedelta(minutes=int(duration_minutes))).isoformat() if duration_minutes else None
        focus = {
            "active": True,
            "reason": reason or "manual",
            "attemptId": attempt_id,
            "startedAt": now.isoformat(),
            "endsAt": ends_at,
        }
        store["focusSession"] = focus
        _save_store(store)
        return focus


def stop_focus() -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        focus = _default_store()["focusSession"]
        store["focusSession"] = focus
        _save_store(store)
        return focus


# ---------------------------------------------------------------------------
# Presets
# ---------------------------------------------------------------------------

def get_presets() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        return list(_load_store().get("presets") or [])


def save_preset(name: str, config: dict[str, Any]) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        preset = {
            "id": f"preset-{uuid.uuid4().hex[:8]}",
            "name": (name or "Preset").strip(),
            "config": config or {},
            "createdAt": _now_iso(),
        }
        store["presets"].insert(0, preset)
        _save_store(store)
        return preset


def delete_preset(preset_id: str) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        store["presets"] = [p for p in store["presets"] if p.get("id") != preset_id]
        _save_store(store)
        return {"ok": True}


# ---------------------------------------------------------------------------
# Flashcards
# ---------------------------------------------------------------------------

def get_flashcards() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        return list(_load_store().get("flashcards") or [])


def generate_flashcards(
    material: str,
    source_name: str,
    count: int,
    ai_fn: AiCallFn,
    custom_prompt: str = "",
) -> list[dict[str, Any]]:
    section = _build_material_prompt_section(material, custom_prompt)
    n = max(1, min(30, int(count or 10)))
    prompt = (
        f"Generate exactly {n} high-yield spaced-repetition flashcards.\n"
        "Return ONLY a JSON array of objects with keys: "
        '"front" (concise question/prompt), "back" (clear accurate answer), "topic" (short 1-3 word topic).\n'
        "Do not include markdown commentary outside the JSON array.\n\n"
        f"{section}"
    )
    raw = ai_fn(prompt)
    parsed = _extract_json_block(raw)
    if isinstance(parsed, dict) and isinstance(parsed.get("flashcards"), list):
        parsed = parsed["flashcards"]
    if not isinstance(parsed, list):
        raise ValueError("AI did not return a flashcard list.")

    now = _now_iso()
    label = (source_name or "").strip() or (custom_prompt.strip()[:40] if custom_prompt.strip() else "Study")
    created: list[dict[str, Any]] = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        front = str(item.get("front") or "").strip()
        back = str(item.get("back") or "").strip()
        if not front or not back:
            continue
        created.append({
            "id": f"fc-{uuid.uuid4().hex[:10]}",
            "front": front,
            "back": back,
            "topic": str(item.get("topic") or "General").strip() or "General",
            "sourceName": label,
            "ease": 2.5,
            "intervalDays": 0,
            "repetitions": 0,
            "dueAt": now,
            "createdAt": now,
        })

    if not created:
        raise ValueError("No valid flashcards were generated. Try refining your prompt or material.")

    with _STORE_LOCK:
        store = _load_store()
        store["flashcards"] = created + store["flashcards"]
        _save_store(store)
    return created


def create_flashcard(front: str, back: str, topic: str = "General", source_name: str = "") -> dict[str, Any]:
    now = _now_iso()
    card = {
        "id": f"fc-{uuid.uuid4().hex[:10]}",
        "front": front.strip(),
        "back": back.strip(),
        "topic": (topic or "General").strip() or "General",
        "sourceName": source_name or "",
        "ease": 2.5,
        "intervalDays": 0,
        "repetitions": 0,
        "dueAt": now,
        "createdAt": now,
    }
    with _STORE_LOCK:
        store = _load_store()
        store["flashcards"].insert(0, card)
        _save_store(store)
    return card


def update_flashcard(card_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        for card in store["flashcards"]:
            if card.get("id") == card_id:
                for k, v in (patch or {}).items():
                    if k != "id":
                        card[k] = v
                _save_store(store)
                return dict(card)
    raise ValueError("Flashcard not found.")


def delete_flashcard(card_id: str) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        store["flashcards"] = [c for c in store["flashcards"] if c.get("id") != card_id]
        _save_store(store)
        return {"ok": True}


# ---------------------------------------------------------------------------
# Mermaid Diagrams
# ---------------------------------------------------------------------------

def _normalize_mermaid_code(code: str, diagram_type: str) -> str:
    cleaned = _strip_code_fence(code)
    if not cleaned:
        return ""
    lines = cleaned.splitlines()
    known_headers = (
        "mindmap",
        "flowchart",
        "graph",
        "sequencediagram",
        "classdiagram",
        "statediagram",
        "erdiagram",
        "gantt",
        "pie",
        "journey",
        "gitgraph",
        "quadrantchart",
        "timeline",
    )
    for idx, line in enumerate(lines):
        low = line.strip().lower()
        if any(low == h or low.startswith(h + " ") or low.startswith(h + "\t") for h in known_headers):
            lines = lines[idx:]
            break
    result = "\n".join(lines).strip()
    if diagram_type.strip().lower() == "mindmap" and not result.lower().startswith("mindmap"):
        result = "mindmap\n" + result
    return result


def generate_mermaid(
    material: str,
    diagram_type: str,
    ai_fn: AiCallFn,
    custom_prompt: str = "",
) -> dict[str, Any]:
    section = _build_material_prompt_section(material, custom_prompt)
    dtype = (diagram_type or "flowchart").strip()
    extra_rules = ""
    if dtype.lower() == "mindmap":
        extra_rules = (
            "- The VERY FIRST line MUST be the exact lowercase word `mindmap`.\n"
            "- Do NOT output any title, heading, or text before `mindmap`.\n"
            "- Indent child nodes with 2 spaces per level under a single root node.\n"
        )
    prompt = (
        f"Create a valid Mermaid `{dtype}` diagram based on the request/material below.\n"
        "Rules:\n"
        "- Output ONLY raw Mermaid code (no markdown fences, no explanation, no title line).\n"
        f"{extra_rules}"
        '- Quote node labels containing parentheses, brackets, or special characters, e.g. A["Label (Info)"].\n'
        "- Keep node labels concise and readable.\n\n"
        f"{section}"
    )
    code = _normalize_mermaid_code(ai_fn(prompt), dtype)
    if not code:
        raise ValueError("AI returned an empty diagram.")
    return {"code": code}


def fix_mermaid(code: str, error_message: str, ai_fn: AiCallFn) -> dict[str, Any]:
    prompt = (
        "Fix the Mermaid syntax error below and return ONLY the corrected raw Mermaid code "
        "(no markdown fences, no explanation).\n\n"
        f"ERROR:\n{error_message}\n\n"
        f"CODE:\n{code}"
    )
    fixed = _strip_code_fence(ai_fn(prompt))
    return {"code": fixed or code}


def get_diagrams() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        return list(_load_store().get("diagrams") or [])


def save_diagram(title: str, diagram_type: str, code: str) -> dict[str, Any]:
    now = _now_iso()
    item = {
        "id": f"diag-{uuid.uuid4().hex[:8]}",
        "title": (title or "Study Diagram").strip(),
        "type": diagram_type or "flowchart",
        "code": code,
        "createdAt": now,
        "updatedAt": now,
    }
    with _STORE_LOCK:
        store = _load_store()
        store["diagrams"].insert(0, item)
        _save_store(store)
    return item


def delete_diagram(diagram_id: str) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        store["diagrams"] = [d for d in store["diagrams"] if d.get("id") != diagram_id]
        _save_store(store)
        return {"ok": True}


# ---------------------------------------------------------------------------
# Summaries
# ---------------------------------------------------------------------------

def get_summaries() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        return list(_load_store().get("summaries") or [])


def generate_summary(
    material: str,
    source_name: str,
    kind: str,
    ai_fn: AiCallFn,
    custom_prompt: str = "",
) -> dict[str, Any]:
    section = _build_material_prompt_section(material, custom_prompt)
    kind_desc = {
        "short": "a crisp, high-level short summary with bullet points",
        "detailed": "a thorough, structured detailed study summary with headings",
        "key_terms": "a glossary of key terms and clear definitions",
        "cheat_sheet": "a compact exam cheat sheet with formulas, rules, and core takeaways",
    }.get(kind, "a clear study summary")

    prompt = (
        f"Write {kind_desc} in clean Markdown.\n"
        "Rules:\n"
        "- Ground your summary directly in the provided SOURCE MATERIAL (if present) rather than giving generic or superficial filler.\n"
        "- If the user asks for specific topics, chapters, or a range (e.g. 'topic 1-8'), extract and synthesize the actual concepts, definitions, rules, and key takeaways for each of those topics from the source material.\n"
        "- Write clearly at an advanced, rigorous study level.\n\n"
        f"{section}"
    )
    content = (ai_fn(prompt) or "").strip()
    if not content:
        raise ValueError("AI returned an empty summary.")

    label = (source_name or "").strip() or (custom_prompt.strip()[:40] if custom_prompt.strip() else "Study")
    item = {
        "id": f"sum-{uuid.uuid4().hex[:8]}",
        "kind": kind or "cheat_sheet",
        "sourceName": label,
        "content": content,
        "createdAt": _now_iso(),
    }
    with _STORE_LOCK:
        store = _load_store()
        store["summaries"].insert(0, item)
        _save_store(store)
    return item


# ---------------------------------------------------------------------------
# Scratchpad / Quick Notes
# ---------------------------------------------------------------------------

def get_scratchpad(source_key: str) -> dict[str, Any]:
    key = (source_key or "default").strip() or "default"
    with _STORE_LOCK:
        store = _load_store()
        existing = store["scratchpads"].get(key)
        if isinstance(existing, dict):
            return dict(existing)
    return {"sourceKey": key, "title": "", "content": "", "updatedAt": _now_iso()}


def save_scratchpad(source_key: str, content: str, title: str = "") -> dict[str, Any]:
    key = (source_key or "default").strip() or "default"
    with _STORE_LOCK:
        store = _load_store()
        prev = store["scratchpads"].get(key) or {}
        final_title = title.strip() if title.strip() else str(prev.get("title") or "").strip()
        note = {
            "sourceKey": key,
            "title": final_title,
            "content": content or "",
            "updatedAt": _now_iso(),
        }
        store["scratchpads"][key] = note
        _save_store(store)
        return dict(note)


def suggest_scratchpad_title(content: str, ai_fn: AiCallFn) -> dict[str, Any]:
    snippet = (content or "").strip()[:1500]
    if not snippet:
        return {"title": ""}
    prompt = (
        "Generate a concise 2-to-5 word title for these study notes. "
        "Return ONLY the title text without quotes, markdown, or trailing punctuation.\n\n"
        f"{snippet}"
    )
    raw = (ai_fn(prompt) or "").strip().splitlines()[0].strip(" \"'`#*.-")
    return {"title": raw[:60]}


# ---------------------------------------------------------------------------
# Assessments (Tests & Exams)
# ---------------------------------------------------------------------------

def _public_attempt(attempt: dict[str, Any]) -> dict[str, Any]:
    """Strip answer keys from in-progress attempts before returning to UI."""
    out = dict(attempt)
    if out.get("status") == "in_progress":
        pub_qs = []
        for q in out.get("questions") or []:
            pub_qs.append({
                "id": q.get("id"),
                "type": q.get("type"),
                "topic": q.get("topic") or "General",
                "difficulty": q.get("difficulty") or "medium",
                "question": q.get("question") or "",
                "options": q.get("options"),
                "marks": q.get("marks", 1),
                "hint": q.get("hint") or "",
            })
        out["questions"] = pub_qs
    return out


def generate_assessment(config: dict[str, Any], ai_fn: AiCallFn) -> dict[str, Any]:
    cfg = dict(config or {})
    mode = "exam" if cfg.get("mode") == "exam" else "test"
    count = max(1, min(40, int(cfg.get("count") or 10)))
    difficulty = str(cfg.get("difficulty") or "medium")
    types = cfg.get("types") or ["mcq", "true_false", "fill_blank"]
    source_content = str(cfg.get("sourceContent") or "").strip()
    source_name = str(cfg.get("sourceName") or "").strip()
    topic_focus = str(cfg.get("topicFocus") or "").strip()

    if not source_content and not topic_focus and not source_name:
        raise ValueError("Choose a file, load notes, or enter a topic/prompt first.")

    context_parts = []
    if topic_focus:
        context_parts.append(f"TOPIC / CUSTOM PROMPT:\n{topic_focus}")
    if source_content:
        context_parts.append(f"STUDY MATERIAL ({source_name or 'Notes'}):\n{source_content[:18000]}")
    elif source_name:
        context_parts.append(f"SUBJECT:\n{source_name}")

    prompt = (
        f"Generate a {mode} with exactly {count} questions.\n"
        f"Difficulty: {difficulty}. Allowed question types: {', '.join(types)}.\n"
        "Return ONLY a valid JSON array of question objects (no markdown fences, no prose before or after, no trailing commas), each with:\n"
        '- "id": unique string\n'
        '- "type": one of ' + json.dumps(types) + "\n"
        '- "topic": short topic name\n'
        '- "difficulty": "easy" | "medium" | "hard"\n'
        '- "question": question text\n'
        '- "options": array of 4 strings (required for mcq; ["True", "False"] for true_false; omit for others)\n'
        '- "correct_answer": exact answer string\n'
        '- "marks": integer (1 for mcq/true_false/fill_blank, 2-5 for short_answer/theory)\n'
        '- "explanation": 1-2 sentence explanation\n'
        '- "hint": helpful hint without giving away the answer\n\n'
        + "\n\n".join(context_parts)
    )
    raw = ai_fn(prompt)
    parsed = _extract_json_block(raw)
    if isinstance(parsed, dict) and isinstance(parsed.get("questions"), list):
        parsed = parsed["questions"]
    if not isinstance(parsed, list) or not parsed:
        raise ValueError("AI did not return valid assessment questions.")

    questions: list[dict[str, Any]] = []
    for idx, q in enumerate(parsed):
        if not isinstance(q, dict):
            continue
        qtype = str(q.get("type") or "mcq")
        if qtype not in ("mcq", "true_false", "fill_blank", "short_answer", "theory"):
            qtype = "mcq"
        options = q.get("options")
        if qtype == "true_false" and not options:
            options = ["True", "False"]
        questions.append({
            "id": str(q.get("id") or f"q-{idx + 1}"),
            "type": qtype,
            "topic": str(q.get("topic") or topic_focus or "General").strip() or "General",
            "difficulty": str(q.get("difficulty") or "medium"),
            "question": str(q.get("question") or "").strip(),
            "options": options if isinstance(options, list) else None,
            "correct_answer": q.get("correct_answer") or "",
            "marks": int(q.get("marks") or (2 if qtype in ("short_answer", "theory") else 1)),
            "explanation": str(q.get("explanation") or "").strip(),
            "hint": str(q.get("hint") or "Review the core concept carefully.").strip(),
        })

    if not questions:
        raise ValueError("No valid questions were generated.")

    now = datetime.now(timezone.utc)
    time_limit = cfg.get("timeLimitMinutes")
    ends_at = (now + timedelta(minutes=int(time_limit))).isoformat() if time_limit else None
    attempt_id = f"att-{uuid.uuid4().hex[:10]}"
    stored_cfg = {k: v for k, v in cfg.items() if k != "sourceContent"}
    attempt = {
        "id": attempt_id,
        "mode": mode,
        "config": stored_cfg,
        "questions": questions,
        "answers": {},
        "flaggedIds": [],
        "hintsUsedIds": [],
        "tabSwitches": [],
        "startedAt": now.isoformat(),
        "endsAt": ends_at,
        "pausedAt": None,
        "pausedTotalMs": 0,
        "submittedAt": None,
        "status": "in_progress",
    }

    with _STORE_LOCK:
        store = _load_store()
        store["attempts"].insert(0, attempt)
        if cfg.get("focusMode"):
            store["focusSession"] = {
                "active": True,
                "reason": mode,
                "attemptId": attempt_id,
                "startedAt": now.isoformat(),
                "endsAt": ends_at,
            }
        _save_store(store)

    return _public_attempt(attempt)


def get_active_attempt() -> Optional[dict[str, Any]]:
    with _STORE_LOCK:
        store = _load_store()
        for att in store["attempts"]:
            if att.get("status") == "in_progress":
                return _public_attempt(att)
    return None


def save_progress(attempt_id: str, progress: dict[str, Any]) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        for att in store["attempts"]:
            if att.get("id") == attempt_id:
                for k in ("answers", "flaggedIds", "hintsUsedIds", "tabSwitches", "pausedAt", "pausedTotalMs", "endsAt"):
                    if k in (progress or {}):
                        att[k] = progress[k]
                _save_store(store)
                return {"ok": True}
    return {"ok": False}


def request_hint(attempt_id: str, question_id: str, ai_fn: AiCallFn) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        for att in store["attempts"]:
            if att.get("id") == attempt_id:
                q = next((x for x in att.get("questions") or [] if x.get("id") == question_id), None)
                if q:
                    hint = str(q.get("hint") or "").strip()
                    if not hint:
                        hint = ai_fn(f"Give a brief 1-sentence hint without revealing the answer for:\n{q.get('question')}")
                        q["hint"] = hint
                    if question_id not in att["hintsUsedIds"]:
                        att["hintsUsedIds"].append(question_id)
                    _save_store(store)
                    return {"hint": hint}
    return {"hint": "Break the question down into its core definitions."}


def _letter_grade(pct: float) -> str:
    if pct >= 90:
        return "A"
    if pct >= 80:
        return "B"
    if pct >= 70:
        return "C"
    if pct >= 60:
        return "D"
    return "F"


def submit_assessment(
    attempt_id: str,
    answers: dict[str, Any],
    tab_switches: list[dict[str, Any]],
    ai_fn: Optional[AiCallFn] = None,
) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        att = next((a for a in store["attempts"] if a.get("id") == attempt_id), None)
        if not att:
            raise ValueError("Assessment attempt not found.")

        att["answers"] = answers or {}
        att["tabSwitches"] = tab_switches or []
        now = datetime.now(timezone.utc)
        att["submittedAt"] = now.isoformat()
        att["status"] = "submitted"

        per_q: list[dict[str, Any]] = []
        topic_totals: dict[str, dict[str, float]] = {}
        total_score = 0.0
        max_score = 0.0
        neg_marking = bool((att.get("config") or {}).get("negativeMarking"))

        for q in att.get("questions") or []:
            qid = str(q.get("id"))
            max_m = float(q.get("marks") or 1)
            max_score += max_m
            user_ans = (answers or {}).get(qid)
            correct_ans = q.get("correct_answer")
            u_str = str(user_ans or "").strip()
            c_str = str(correct_ans or "").strip()

            earned = 0.0
            status = "unanswered"
            if u_str:
                if u_str.lower() == c_str.lower():
                    earned = max_m
                    status = "correct"
                elif q.get("type") in ("short_answer", "theory") and c_str:
                    # Keyword overlap fallback for open-ended questions
                    c_words = {w for w in re.findall(r"\w+", c_str.lower()) if len(w) > 3}
                    u_words = {w for w in re.findall(r"\w+", u_str.lower()) if len(w) > 3}
                    overlap = len(c_words & u_words) / max(1, len(c_words)) if c_words else 0.0
                    if overlap >= 0.5:
                        earned = round(max_m * min(1.0, overlap + 0.2), 2)
                        status = "partial" if earned < max_m else "correct"
                    else:
                        status = "wrong"
                else:
                    status = "wrong"
                    if neg_marking:
                        earned = -round(max_m * 0.25, 2)

            total_score += earned
            topic = str(q.get("topic") or "General")
            t_rec = topic_totals.setdefault(topic, {"earned": 0.0, "possible": 0.0, "count": 0})
            t_rec["earned"] += max(0.0, earned)
            t_rec["possible"] += max_m
            t_rec["count"] += 1

            per_q.append({
                "questionId": qid,
                "question": q.get("question") or "",
                "type": q.get("type"),
                "topic": topic,
                "userAnswer": user_ans,
                "correctAnswer": correct_ans,
                "status": status,
                "earnedMarks": earned,
                "maxMarks": max_m,
                "explanation": q.get("explanation") or "",
                "hintUsed": qid in (att.get("hintsUsedIds") or []),
            })

        pct = round(max(0.0, (total_score / max_score) * 100), 1) if max_score > 0 else 0.0
        pass_mark = float((att.get("config") or {}).get("passMarkPercent") or 50)
        try:
            started_dt = datetime.fromisoformat(str(att["startedAt"]).replace("Z", "+00:00"))
            time_taken = max(1, int((now - started_dt).total_seconds()))
        except Exception:
            time_taken = 0
        time_limit_min = (att.get("config") or {}).get("timeLimitMinutes")

        weak_topics = []
        for t_name, vals in topic_totals.items():
            t_pct = round((vals["earned"] / vals["possible"]) * 100, 1) if vals["possible"] > 0 else 0.0
            weak_topics.append({
                "topic": t_name,
                "earned": round(vals["earned"], 2),
                "possible": round(vals["possible"], 2),
                "percent": t_pct,
                "count": int(vals["count"]),
            })
        weak_topics.sort(key=lambda x: x["percent"])

        att["gradingResult"] = {
            "totalScore": round(max(0.0, total_score), 2),
            "maxScore": round(max_score, 2),
            "percentage": pct,
            "letterGrade": _letter_grade(pct),
            "passed": pct >= pass_mark,
            "passMarkPercent": pass_mark,
            "timeTakenSeconds": time_taken,
            "timeAllowedSeconds": int(time_limit_min) * 60 if time_limit_min else None,
            "tabSwitchCount": len(att["tabSwitches"]),
            "perQuestion": per_q,
            "weakTopics": weak_topics,
        }

        if (store.get("focusSession") or {}).get("attemptId") == attempt_id:
            store["focusSession"] = _default_store()["focusSession"]

        _save_store(store)
        return dict(att)


def abandon_assessment(attempt_id: str) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        for att in store["attempts"]:
            if att.get("id") == attempt_id:
                att["status"] = "abandoned"
        if (store.get("focusSession") or {}).get("attemptId") == attempt_id:
            store["focusSession"] = _default_store()["focusSession"]
        _save_store(store)
        return {"ok": True}


def get_history() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        store = _load_store()
        return [dict(a) for a in store["attempts"] if a.get("status") == "submitted"]


# ---------------------------------------------------------------------------
# Sessions & Stats
# ---------------------------------------------------------------------------

def log_session(label: str, mode: str, duration_seconds: int) -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        entry = {
            "id": f"sess-{uuid.uuid4().hex[:8]}",
            "label": (label or "Study Session").strip(),
            "mode": mode or "pomodoro",
            "durationSeconds": max(0, int(duration_seconds or 0)),
            "completedAt": _now_iso(),
        }
        store["sessions"].insert(0, entry)
        _save_store(store)
        return entry


def get_stats() -> dict[str, Any]:
    with _STORE_LOCK:
        store = _load_store()
        sessions = list(store.get("sessions") or [])
        submitted = [a for a in (store.get("attempts") or []) if a.get("status") == "submitted"]

        total_seconds = sum(int(s.get("durationSeconds") or 0) for s in sessions)
        tests = [a for a in submitted if a.get("mode") == "test"]
        exams = [a for a in submitted if a.get("mode") == "exam"]
        scores = [float((a.get("gradingResult") or {}).get("percentage") or 0.0) for a in submitted]
        avg_score = round(sum(scores) / len(scores), 1) if scores else 0.0

        trend = []
        for a in reversed(submitted[:15]):
            gr = a.get("gradingResult") or {}
            trend.append({
                "id": a.get("id"),
                "date": a.get("submittedAt") or a.get("startedAt"),
                "mode": a.get("mode"),
                "percentage": gr.get("percentage", 0),
                "label": (a.get("config") or {}).get("sourceName") or a.get("mode"),
            })

        topic_agg: dict[str, dict[str, float]] = {}
        for a in submitted:
            for wt in (a.get("gradingResult") or {}).get("weakTopics") or []:
                t = str(wt.get("topic") or "General")
                rec = topic_agg.setdefault(t, {"earned": 0.0, "possible": 0.0, "count": 0})
                rec["earned"] += float(wt.get("earned") or 0.0)
                rec["possible"] += float(wt.get("possible") or 0.0)
                rec["count"] += int(wt.get("count") or 0)

        weakest = []
        for t, vals in topic_agg.items():
            pct = round((vals["earned"] / vals["possible"]) * 100, 1) if vals["possible"] > 0 else 0.0
            weakest.append({
                "topic": t,
                "earned": round(vals["earned"], 2),
                "possible": round(vals["possible"], 2),
                "percent": pct,
                "count": int(vals["count"]),
            })
        weakest.sort(key=lambda x: x["percent"])

        return {
            "totalStudySeconds": total_seconds,
            "totalTestsTaken": len(tests),
            "totalExamsTaken": len(exams),
            "averageScorePercent": avg_score,
            "currentStreakDays": 1 if (sessions or submitted) else 0,
            "scoreTrend": trend,
            "weakestTopics": weakest[:8],
            "recentSessions": sessions[:15],
        }
