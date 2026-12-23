"""Tests for ZenoThistle's Study Tools backend and desktop bridge."""

import json
from zeno.desktop_api import ZenoDesktopApi
from zeno.study_tools import (
    generate_assessment,
    generate_flashcards,
    generate_mermaid,
    generate_summary,
    get_scratchpad,
    get_stats,
    save_scratchpad,
    submit_assessment,
    suggest_scratchpad_title,
)


def test_study_tools_flashcards_mermaid_summary_custom_prompt(tmp_path, monkeypatch):
    monkeypatch.setenv("ZENO_STUDY_TOOLS_FILE", str(tmp_path / "study_tools.json"))

    # Custom prompt alone (no file/notes required)
    cards = generate_flashcards(
        material="",
        source_name="",
        count=2,
        custom_prompt="chapter 1 how the agent architecture connects",
        ai_fn=lambda _p: json.dumps([
            {"front": "How do agents connect?", "back": "Through the orchestrator bus.", "topic": "Architecture"},
            {"front": "What is the router role?", "back": "Dispatches tasks to specialists.", "topic": "Architecture"},
        ]),
    )
    assert len(cards) == 2
    assert cards[0]["topic"] == "Architecture"

    diag = generate_mermaid(
        material="",
        diagram_type="flowchart",
        custom_prompt="chapter 1 agent architecture",
        ai_fn=lambda _p: "```mermaid\nflowchart TD\n  A[Router] --> B[Worker]\n```",
    )
    assert "flowchart TD" in diag["code"]
    assert "```" not in diag["code"]

    summary = generate_summary(
        material="",
        source_name="",
        kind="cheat_sheet",
        custom_prompt="chapter 1 agent architecture",
        ai_fn=lambda _p: "# Agent Architecture\n- Router connects workers.",
    )
    assert "Agent Architecture" in summary["content"]


def test_study_tools_scratchpad_and_stats_and_assessment(tmp_path, monkeypatch):
    monkeypatch.setenv("ZENO_STUDY_TOOLS_FILE", str(tmp_path / "study_tools.json"))

    saved = save_scratchpad("chapter1.md", "Agents coordinate via message passing.", title="")
    assert saved["content"] == "Agents coordinate via message passing."

    suggested = suggest_scratchpad_title(saved["content"], ai_fn=lambda _p: "Agent Coordination Notes")
    assert suggested["title"] == "Agent Coordination Notes"

    save_scratchpad("chapter1.md", saved["content"], title=suggested["title"])
    loaded = get_scratchpad("chapter1.md")
    assert loaded["title"] == "Agent Coordination Notes"

    attempt = generate_assessment(
        {
            "mode": "exam",
            "sourceType": "topic",
            "sourceName": "Chapter 1",
            "sourceContent": "",
            "topicFocus": "Agent architecture",
            "difficulty": "medium",
            "count": 1,
            "types": ["mcq"],
            "timeLimitMinutes": 10,
            "negativeMarking": False,
            "shuffleQuestions": False,
            "shuffleOptions": False,
            "feedbackTiming": "end",
            "focusMode": False,
            "passMarkPercent": 50,
        },
        ai_fn=lambda _p: json.dumps([
            {
                "id": "q1",
                "type": "mcq",
                "topic": "Architecture",
                "difficulty": "medium",
                "question": "What connects agents?",
                "options": ["Bus", "Disk", "Printer", "Mouse"],
                "correct_answer": "Bus",
                "marks": 1,
                "explanation": "Agents communicate over the bus.",
                "hint": "Think communication channel.",
            }
        ]),
    )
    assert attempt["status"] == "in_progress"
    assert "correct_answer" not in attempt["questions"][0]

    graded = submit_assessment(attempt["id"], {"q1": "Bus"}, [])
    assert graded["gradingResult"]["percentage"] == 100.0

    stats = get_stats()
    assert stats["totalExamsTaken"] == 1
    assert stats["averageScorePercent"] == 100.0


def test_desktop_api_study_tools_bridge_endpoints(tmp_path, monkeypatch):
    monkeypatch.setenv("ZENO_STUDY_TOOLS_FILE", str(tmp_path / "study_tools.json"))
    api = ZenoDesktopApi()
    assert api.study_tools_get_flashcards() == []
    assert api.study_tools_get_stats()["totalTestsTaken"] == 0
    focus = api.study_tools_start_focus({"durationMinutes": 5, "reason": "manual"})
    assert focus["active"] is True
    assert api.study_tools_stop_focus()["active"] is False
