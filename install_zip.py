#!/usr/bin/env python3
"""Build a standalone ZenoThistle app and archive it for distribution."""

from __future__ import annotations

import os
import platform
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

BASE_DIR = Path(__file__).resolve().parent
DIST_DIR = BASE_DIR / "dist"


def _python_executable() -> str:
    if os.name == "nt":
        venv_python = BASE_DIR / ".venv" / "Scripts" / "python.exe"
    else:
        venv_python = BASE_DIR / ".venv" / "bin" / "python"
    return str(venv_python) if venv_python.is_file() else sys.executable


def _archive_name() -> str:
    system = platform.system().lower()
    if system == "darwin":
        system = "macos"
    machine = platform.machine().lower()
    machine = {"amd64": "x86_64", "arm64": "aarch64"}.get(machine, machine or "unknown")
    return f"ZenoThistle-{system}-{machine}.zip"


def create_distribution_zip(app_dir: Path, archive_path: Path) -> int:
    """Zip a PyInstaller app directory, preserving its top-level folder."""
    app_dir = app_dir.resolve()
    archive_path = archive_path.resolve()
    if not app_dir.is_dir():
        raise FileNotFoundError(f"Packaged app directory not found: {app_dir}")

    archive_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_archive: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=archive_path.parent,
            prefix=f".{archive_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as temp_file:
            temporary_archive = Path(temp_file.name)

        with ZipFile(temporary_archive, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
            archive.writestr(f"{app_dir.name}/", "")
            for path in sorted(app_dir.rglob("*"), key=lambda item: item.as_posix().casefold()):
                archive_name = (Path(app_dir.name) / path.relative_to(app_dir)).as_posix()
                if path.is_dir():
                    archive.writestr(f"{archive_name.rstrip('/')}/", "")
                elif path.is_file():
                    archive.write(path, archive_name)

        os.replace(temporary_archive, archive_path)
    finally:
        if temporary_archive is not None:
            temporary_archive.unlink(missing_ok=True)

    return sum(1 for path in app_dir.rglob("*") if path.is_file())


def build_distribution() -> Path:
    npm = "npm.cmd" if os.name == "nt" else "npm"
    subprocess.run([npm, "run", "build"], cwd=BASE_DIR, check=True)

    with tempfile.TemporaryDirectory(prefix="zenothistle-zip-build-") as build_dir:
        subprocess.run(
            [
                _python_executable(),
                str(BASE_DIR / "build_desktop.py"),
                "--distpath",
                build_dir,
                "--no-shortcut",
            ],
            cwd=BASE_DIR,
            check=True,
        )

        app_dir = Path(build_dir) / "ZenoThistle"
        if not app_dir.is_dir():
            raise FileNotFoundError(f"Packaged app directory not found: {app_dir}")
        if os.name == "nt" and not (app_dir / "ZenoThistle.exe").is_file():
            raise FileNotFoundError(f"Packaged Windows executable not found in {app_dir}")

        archive_path = DIST_DIR / _archive_name()
        file_count = create_distribution_zip(app_dir, archive_path)

    print(f"Created distributable archive with {file_count} files: {archive_path}")
    return archive_path


def main() -> int:
    build_distribution()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
