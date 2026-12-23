#!/usr/bin/env python3
"""
Desktop Build & Packaging Script for Zeno Desktop AI Assistant.
Produces a standalone single-file or directory executable using PyInstaller
for Windows (.exe), macOS (.app), and Linux.
"""

from __future__ import annotations

import argparse
import os
import platform
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ZENO_DIR = BASE_DIR / "zeno" if (BASE_DIR / "zeno").exists() else BASE_DIR

def check_requirements() -> bool:
    print("[*] Checking build dependencies...")
    try:
        import PyInstaller
        print(f"[+] PyInstaller found: version {PyInstaller.__version__}")
        return True
    except ImportError:
        print("[-] PyInstaller is not installed in the current Python environment.")
        print("    Run: pip install pyinstaller")
        return False

def build_executable(dist_path: Path | None = None, create_shortcut: bool = True) -> int:
    os_name = platform.system().lower()
    print(f"[*] Building Zeno Desktop for {platform.system()} ({platform.machine()})...")

    main_script = ZENO_DIR / "main.py"
    if not main_script.exists():
        print(f"[-] Cannot locate main.py at {main_script}")
        return 1

    dist_web = BASE_DIR / "dist"
    if not (dist_web / "index.html").is_file() or not (dist_web / "assets").is_dir():
        print("[-] Frontend build not found. Run `npm run build` before packaging.")
        return 1

    output_dir = Path(dist_path or dist_web).resolve()
    data_separator = ";" if os_name == "windows" else ":"
    icon_file = BASE_DIR / "zeno_icon.ico"

    py_exe = sys.executable
    venv_py = (
        BASE_DIR / ".venv" / "Scripts" / "python.exe"
        if os.name == "nt"
        else BASE_DIR / ".venv" / "bin" / "python"
    )
    if venv_py.is_file():
        py_exe = str(venv_py)

    cmd = [
        py_exe,
        "-m",
        "PyInstaller",
        "--name=ZenoThistle",
        f"--distpath={output_dir}",
        f"--specpath={BASE_DIR / 'build'}",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--windowed",
        f"--add-data={ZENO_DIR / 'resources'}{data_separator}zeno/resources",
        "--collect-all=webview",
        "--collect-all=reportlab",
        "--collect-all=pptx",
        "--copy-metadata=pywebview",
    ]

    if icon_file.exists():
        cmd.append(f"--icon={icon_file}")
        cmd.append(f"--add-data={icon_file}{data_separator}.")
        cmd.append(f"--add-data={icon_file}{data_separator}dist")

    # Ensure `zai-agent-tools` (`agent_tools`) and `langchain_core` are bundled.
    try:
        probe = subprocess.run(
            [py_exe, "-c", "import agent_tools; print(agent_tools.__file__)"],
            capture_output=True,
            text=True,
            check=True,
        )
        agent_tools_file = Path(probe.stdout.strip()).resolve()
        if agent_tools_file.is_file():
            cmd.append(f"--paths={agent_tools_file.parent}")
            cmd.append("--hidden-import=agent_tools")
            cmd.append("--collect-all=langchain_core")
            cmd.append(f"--add-data={agent_tools_file}{data_separator}.")
            print(f"[+] Bundling Zai tools from: {agent_tools_file}")
    except Exception as exc:
        print(f"[!] Warning: Could not locate agent_tools for bundling: {exc}")

    cmd.append(str(main_script))

    for frontend_entry in sorted(dist_web.iterdir()):
        if frontend_entry.is_dir() and frontend_entry.name.lower() in {"zeno", "zenothistle"}:
            continue
        if frontend_entry.is_file() and frontend_entry.suffix.lower() == ".zip":
            continue
        destination = f"dist/{frontend_entry.name}" if frontend_entry.is_dir() else "dist"
        cmd.append(f"--add-data={frontend_entry}{data_separator}{destination}")

    print(f"[*] Executing command:\n    {' '.join(cmd)}")
    try:
        subprocess.run(cmd, check=True, cwd=BASE_DIR)
        print("\n==========================================")
        print("  ZenoThistle Desktop Build Success! ")
        print("==========================================")
        out_dir = output_dir / "ZenoThistle"
        print(f"You can find your packaged executable in:\n  {out_dir}")

        # Ensure zeno_icon.ico is present in dist/ZenoThistle
        if icon_file.exists():
            import shutil
            shutil.copy2(icon_file, out_dir / "zeno_icon.ico")

        exe_path = out_dir / "ZenoThistle.exe"
        if os_name == "windows" and exe_path.exists():
            print(f"Executable: {exe_path}")
            if create_shortcut:
                update_desktop_shortcut(exe_path, icon_file)
        elif os_name == "darwin":
            print(f"Executable: {out_dir / 'ZenoThistle.app'}")
        else:
            print(f"Executable: {out_dir / 'ZenoThistle'}")
        return 0
    except subprocess.CalledProcessError as exc:
        print(f"[-] PyInstaller failed with exit code {exc.returncode}")
        return exc.returncode
    except Exception as exc:
        print(f"[-] Build error: {exc}")
        return 1


def update_desktop_shortcut(exe_path: Path, icon_path: Path) -> None:
    """Create or update the Windows Desktop shortcut pointing to the built executable."""
    try:
        desktop_dir = Path.home() / "Desktop"
        shortcut_file = desktop_dir / "ZenoThistle.lnk"
        work_dir = exe_path.parent
        target = str(exe_path).replace("'", "''")
        working = str(work_dir).replace("'", "''")
        icon = str(icon_path).replace("'", "''")
        link = str(shortcut_file).replace("'", "''")

        ps_cmd = (
            f"$ws = New-Object -ComObject WScript.Shell; "
            f"$s = $ws.CreateShortcut('{link}'); "
            f"$s.TargetPath = '{target}'; "
            f"$s.WorkingDirectory = '{working}'; "
            f"$s.IconLocation = '{icon},0'; "
            f"$s.Description = 'ZenoThistle Desktop AI Assistant'; "
            f"$s.Save()"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = subprocess.SW_HIDE
        res = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            creationflags=creationflags,
            startupinfo=startupinfo,
        )
        if res.returncode == 0:
            print(f"[+] Successfully updated Desktop shortcut: {shortcut_file}")
        else:
            print(f"[-] Warning updating shortcut: {res.stderr.strip()}")
    except Exception as err:
        print(f"[-] Could not update desktop shortcut: {err}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the ZenoThistle desktop application.")
    parser.add_argument("--distpath", type=Path, help="Write the packaged app to this directory.")
    parser.add_argument(
        "--no-shortcut",
        action="store_true",
        help="Do not create or update a desktop shortcut on Windows.",
    )
    args = parser.parse_args(argv)
    if not check_requirements():
        print("[-] Please install PyInstaller and try again.")
        return 1
    return build_executable(args.distpath, create_shortcut=not args.no_shortcut)


if __name__ == "__main__":
    sys.exit(main())
