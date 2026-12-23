"""Snapshot project text files before agent edits so changes can be reviewed or undone."""

from pathlib import Path
from typing import Any

_SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "dist",
    "build",
    ".next",
}


def snapshot_project_text_files(
    project_folder: str | Path,
    max_files: int = 300,
    max_bytes: int = 512_000,
) -> dict[str, str]:
    """Capture pre-edit text contents of project files so AI edits can be undone."""
    root = Path(project_folder).expanduser().resolve()
    snapshots: dict[str, str] = {}
    if not root.exists() or not root.is_dir():
        return snapshots
    try:
        for entry in root.rglob("*"):
            if len(snapshots) >= max_files:
                break
            if not entry.is_file():
                continue
            if any(part in _SKIP_DIRS for part in entry.parts):
                continue
            try:
                if entry.stat().st_size > max_bytes:
                    continue
                resolved = str(entry.resolve())
                snapshots[resolved] = entry.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
    except OSError:
        pass
    return snapshots


def build_undo_snapshots(
    touched_files: list[str | Path],
    pre_snapshot: dict[str, str],
) -> list[dict[str, Any]]:
    """Build per-file undo records for files modified or created by the agent."""
    records: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in touched_files:
        if not raw:
            continue
        resolved = str(Path(raw).expanduser().resolve())
        if resolved in seen:
            continue
        seen.add(resolved)
        if resolved in pre_snapshot:
            records.append(
                {
                    "path": resolved,
                    "existed": True,
                    "previous_content": pre_snapshot[resolved],
                }
            )
        else:
            records.append(
                {
                    "path": resolved,
                    "existed": False,
                    "previous_content": None,
                }
            )
    return records
