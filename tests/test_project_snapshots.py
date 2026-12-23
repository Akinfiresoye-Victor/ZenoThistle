from pathlib import Path

from zeno.tools.project_snapshots import build_undo_snapshots, snapshot_project_text_files


def test_snapshot_records_previous_contents_and_new_files(tmp_path: Path):
    existing = tmp_path / "app.py"
    existing.write_text("x = 1\n", encoding="utf-8")
    before = snapshot_project_text_files(tmp_path)

    existing.write_text("x = 2\n", encoding="utf-8")
    created = tmp_path / "helper.py"
    created.write_text("y = 3\n", encoding="utf-8")

    snapshots = build_undo_snapshots([existing, created, existing], before)

    assert snapshots == [
        {"path": str(existing.resolve()), "existed": True, "previous_content": "x = 1\n"},
        {"path": str(created.resolve()), "existed": False, "previous_content": None},
    ]
