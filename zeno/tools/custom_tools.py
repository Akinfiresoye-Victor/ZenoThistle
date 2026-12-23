"""
Flexible Custom Tools Manager & ZenoOrchid Safety/Compatibility Verifier.

Allows users to add custom Python tools (single tool snippets or full Python files)
to ZenoThistle without being restricted to ZAI.

Pipeline:
1. ZenoOrchid Static Safety Check (NEVER executes unsafe code):
   - AST + regex + OrchidSecurityKernel inspection for destructive, privileged,
     credential-harvesting, obfuscated, or blocking code.
   - Structural analysis for ZenoThistle compatibility (callable functions,
     type hints, docstrings, JSON-serializable returns, no stdin blocking).
   - Optional AI-assisted static review when a Gemini key is configured.
2. Isolated Subprocess Smoke Test (runs IF AND ONLY IF Stage 1 is SAFE):
   - Executes in a separate subprocess with timeout, never in-process during testing.
   - Tests module import, function discovery, and safe sample invocation.
3. ZenoOrchid Diagnosis & Safer Code Synthesis:
   - Explains any safety or structural/runtime issues and what to change.
   - Generates a safer, ZenoThistle-compatible version (via AI or deterministic AST repair)
     and verifies the repaired candidate before allowing registration.
4. Persistent Registration:
   - Saves verified tool modules under USER_DATA_DIR/custom_tools/ and
     updates ZenoThistle's live registries (ALL_TOOLS, TOOL_REGISTRY,
     TOOL_CATEGORIES, JARVIS_TOOLS, CHAT_AGENT_TOOLS).
"""

from __future__ import annotations

import ast
import copy
import importlib.util
import inspect
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import textwrap
from typing import Any, Callable, Optional

from zeno.engine.jobs import get_windows_subprocess_kwargs
from zeno.safety_checker import CodeSafetyStatus, analyze_python_code_ast
from zeno.settings import DEFAULT_MODEL, PYTHON_EXEC_TIMEOUT_SECONDS, USER_DATA_DIR, load_env_cached
from zeno.utils.proc import run_text

logger = logging.getLogger("zeno.tools.custom_tools")

CUSTOM_TOOLS_DIR = USER_DATA_DIR / "custom_tools"
CUSTOM_TOOLS_MANIFEST = CUSTOM_TOOLS_DIR / "registry.json"

# Additional static safety rules specifically for untrusted custom tool code
_CUSTOM_DANGEROUS_CALLS = {
    ("os", "system"),
    ("os", "popen"),
    ("os", "spawnl"),
    ("os", "spawnlp"),
    ("os", "spawnv"),
    ("os", "spawnvp"),
    ("os", "execv"),
    ("os", "execl"),
    ("subprocess", "Popen"),
    ("shutil", "rmtree"),
    ("ctypes", "windll"),
    ("ctypes", "cdll"),
}

_CUSTOM_DANGEROUS_BUILTINS = {"eval", "exec", "compile", "__import__", "breakpoint"}

_CUSTOM_DANGEROUS_IMPORTS = {
    "ctypes",
    "winreg",
    "_winreg",
    "pty",
    "fcntl",
    "resource",
    "mmap",
}

_CUSTOM_SENSITIVE_IMPORTS = {
    "subprocess",
    "socket",
    "shutil",
    "importlib",
}

_OBFUSCATION_PATTERNS = [
    (re.compile(r"base64\.b64decode\s*\(", re.I), "Base64-decoded payload execution risk"),
    (re.compile(r"codecs\.decode\s*\(", re.I), "Obfuscated codec decoding"),
    (re.compile(r"\\x[0-9a-fA-F]{2}(?:\\x[0-9a-fA-F]{2}){6,}"), "Hex-encoded payload literal"),
    (re.compile(r"(AppData|Roaming|LocalAppData|\.ssh|id_rsa|id_ed25519|\.env\b|credentials)", re.I), "Potential sensitive credential/config path access"),
]

_BLOCKING_CALLS = {"input", "getpass"}

_AUTO_IMPORT_MAP: dict[str, str] = {
    "os": "import os",
    "sys": "import sys",
    "re": "import re",
    "json": "import json",
    "math": "import math",
    "time": "import time",
    "shutil": "import shutil",
    "hashlib": "import hashlib",
    "base64": "import base64",
    "csv": "import csv",
    "random": "import random",
    "io": "import io",
    "uuid": "import uuid",
    "tempfile": "import tempfile",
    "urllib": "import urllib.request",
    "requests": "import requests",
    "Path": "from pathlib import Path",
    "datetime": "from datetime import datetime",
    "timedelta": "from datetime import timedelta",
    "Any": "from typing import Any",
    "Optional": "from typing import Optional",
    "List": "from typing import List",
    "Dict": "from typing import Dict",
    "Tuple": "from typing import Tuple",
}

VALID_PERMISSIONS = {
    "system_read",
    "file_read",
    "file_write",
    "web_search",
    "python_exec",
    "app_launch",
    "clipboard",
    "screen_capture",
    "dev_tools",
}

VALID_CATEGORIES = [
    "Custom",
    "Utility",
    "Web & Research",
    "Files & Docs",
    "Desktop Control",
    "Image & Charts",
    "System & Git",
    "Database",
    "Messaging",
    "Memory & Tasks",
]


def _ensure_storage_dir() -> None:
    CUSTOM_TOOLS_DIR.mkdir(parents=True, exist_ok=True)


def _read_manifest() -> dict[str, dict[str, Any]]:
    _ensure_storage_dir()
    if not CUSTOM_TOOLS_MANIFEST.exists():
        return {}
    try:
        data = json.loads(CUSTOM_TOOLS_MANIFEST.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception as exc:
        logger.warning("Failed to read custom tools manifest: %s", exc)
    return {}


def _write_manifest(manifest: dict[str, dict[str, Any]]) -> None:
    _ensure_storage_dir()
    tmp = CUSTOM_TOOLS_MANIFEST.with_suffix(".tmp")
    tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(CUSTOM_TOOLS_MANIFEST)


def _sanitize_identifier(name: str, fallback: str = "custom_tool") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", (name or "").strip()).strip("_").lower()
    if not cleaned:
        return fallback
    if cleaned[0].isdigit():
        cleaned = f"tool_{cleaned}"
    return cleaned[:48]


def _is_langchain_tool_decorator(dec: ast.AST) -> bool:
    if isinstance(dec, ast.Name):
        return dec.id == "tool"
    if isinstance(dec, ast.Call):
        return _is_langchain_tool_decorator(dec.func)
    if isinstance(dec, ast.Attribute):
        return dec.attr == "tool"
    return False


# ---------------------------------------------------------------------------
# Stage 1: ZenoOrchid Static Safety & Structural Analysis (NO Execution)
# ---------------------------------------------------------------------------

def orchid_static_check(code: str, mode: str = "tool") -> dict[str, Any]:
    """
    Statically analyze custom tool code WITHOUT executing it.

    Returns dict with:
      - safe (bool): True iff code passes all safety checks and may be tested.
      - status (str): 'SAFE' | 'SENSITIVE' | 'DANGEROUS' | 'SYNTAX_ERROR'
      - safety_issues (list[str])
      - structural_issues (list[str])
      - suggestions (list[str])
      - candidate_functions (list[dict])
      - needs_repair (bool)
    """
    raw = (code or "").strip()
    if not raw:
        return {
            "safe": False,
            "status": "SYNTAX_ERROR",
            "safety_issues": ["No Python code was provided."],
            "structural_issues": ["Paste a Python tool function or a Python file."],
            "suggestions": ["Provide at least one Python function, e.g. `def my_tool(query: str) -> str:`."],
            "candidate_functions": [],
            "needs_repair": True,
        }

    # 1. Base AST + regex check from safety_checker
    base_status, base_reason = analyze_python_code_ast(raw)
    safety_issues: list[str] = []
    structural_issues: list[str] = []
    suggestions: list[str] = []

    if base_status == CodeSafetyStatus.DANGEROUS:
        safety_issues.append(base_reason)

    # 2. Custom tool obfuscation / credential checks
    for pattern, reason in _OBFUSCATION_PATTERNS:
        if pattern.search(raw):
            safety_issues.append(f"Static safety risk: {reason}")

    # 3. Parse AST (never execute!)
    try:
        tree = ast.parse(raw)
    except SyntaxError as exc:
        msg = f"SyntaxError at line {exc.lineno}: {exc.msg}"
        return {
            "safe": False,
            "status": "SYNTAX_ERROR",
            "safety_issues": safety_issues,
            "structural_issues": [msg],
            "suggestions": ["Fix the Python syntax error before Orchid can run a test."],
            "candidate_functions": [],
            "needs_repair": True,
        }

    # Track imported aliases so we catch `from os import system` or `import subprocess as sp`
    imported_modules: dict[str, str] = {}
    imported_symbols: dict[str, tuple[str, str]] = {}

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                mod = alias.name.split(".")[0]
                imported_modules[alias.asname or mod] = mod
                if mod in _CUSTOM_DANGEROUS_IMPORTS:
                    safety_issues.append(f"Blocked low-level system module import: '{alias.name}'")
                elif mod in _CUSTOM_SENSITIVE_IMPORTS:
                    suggestions.append(
                        f"Uses '{alias.name}'. Ensure it does not run arbitrary shell commands or exfiltrate data."
                    )
        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if mod in _CUSTOM_DANGEROUS_IMPORTS:
                safety_issues.append(f"Blocked low-level system import from '{node.module}'")
            for alias in node.names:
                imported_symbols[alias.asname or alias.name] = (mod, alias.name)
                if (mod, alias.name) in _CUSTOM_DANGEROUS_CALLS:
                    safety_issues.append(f"Blocked dangerous function import: '{mod}.{alias.name}'")

        elif isinstance(node, ast.Call):
            # Direct builtin call checks
            if isinstance(node.func, ast.Name):
                fn_name = node.func.id
                if fn_name in _CUSTOM_DANGEROUS_BUILTINS:
                    safety_issues.append(f"Blocked dynamic code execution builtin: '{fn_name}()'")
                if fn_name in _BLOCKING_CALLS:
                    structural_issues.append(
                        f"Uses blocking stdin call '{fn_name}()' which freezes ZenoThistle's GUI."
                    )
                    suggestions.append(f"Replace '{fn_name}()' with a function parameter.")
                if fn_name in imported_symbols:
                    mod, orig = imported_symbols[fn_name]
                    if (mod, orig) in _CUSTOM_DANGEROUS_CALLS:
                        safety_issues.append(f"Blocked dangerous call: '{mod}.{orig}()'")

            # Attribute call checks e.g. os.system(...), subprocess.run(..., shell=True)
            elif isinstance(node.func, ast.Attribute):
                attr = node.func.attr
                base_id = node.func.value.id if isinstance(node.func.value, ast.Name) else ""
                resolved_mod = imported_modules.get(base_id, base_id)
                if (resolved_mod, attr) in _CUSTOM_DANGEROUS_CALLS:
                    safety_issues.append(f"Blocked dangerous call: '{resolved_mod}.{attr}()'")
                if resolved_mod == "subprocess" and attr in ("run", "call", "check_output", "check_call"):
                    for kw in node.keywords:
                        if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                            safety_issues.append("Blocked 'subprocess' call with shell=True (command injection risk).")
                if attr in ("rmtree", "remove", "unlink") and resolved_mod in ("os", "shutil", ""):
                    suggestions.append(
                        f"Calls '{attr}()' — Orchid recommends scoping file operations to the active workspace."
                    )

    # Check top-level side effects (e.g. network/file/print calls outside functions without __main__ guard)
    top_level_funcs: list[ast.FunctionDef] = []
    has_top_level_statements = False
    has_langchain_import = any(
        (isinstance(n, ast.ImportFrom) and "langchain" in (n.module or ""))
        or (isinstance(n, ast.Import) and any("langchain" in a.name for a in n.names))
        for n in tree.body
    )

    for stmt in tree.body:
        if isinstance(stmt, ast.FunctionDef):
            if not stmt.name.startswith("_"):
                top_level_funcs.append(stmt)
        elif isinstance(stmt, ast.AsyncFunctionDef):
            structural_issues.append(
                f"Function '{stmt.name}' is async (`async def`). ZenoThistle tools must be synchronous `def` functions."
            )
            suggestions.append(f"Convert `async def {stmt.name}` to synchronous `def {stmt.name}`.")
        elif isinstance(stmt, (ast.Import, ast.ImportFrom, ast.Assign, ast.AnnAssign, ast.ClassDef, ast.Expr)):
            # Docstring Expr(Constant(str)) is fine
            if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                continue
            if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
                has_top_level_statements = True
        elif isinstance(stmt, ast.If):
            # if __name__ == "__main__": is fine
            pass
        else:
            has_top_level_statements = True

    if has_langchain_import:
        suggestions.append(
            "Detected LangChain import. ZenoThistle runs tools natively without requiring LangChain/ZAI."
        )

    candidate_functions: list[dict[str, Any]] = []
    for fn in top_level_funcs:
        has_doc = bool(ast.get_docstring(fn))
        params_info: list[dict[str, Any]] = []
        missing_hints: list[str] = []
        has_varargs = bool(fn.args.vararg or fn.args.kwarg)

        all_args = list(fn.args.posonlyargs) + list(fn.args.args) + list(fn.args.kwonlyargs)
        defaults_offset = len(all_args) - len(fn.args.defaults)
        for idx, arg in enumerate(all_args):
            if arg.arg in ("self", "cls"):
                continue
            ann = ast.unparse(arg.annotation) if arg.annotation is not None else None
            if ann is None:
                missing_hints.append(arg.arg)
            has_default = idx >= defaults_offset and idx - defaults_offset < len(fn.args.defaults)
            params_info.append({
                "name": arg.arg,
                "type": ann or "Any",
                "required": not has_default,
            })

        if not has_doc:
            structural_issues.append(
                f"Function '{fn.name}' is missing a docstring (ZenoThistle & AI models use the docstring to know when to call it)."
            )
            suggestions.append(f"Add a clear docstring to '{fn.name}'.")
        if missing_hints:
            structural_issues.append(
                f"Function '{fn.name}' is missing type annotations on: {', '.join(missing_hints)}."
            )
            suggestions.append(f"Add Python type hints (e.g. `: str`, `: int`) to '{fn.name}' parameters.")
        if has_varargs:
            structural_issues.append(
                f"Function '{fn.name}' uses *args/**kwargs; AI tool schemas need explicit named parameters."
            )
            suggestions.append(f"Replace *args/**kwargs in '{fn.name}' with explicit typed parameters.")

        for dec in fn.decorator_list:
            if _is_langchain_tool_decorator(dec):
                structural_issues.append(
                    f"Function '{fn.name}' uses a `@tool` decorator; ZenoThistle prefers plain typed Python functions."
                )
                suggestions.append(f"Remove the `@tool` decorator from '{fn.name}' so it works natively in ZenoThistle.")

        candidate_functions.append({
            "name": fn.name,
            "docstring": ast.get_docstring(fn) or "",
            "parameters": params_info,
            "return_type": ast.unparse(fn.returns) if fn.returns is not None else None,
        })

    if not candidate_functions:
        if has_top_level_statements or mode == "tool":
            structural_issues.append(
                "No top-level public `def` function found. ZenoThistle needs at least one `def tool_name(...)` function."
            )
            suggestions.append("Wrap your logic in a `def my_tool(...) -> str:` function with type hints and a docstring.")

    is_safe = len(safety_issues) == 0 and base_status != CodeSafetyStatus.DANGEROUS
    status = CodeSafetyStatus.DANGEROUS if not is_safe else (
        CodeSafetyStatus.SENSITIVE if base_status == CodeSafetyStatus.SENSITIVE else CodeSafetyStatus.SAFE
    )
    needs_repair = (not is_safe) or len(structural_issues) > 0

    return {
        "safe": is_safe,
        "status": status,
        "safety_issues": safety_issues,
        "structural_issues": structural_issues,
        "suggestions": list(dict.fromkeys(suggestions)),
        "candidate_functions": candidate_functions,
        "needs_repair": needs_repair,
    }


# ---------------------------------------------------------------------------
# Stage 2: Isolated Subprocess Smoke Test (ONLY called when Stage 1 is safe)
# ---------------------------------------------------------------------------

def _build_sample_value_expr(type_str: str) -> Any:
    t = (type_str or "").lower()
    if "int" in t:
        return 1
    if "float" in t:
        return 1.0
    if "bool" in t:
        return True
    if "list" in t:
        return ["sample"]
    if "dict" in t:
        return {"key": "value"}
    return "test"


def _split_tool_code_into_modules(code: str) -> list[tuple[str, str]]:
    """
    Split a large multi-tool Python file into individual standalone tool modules,
    preserving shared imports, constants, and private helper functions in each module.
    Returns [(tool_name, module_code), ...].
    """
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []

    shared_segments: list[str] = []
    public_funcs: list[tuple[str, str]] = []
    lines = code.splitlines(keepends=True)

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            seg = ast.get_source_segment(code, node)
            if not seg and hasattr(node, "lineno") and hasattr(node, "end_lineno"):
                seg = "".join(lines[node.lineno - 1 : node.end_lineno])
            if seg:
                public_funcs.append((node.name, seg))
            continue

        # Skip trailing tool-list assignments like `extra_file_tools = [read_document, ...]`
        if isinstance(node, ast.Assign):
            is_tool_list = any(
                isinstance(t, ast.Name) and "tools" in t.id.lower()
                for t in node.targets
            ) and isinstance(node.value, (ast.List, ast.Tuple))
            if is_tool_list:
                continue

        seg = ast.get_source_segment(code, node)
        if not seg and hasattr(node, "lineno") and hasattr(node, "end_lineno"):
            seg = "".join(lines[node.lineno - 1 : node.end_lineno])
        if seg:
            shared_segments.append(seg)

    if len(public_funcs) <= 1:
        return []

    preamble = "\n\n".join(shared_segments).strip()
    modules: list[tuple[str, str]] = []
    for name, fn_src in public_funcs:
        mod_src = f"{preamble}\n\n\n{fn_src}\n" if preamble else f"{fn_src}\n"
        modules.append((name, mod_src))
    return modules


def run_isolated_tool_test(
    code: str,
    target_tool_name: str = "",
    test_args: Optional[dict[str, Any]] = None,
    timeout_seconds: Optional[int] = None,
) -> dict[str, Any]:
    """
    Execute the custom tool code in an isolated subprocess to verify:
    - Imports succeed
    - Function(s) load cleanly
    - Calling the function(s) with sample/provided args succeeds without crashing

    For large multi-tool files (when no single target_tool_name is given), separates
    each tool into its own module, tests them concurrently using threads, and
    aggregates all verification results.
    """
    effective_timeout = max(PYTHON_EXEC_TIMEOUT_SECONDS, int(timeout_seconds or 60))

    if not target_tool_name:
        split_modules = _split_tool_code_into_modules(code)
        if len(split_modules) > 1:
            from concurrent.futures import ThreadPoolExecutor

            def _run_one(item: tuple[str, str]) -> tuple[str, dict[str, Any]]:
                t_name, t_code = item
                return t_name, run_isolated_tool_test(
                    t_code,
                    target_tool_name=t_name,
                    test_args=test_args,
                    timeout_seconds=effective_timeout,
                )

            all_results: list[dict[str, Any]] = []
            stdout_parts: list[str] = []
            stderr_parts: list[str] = []
            all_ok = True
            first_error = ""

            workers = min(4, len(split_modules))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for t_name, sub_res in pool.map(_run_one, split_modules):
                    if not sub_res.get("ok"):
                        all_ok = False
                        if not first_error and sub_res.get("error"):
                            first_error = f"{t_name}: {sub_res['error']}"
                    sub_items = sub_res.get("results") or []
                    if sub_items:
                        all_results.extend(sub_items)
                    elif not sub_res.get("ok"):
                        all_results.append({
                            "name": t_name,
                            "ok": False,
                            "error": sub_res.get("error") or "Module verification failed.",
                        })
                    if sub_res.get("stdout"):
                        stdout_parts.append(f"[{t_name}] {sub_res['stdout']}")
                    if sub_res.get("stderr"):
                        stderr_parts.append(f"[{t_name}] {sub_res['stderr']}")

            out: dict[str, Any] = {
                "ok": all_ok,
                "stage": "modular_threaded_execution",
                "modules_tested": len(split_modules),
                "results": all_results,
                "stdout": "\n".join(stdout_parts)[:1500],
                "stderr": "\n".join(stderr_parts)[:1500],
            }
            if first_error:
                out["error"] = first_error
            return out

    runner_script = textwrap.dedent(
        """
        import inspect
        import json
        import sys
        import traceback

        module_path = sys.argv[1]
        target_name = sys.argv[2]
        user_args = json.loads(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else {}

        import importlib.util
        spec = importlib.util.spec_from_file_location("custom_tool_probe", module_path)
        if spec is None or spec.loader is None:
            print(json.dumps({"ok": False, "error": "Could not load Python module spec."}))
            sys.exit(0)

        mod = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(mod)
        except Exception as exc:
            print(json.dumps({
                "ok": False,
                "stage": "import",
                "error": f"{type(exc).__name__}: {exc}",
                "traceback": traceback.format_exc(),
            }))
            sys.exit(0)

        # Discover public functions (including unwrapped LangChain tools if any)
        funcs = {}
        for name, obj in vars(mod).items():
            if name.startswith("_"):
                continue
            if inspect.isfunction(obj) and obj.__module__ == mod.__name__:
                funcs[name] = obj
            elif hasattr(obj, "func") and callable(getattr(obj, "func", None)):
                funcs[name] = obj.func

        if not funcs:
            print(json.dumps({
                "ok": False,
                "stage": "discovery",
                "error": "No public top-level tool functions found in the module.",
            }))
            sys.exit(0)

        if target_name and target_name in funcs:
            to_test = {target_name: funcs[target_name]}
        else:
            to_test = funcs

        def sample_for_param(param):
            if param.default is not inspect.Parameter.empty:
                return param.default
            ann = str(param.annotation).lower() if param.annotation is not inspect.Parameter.empty else ""
            if "int" in ann:
                return 1
            if "float" in ann:
                return 1.0
            if "bool" in ann:
                return True
            if "list" in ann:
                return ["sample"]
            if "dict" in ann:
                return {"sample": "value"}
            return "test"

        results = []
        all_ok = True
        for name, fn in to_test.items():
            sig = inspect.signature(fn)
            call_kwargs = {}
            for p_name, param in sig.parameters.items():
                if param.kind in (inspect.Parameter.VAR_POSITIONAL, inspect.Parameter.VAR_KEYWORD):
                    continue
                if p_name in user_args:
                    call_kwargs[p_name] = user_args[p_name]
                else:
                    call_kwargs[p_name] = sample_for_param(param)
            try:
                res = fn(**call_kwargs)
                try:
                    json.dumps(res, default=str)
                    serializable = True
                except Exception:
                    serializable = False
                results.append({
                    "name": name,
                    "ok": True,
                    "args_used": call_kwargs,
                    "return_preview": str(res)[:500],
                    "serializable": serializable,
                })
            except Exception as exc:
                all_ok = False
                results.append({
                    "name": name,
                    "ok": False,
                    "args_used": call_kwargs,
                    "error": f"{type(exc).__name__}: {exc}",
                    "traceback": traceback.format_exc(),
                })

        print(json.dumps({"ok": all_ok, "stage": "execution", "results": results}, default=str))
        """
    ).strip()

    tool_file = None
    probe_file = None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False, encoding="utf-8") as tf:
            tool_file = tf.name
            tf.write(code)
        with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False, encoding="utf-8") as pf:
            probe_file = pf.name
            pf.write(runner_script)

        args_json = json.dumps(test_args or {})
        proc = run_text(
            [sys.executable, probe_file, tool_file, target_tool_name or "", args_json],
            capture_output=True,
            timeout=effective_timeout,
            shell=False,
            **get_windows_subprocess_kwargs(),
        )

        stdout_text = (proc.stdout or "").strip()
        stderr_text = (proc.stderr or "").strip()

        # Parse JSON from last line of stdout (in case tool printed something before)
        parsed = None
        for line in reversed(stdout_text.splitlines()):
            line = line.strip()
            if line.startswith("{") and line.endswith("}"):
                try:
                    parsed = json.loads(line)
                    break
                except Exception:
                    pass

        if parsed is None:
            return {
                "ok": False,
                "stage": "process",
                "error": stderr_text or stdout_text or f"Test process exited with code {proc.returncode}",
                "stdout": stdout_text[:1500],
                "stderr": stderr_text[:1500],
                "results": [],
            }

        parsed["stdout"] = stdout_text[:1500]
        parsed["stderr"] = stderr_text[:1500]
        return parsed

    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "stage": "timeout",
            "error": f"Tool test timed out (exceeded {effective_timeout}s). Avoid infinite loops or blocking calls.",
            "stdout": "",
            "stderr": "",
            "results": [],
        }
    except Exception as exc:
        return {
            "ok": False,
            "stage": "runner",
            "error": f"Could not run isolated test: {exc}",
            "stdout": "",
            "stderr": "",
            "results": [],
        }
    finally:
        for p in (tool_file, probe_file):
            if p and os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


# ---------------------------------------------------------------------------
# Stage 3: ZenoOrchid Diagnosis, Auto-Import Fix & Similarity Check
# ---------------------------------------------------------------------------

def _find_missing_imports(tree: ast.AST) -> list[str]:
    """Detect undefined common module/symbol names that can be auto-imported."""
    import builtins

    defined: set[str] = set(dir(builtins))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                defined.add(alias.asname or alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                defined.add(alias.asname or alias.name)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            defined.add(node.name)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for arg in list(node.args.posonlyargs) + list(node.args.args) + list(node.args.kwonlyargs):
                    defined.add(arg.arg)
                if node.args.vararg:
                    defined.add(node.args.vararg.arg)
                if node.args.kwarg:
                    defined.add(node.args.kwarg.arg)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            defined.add(node.id)
        elif isinstance(node, ast.ExceptHandler) and node.name:
            defined.add(node.name)
        elif isinstance(node, ast.alias):
            defined.add(node.asname or node.name.split(".")[0])

    missing: list[str] = []
    seen: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
            if node.id not in defined and node.id in _AUTO_IMPORT_MAP and node.id not in seen:
                seen.add(node.id)
                missing.append(_AUTO_IMPORT_MAP[node.id])
    return missing


def _inject_missing_imports(code: str, import_lines: list[str]) -> str:
    """Insert missing import lines cleanly after module docstring / __future__ imports."""
    if not import_lines:
        return code
    lines = code.splitlines()
    insert_idx = 0
    # Skip leading blank/comment lines
    while insert_idx < len(lines) and (not lines[insert_idx].strip() or lines[insert_idx].strip().startswith("#")):
        insert_idx += 1
    # Skip module docstring if present
    if insert_idx < len(lines) and lines[insert_idx].strip().startswith(('"""', "'''")):
        quote = '"""' if lines[insert_idx].strip().startswith('"""') else "'''"
        if lines[insert_idx].strip().count(quote) >= 2 and len(lines[insert_idx].strip()) > 3:
            insert_idx += 1
        else:
            insert_idx += 1
            while insert_idx < len(lines) and quote not in lines[insert_idx]:
                insert_idx += 1
            if insert_idx < len(lines):
                insert_idx += 1
    # Skip `from __future__` lines
    while insert_idx < len(lines) and lines[insert_idx].strip().startswith("from __future__"):
        insert_idx += 1

    new_lines = lines[:insert_idx] + import_lines + ([""] if insert_idx < len(lines) and lines[insert_idx].strip() else []) + lines[insert_idx:]
    return "\n".join(new_lines)


def _auto_classify_tool(code: str, candidate_functions: list[dict[str, Any]]) -> tuple[str, str]:
    """
    Automatically classify a custom tool into the most fitting ZenoThistle area
    and permission category based on function names, docstrings, and imports.
    """
    text = " ".join(
        [code]
        + [str(f.get("name") or "") for f in candidate_functions]
        + [str(f.get("docstring") or "") for f in candidate_functions]
    ).lower()

    rules: list[tuple[tuple[str, ...], str, str]] = [
        (("download", "http", "https", "url", "requests", "urllib", "scrape", "fetch", "api", "webhook", "rss", "search"), "Web & Research", "web_search"),
        (("sql", "sqlite", "database", "query", "table", "schema", "postgres"), "Database", "system_read"),
        (("email", "smtp", "imap", "slack", "discord", "telegram", "notify", "message"), "Messaging", "web_search"),
        (("image", "pillow", "pil", "matplotlib", "chart", "plot", "qrcode", "png", "jpg", "resize"), "Image & Charts", "file_write"),
        (("screenshot", "clipboard", "window", "mouse", "keyboard", "hotkey", "pyautogui", "app"), "Desktop Control", "app_launch"),
        (("git", "commit", "diff", "shell", "process", "lint", "pytest", "cpu", "disk", "network"), "System & Git", "system_read"),
        (("memory", "remember", "recall", "todo", "task", "note", "checklist"), "Memory & Tasks", "file_write"),
        (("write", "save", "append", "create_folder", "move", "rename", "pdf", "docx", "xlsx", "csv", "zip", "file", "folder", "path"), "Files & Docs", "file_write"),
    ]
    for keywords, cat, perm in rules:
        if any(kw in text for kw in keywords):
            return cat, perm
    return "Utility", "system_read"


def _suggest_distinct_name(fn_name: str, existing_names: set[str]) -> str:
    """Propose a clearer, non-colliding tool name when very similar to an existing tool."""
    if fn_name.endswith("files"):
        candidate = fn_name.replace("files", "multiple_files")
    elif fn_name.endswith("s") and fn_name[:-1] in existing_names:
        candidate = f"batch_{fn_name}"
    else:
        candidate = f"custom_{fn_name}"
    if candidate not in existing_names:
        return candidate
    return f"custom_{fn_name}"


def _find_similar_existing_tools(candidate_functions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Check ZenoThistle's existing tool catalog for exact or similar tool names/capabilities.
    Distinguishes capability differences (e.g. plural/batch vs single-item) and suggests
    a clearer name if very similar.
    """
    try:
        from zeno.tools.router import get_tool_catalog_metadata
        catalog = get_tool_catalog_metadata()
    except Exception:
        return []

    existing_names = {str(item.get("name") or "").lower() for item in catalog}
    matches: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()
    for fn in candidate_functions:
        fn_name = str(fn.get("name") or "").lower()
        if not fn_name:
            continue
        fn_params = [str(p.get("name") or "").lower() for p in fn.get("parameters", [])]
        fn_types = [str(p.get("type") or "").lower() for p in fn.get("parameters", [])]
        is_plural_batch = (
            fn_name.endswith("s")
            or any("list" in t for t in fn_types)
            or any(p.endswith("s") or "batch" in p or "multi" in p for p in fn_params)
        )
        fn_tokens = {t for t in fn_name.split("_") if len(t) >= 3}

        for item in catalog:
            existing = str(item.get("name") or "")
            existing_l = existing.lower()
            if existing_l == fn_name and item.get("source") == "custom":
                continue
            is_exact = existing_l == fn_name
            existing_tokens = {t for t in existing_l.split("_") if len(t) >= 3}
            is_similar = (
                is_exact
                or (len(fn_name) >= 5 and (fn_name in existing_l or existing_l in fn_name))
                or (len(fn_tokens & existing_tokens) >= 2)
                or (len(fn_tokens) == 1 and fn_tokens == existing_tokens)
            )
            if is_similar and (fn_name, existing) not in seen_pairs:
                seen_pairs.add((fn_name, existing))
                different_cap = (not is_exact) and is_plural_batch and not existing_l.endswith("s")
                suggested = _suggest_distinct_name(fn_name, existing_names) if (is_exact or abs(len(fn_name) - len(existing_l)) <= 2) else ""
                matches.append({
                    "submitted": fn_name,
                    "existing": existing,
                    "source": str(item.get("source") or "zeno"),
                    "description": str(item.get("description") or ""),
                    "exact": "true" if is_exact else "false",
                    "differentCapability": different_cap,
                    "suggestedName": suggested,
                })
    return matches[:5]


def _deterministic_repair_code(code: str, static_info: dict[str, Any], preferred_name: str = "") -> str:
    """
    Deterministic AST-based adapter that auto-adds missing imports and makes Python
    code safer and structurally compatible with ZenoThistle even offline.
    """
    raw = (code or "").strip()
    try:
        tree = ast.parse(raw)
    except SyntaxError:
        return raw

    missing_imports = _find_missing_imports(tree)

    # Remove langchain @tool decorators & imports if present
    new_body: list[ast.stmt] = []
    has_func = False

    for stmt in tree.body:
        if isinstance(stmt, ast.ImportFrom) and "langchain" in (stmt.module or ""):
            continue
        if isinstance(stmt, ast.Import) and any("langchain" in a.name for a in stmt.names):
            continue
        if isinstance(stmt, ast.FunctionDef):
            has_func = True
            stmt.decorator_list = [
                d for d in stmt.decorator_list if not _is_langchain_tool_decorator(d)
            ]
            # Add missing parameter type annotations
            for arg in list(stmt.args.posonlyargs) + list(stmt.args.args) + list(stmt.args.kwonlyargs):
                if arg.arg not in ("self", "cls") and arg.annotation is None:
                    arg.annotation = ast.Name(id="str", ctx=ast.Load())
            if stmt.returns is None:
                stmt.returns = ast.Name(id="str", ctx=ast.Load())
            # Add missing docstring
            if not ast.get_docstring(stmt):
                doc_node = ast.Expr(
                    value=ast.Constant(value=f"Execute {stmt.name} custom tool.")
                )
                stmt.body.insert(0, doc_node)
        new_body.append(stmt)

    if not has_func:
        # Wrap standalone script into a clean ZenoThistle tool function
        fn_name = _sanitize_identifier(preferred_name, "custom_script_tool")
        indented = textwrap.indent(raw, "    ")
        wrapped = textwrap.dedent(
            f'''def {fn_name}(input_text: str = "") -> str:
    """Execute {fn_name} custom tool."""
{indented}
    return "Done"
'''
        )
        return _inject_missing_imports(wrapped, missing_imports)

    tree.body = new_body
    ast.fix_missing_locations(tree)
    try:
        unparsed = ast.unparse(tree)
        return _inject_missing_imports(unparsed, missing_imports)
    except Exception:
        return _inject_missing_imports(raw, missing_imports)


def _ai_orchid_review_and_fix(
    code: str,
    static_info: dict[str, Any],
    test_result: Optional[dict[str, Any]],
    api_key: str = "",
    model: str = "",
) -> Optional[dict[str, Any]]:
    """
    Ask ZenoOrchid (Gemini) to review the code, explain what needs to change for
    ZenoThistle compatibility/safety, and provide safer + corrected Python code.
    Returns None if no API key is configured or the call fails.
    """
    load_env_cached()
    target_key = (api_key or os.getenv("GEMINI_API_KEY", "")).strip()
    if not target_key:
        return None

    target_model = (model or os.getenv("ZENO_DEFAULT_MODEL", DEFAULT_MODEL)).strip()
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=target_key)
        prompt = (
            "You are ZenoOrchid, the security & architecture guardian for ZenoThistle.\n"
            "A user wants to add a custom Python tool to ZenoThistle.\n\n"
            "ZenoThistle tool requirements:\n"
            "1. Synchronous top-level Python `def` function(s) (no `async def`, no blocking `input()`).\n"
            "2. Clear docstring and explicit Python type annotations on all parameters and return type.\n"
            "3. No *args/**kwargs in the tool signature.\n"
            "4. Must NOT depend on ZAI/LangChain (`@tool` decorator not needed; pure Python functions work everywhere).\n"
            "5. Must be safe: no `os.system`, `subprocess(..., shell=True)`, `eval`/`exec`, `ctypes`, `winreg`, or reading `.env`/SSH keys.\n"
            "6. Return JSON-serializable values (str, dict, list, int, float, bool).\n\n"
            f"STATIC SAFETY & STRUCTURE REPORT:\n{json.dumps(static_info, indent=2)}\n\n"
            f"ISOLATED TEST REPORT:\n{json.dumps(test_result, indent=2) if test_result else 'Not executed (blocked by static safety check).'}\n\n"
            f"USER SUBMITTED CODE:\n```python\n{code}\n```\n\n"
            "Respond ONLY with a JSON object containing:\n"
            '- "explanation": clear, friendly explanation to the user of what is unsafe or structurally wrong and what needs to change for ZenoThistle.\n'
            '- "changes": array of short bullet strings summarizing the changes made.\n'
            '- "fixed_code": complete, runnable, safe, ZenoThistle-compatible Python code (no markdown fences).\n'
        )
        resp = client.models.generate_content(
            model=target_model,
            contents=prompt,
            config=types.GenerateContentConfig(
                max_output_tokens=2048,
                temperature=0.15,
                response_mime_type="application/json",
            ),
        )
        text = (resp.text or "").strip()
        data = json.loads(text)
        if isinstance(data, dict) and isinstance(data.get("fixed_code"), str):
            return {
                "explanation": str(data.get("explanation") or "").strip(),
                "changes": [str(c) for c in (data.get("changes") or []) if c],
                "fixed_code": data["fixed_code"].strip(),
            }
    except Exception as exc:
        logger.debug("Orchid AI review fallback: %s", exc)
    return None


def _rename_function_in_code(code: str, old_name: str, new_name: str) -> str:
    """Safely rename a top-level function definition in Python code using AST."""
    if not old_name or not new_name or old_name == new_name:
        return code
    try:
        tree = ast.parse(code)
        changed = False
        for stmt in tree.body:
            if isinstance(stmt, ast.FunctionDef) and stmt.name == old_name:
                stmt.name = new_name
                changed = True
        if changed:
            ast.fix_missing_locations(tree)
            return ast.unparse(tree)
    except Exception:
        pass
    return code


def orchid_verify_and_test_custom_tool(
    code: str,
    mode: str = "tool",
    tool_name: str = "",
    category: str = "Custom",
    permission: str = "system_read",
    test_args: Optional[dict[str, Any]] = None,
    api_key: str = "",
    model: str = "",
) -> dict[str, Any]:
    """
    Full ZenoOrchid + ZenoGladiolus verification pipeline:
    1. ZenoOrchid Static Safety Check (NO execution).
    2. ZenoOrchid checks for similar/existing tools in ZenoThistle & auto-fixes
       missing imports / structural issues BEFORE testing.
    3. If and only if safe -> ZenoGladiolus runs isolated subprocess test.
    4. If safety, structural, or runtime issues remain -> ZenoOrchid explains what
       to change and presents safer/corrected code. Trusted safe tools with
       timeouts or external deps can still be added via Skip Test.
    """
    static_info = orchid_static_check(code, mode=mode)
    test_result: Optional[dict[str, Any]] = None
    ran_test = False
    pre_fixed_changes: list[str] = []
    prepared_code = (code or "").strip()

    # Check if ZenoThistle already has a similar/matching tool
    similar_tools = _find_similar_existing_tools(static_info.get("candidate_functions", []))

    # Step 1b: If safe, ZenoOrchid auto-fixes missing imports & structure BEFORE Gladiolus tests
    if static_info["safe"] and static_info["status"] != "SYNTAX_ERROR":
        try:
            tree = ast.parse(prepared_code)
            missing_imports = _find_missing_imports(tree)
            if missing_imports:
                prepared_code = _inject_missing_imports(prepared_code, missing_imports)
                pre_fixed_changes.append(
                    f"ZenoOrchid auto-added missing imports before testing: {', '.join(missing_imports)}"
                )
        except SyntaxError:
            pass

        if static_info["structural_issues"]:
            repaired = _deterministic_repair_code(prepared_code, static_info, preferred_name=tool_name)
            if repaired != prepared_code:
                prepared_code = repaired
                pre_fixed_changes.append(
                    "ZenoOrchid auto-adapted function structure (type hints / docstring / @tool cleanup) before testing."
                )

    # Step 2: Run ZenoGladiolus test IF AND ONLY IF ZenoOrchid static safety check passed
    if static_info["safe"] and static_info["status"] != "SYNTAX_ERROR":
        ran_test = True
        test_result = run_isolated_tool_test(
            prepared_code,
            target_tool_name=tool_name,
            test_args=test_args,
        )
        test_result["tester"] = "ZenoGladiolus"

    test_ok = bool(test_result and test_result.get("ok"))
    has_issues = (
        (not static_info["safe"])
        or bool(static_info["structural_issues"])
        or bool(pre_fixed_changes)
        or (not test_ok)
    )

    # Step 3: Build Orchid reply & safer/corrected code if needed
    fixed_code = prepared_code
    fixed_verified = static_info["safe"] and test_ok
    fixed_test_result: Optional[dict[str, Any]] = None
    orchid_changes: list[str] = list(pre_fixed_changes)
    orchid_message = ""

    similarity_note = ""
    if similar_tools:
        sim_parts: list[str] = []
        for s in similar_tools:
            if s.get("differentCapability"):
                extra = (
                    f"'{s['submitted']}' differs from existing '{s['existing']}' "
                    f"(supports multiple/batch inputs). "
                )
                if s.get("suggestedName"):
                    extra += f"Orchid suggests naming it '{s['suggestedName']}' for clarity, or you can keep '{s['submitted']}'."
                sim_parts.append(extra)
            else:
                sim_parts.append(
                    f"Similar tool '{s['existing']}' ({s['source']}: {s['description'][:80]})"
                    + (f" — suggested distinct name: '{s['suggestedName']}'." if s.get("suggestedName") else ".")
                )
        similarity_note = "Existing ZenoThistle tool comparison: " + " ".join(sim_parts)

    if has_issues:
        # Only invoke AI repair if static safety failed OR Gladiolus test still failed after pre-fix
        need_ai_or_diag = (not static_info["safe"]) or (not test_ok)
        ai_fix = (
            _ai_orchid_review_and_fix(
                code=prepared_code,
                static_info=static_info,
                test_result=test_result,
                api_key=api_key,
                model=model,
            )
            if need_ai_or_diag
            else None
        )

        if ai_fix and ai_fix.get("fixed_code"):
            candidate = ai_fix["fixed_code"]
            orchid_message = ai_fix.get("explanation") or ""
            orchid_changes.extend(ai_fix.get("changes") or [])

            # Verify AI's proposed candidate (Static safety FIRST, then Gladiolus test)
            fixed_static = orchid_static_check(candidate, mode=mode)
            if fixed_static["safe"] and fixed_static["status"] != "SYNTAX_ERROR":
                fixed_test_result = run_isolated_tool_test(candidate, target_tool_name=tool_name, test_args=test_args)
                fixed_test_result["tester"] = "ZenoGladiolus"
                if fixed_test_result.get("ok"):
                    fixed_code = candidate
                    fixed_verified = True
                else:
                    fixed_code = candidate
                    fixed_verified = False
            else:
                fixed_verified = False
        else:
            parts: list[str] = []
            if static_info["safety_issues"]:
                parts.append(
                    "ZenoOrchid blocked execution because of safety risks: "
                    + "; ".join(static_info["safety_issues"])
                )
            if pre_fixed_changes:
                parts.append(
                    "ZenoOrchid automatically fixed imports/structure before ZenoGladiolus ran the test."
                )
            elif static_info["structural_issues"]:
                parts.append(
                    "Structural adjustments for ZenoThistle: "
                    + "; ".join(static_info["structural_issues"])
                )
            if test_result and not test_result.get("ok"):
                err_detail = test_result.get("error") or ""
                if not err_detail and test_result.get("results"):
                    err_detail = "; ".join(
                        f"{r['name']}: {r.get('error', 'failed')}"
                        for r in test_result["results"]
                        if not r.get("ok")
                    )
                if test_result.get("stage") == "timeout":
                    parts.append(
                        f"ZenoGladiolus test timed out ({err_detail}). "
                        "This is common for network/download/long-running tools when tested with dummy args. "
                        "If you trust this tool, you can click 'Skip Test & Add Tool'."
                    )
                else:
                    parts.append(f"ZenoGladiolus test encountered an error: {err_detail}")
            if static_info["suggestions"]:
                orchid_changes.extend(
                    s for s in static_info["suggestions"] if s not in orchid_changes
                )
            orchid_message = "\n\n".join(parts) or "ZenoOrchid prepared the code for ZenoThistle."
    else:
        orchid_message = (
            "ZenoOrchid confirmed your code is safe and structurally valid, and ZenoGladiolus "
            "verified it in an isolated test."
        )

    if similarity_note:
        orchid_message = f"{similarity_note}\n\n{orchid_message}" if orchid_message else similarity_note

    # Auto-classify into the fitting ZenoThistle area if category is Auto/Custom
    final_static = orchid_static_check(fixed_code if fixed_verified else prepared_code, mode=mode)
    detected_tools = final_static.get("candidate_functions", [])
    auto_cat, auto_perm = _auto_classify_tool(
        fixed_code if fixed_verified else prepared_code,
        detected_tools,
    )
    resolved_category = auto_cat if category in ("", "Auto", "Custom") else (
        category if category in VALID_CATEGORIES else auto_cat
    )
    resolved_permission = auto_perm if permission in ("", "Auto") else (
        permission if permission in VALID_PERMISSIONS else auto_perm
    )

    was_refactored = (fixed_code.strip() != (code or "").strip())
    if was_refactored:
        refactor_banner = (
            "ZenoOrchid refactored your code so it works cleanly with ZenoThistle "
            f"(classified under '{resolved_category}' with 'Custom' tag)."
        )
        orchid_message = f"{refactor_banner}\n\n{orchid_message}" if orchid_message else refactor_banner

    can_skip_test = bool(
        static_info["safe"]
        and static_info["status"] != "SYNTAX_ERROR"
        and len(detected_tools) > 0
    )

    # Build refinedCode if Orchid suggested a distinct name or refactorings
    refined_code = fixed_code
    refined_tools = list(detected_tools)
    has_suggestion = bool(was_refactored or orchid_changes or any(s.get("suggestedName") for s in similar_tools))
    for s in similar_tools:
        sug = s.get("suggestedName")
        sub = s.get("submitted")
        if sug and sub:
            renamed = _rename_function_in_code(refined_code, sub, sug)
            if renamed != refined_code:
                refined_code = renamed
                refined_tools = [
                    {**t, "name": sug} if t.get("name") == sub else t
                    for t in refined_tools
                ]
                break

    return {
        "ok": True,
        "safe": static_info["safe"],
        "ranTest": ran_test,
        "testPassed": test_ok,
        "readyToAdd": fixed_verified and len(detected_tools) > 0,
        "canSkipTest": can_skip_test,
        "hasIssues": has_issues,
        "hasSuggestion": has_suggestion,
        "refactored": was_refactored,
        "status": static_info["status"],
        "safetyIssues": static_info["safety_issues"],
        "structuralIssues": static_info["structural_issues"],
        "similarTools": similar_tools,
        "orchidMessage": orchid_message,
        "orchidChanges": orchid_changes,
        "originalCode": code,
        "correctedCode": fixed_code,
        "refinedCode": refined_code,
        "refinedTools": refined_tools,
        "detectedTools": detected_tools,
        "testResult": test_result,
        "fixedTestResult": fixed_test_result,
        "category": resolved_category,
        "permission": resolved_permission,
    }


# ---------------------------------------------------------------------------
# Stage 4: Dynamic Loading & Persistent Registration into ZenoThistle
# ---------------------------------------------------------------------------

_LOADED_CUSTOM_CALLABLES: dict[str, Callable[..., Any]] = {}
_LOADED_CUSTOM_CATEGORIES: dict[str, str] = {}
_LOADED_CUSTOM_META: dict[str, dict[str, Any]] = {}


def _load_module_from_file(module_name: str, file_path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(module_name, str(file_path))
    if spec is None or spec.loader is None:
        raise ImportError(f"Could not create module spec for {file_path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = mod
    spec.loader.exec_module(mod)
    return mod


def load_custom_tools() -> dict[str, Callable[..., Any]]:
    """Load all persisted custom tools from USER_DATA_DIR/custom_tools/."""
    _LOADED_CUSTOM_CALLABLES.clear()
    _LOADED_CUSTOM_CATEGORIES.clear()
    _LOADED_CUSTOM_META.clear()

    manifest = _read_manifest()
    for tool_name, entry in manifest.items():
        if not isinstance(entry, dict):
            continue
        file_rel = entry.get("file")
        if not file_rel:
            continue
        file_path = CUSTOM_TOOLS_DIR / file_rel
        if not file_path.exists():
            continue

        # Always re-run static safety check before loading persisted code
        try:
            source_code = file_path.read_text(encoding="utf-8")
            static_info = orchid_static_check(source_code, mode="file")
            if not static_info["safe"]:
                logger.warning("Skipping unsafe custom tool module '%s'", file_rel)
                continue

            mod_name = f"zeno_custom_tool_{_sanitize_identifier(file_path.stem)}"
            mod = _load_module_from_file(mod_name, file_path)
            fn_name = entry.get("function_name") or tool_name
            fn = getattr(mod, fn_name, None)
            if fn is None:
                continue
            if hasattr(fn, "func") and callable(getattr(fn, "func", None)):
                fn = fn.func
            if not callable(fn):
                continue

            _LOADED_CUSTOM_CALLABLES[tool_name] = fn
            _LOADED_CUSTOM_CATEGORIES[tool_name] = entry.get("permission", "system_read")
            _LOADED_CUSTOM_META[tool_name] = {
                "name": tool_name,
                "category": entry.get("category", "Custom"),
                "permission": entry.get("permission", "system_read"),
                "description": entry.get("description") or (fn.__doc__ or f"Custom tool {tool_name}"),
                "file": file_rel,
            }
        except Exception as exc:
            logger.warning("Failed to load custom tool '%s': %s", tool_name, exc)

    return dict(_LOADED_CUSTOM_CALLABLES)


def register_custom_tools(
    code: str,
    tool_names: Optional[list[str]] = None,
    category: str = "Custom",
    permission: str = "system_read",
    mode: str = "tool",
) -> dict[str, Any]:
    """
    Verify safety one final time, persist the custom tool(s) to disk,
    and hot-register them into ZenoThistle's live registries.
    """
    static_info = orchid_static_check(code, mode=mode)
    if not static_info["safe"]:
        return {
            "ok": False,
            "error": "ZenoOrchid refused to register unsafe code: " + "; ".join(static_info["safety_issues"]),
        }

    candidates = [c["name"] for c in static_info.get("candidate_functions", [])]
    selected_names = [n for n in (tool_names or candidates) if n in candidates]
    if not selected_names:
        return {"ok": False, "error": "No valid tool functions found to register."}

    _ensure_storage_dir()
    module_id = _sanitize_identifier(selected_names[0], "custom_tool")
    file_name = f"{module_id}.py"
    target_path = CUSTOM_TOOLS_DIR / file_name
    target_path.write_text(code, encoding="utf-8")

    from zeno.tools import _BUILTIN_TOOL_NAMES, TOOL_REGISTRY, refresh_custom_tools

    manifest = _read_manifest()
    auto_cat, auto_perm = _auto_classify_tool(code, static_info.get("candidate_functions", []))
    clean_cat = auto_cat if category in ("", "Auto", "Custom") else (
        category if category in VALID_CATEGORIES else auto_cat
    )
    clean_perm = auto_perm if permission in ("", "Auto") else (
        permission if permission in VALID_PERMISSIONS else auto_perm
    )

    added: list[str] = []
    for fn_info in static_info.get("candidate_functions", []):
        fn_name = fn_info["name"]
        if fn_name not in selected_names:
            continue
        reg_name = f"custom_{fn_name}" if fn_name in _BUILTIN_TOOL_NAMES else fn_name
        manifest[reg_name] = {
            "name": reg_name,
            "function_name": fn_name,
            "file": file_name,
            "category": clean_cat,
            "permission": clean_perm,
            "description": fn_info.get("docstring") or f"Custom tool {reg_name}.",
        }
        added.append(reg_name)

    if not added:
        return {"ok": False, "error": "No matching tool functions were registered."}

    _write_manifest(manifest)

    # Hot-reload into zeno.tools registries and verify they actually loaded
    refresh_custom_tools()
    actually_loaded = [name for name in added if name in TOOL_REGISTRY]
    if not actually_loaded:
        for name in added:
            manifest.pop(name, None)
        _write_manifest(manifest)
        refresh_custom_tools()
        return {
            "ok": False,
            "error": "Tool module could not be loaded into ZenoThistle (check imports/syntax).",
        }

    return {"ok": True, "added": actually_loaded, "category": clean_cat, "file": str(target_path)}


def remove_custom_tool(tool_name: str) -> dict[str, Any]:
    """Unregister a custom tool and clean up its module if no other tools use it."""
    manifest = _read_manifest()
    if tool_name not in manifest:
        return {"ok": False, "error": f"Custom tool '{tool_name}' not found."}

    entry = manifest.pop(tool_name)
    file_rel = entry.get("file")
    _write_manifest(manifest)

    if file_rel:
        still_used = any(
            isinstance(v, dict) and v.get("file") == file_rel
            for v in manifest.values()
        )
        if not still_used:
            file_path = CUSTOM_TOOLS_DIR / file_rel
            if file_path.exists():
                try:
                    file_path.unlink()
                except OSError:
                    pass

    from zeno.tools import refresh_custom_tools
    refresh_custom_tools()
    return {"ok": True, "removed": tool_name}


def get_custom_tool_source(tool_name: str) -> dict[str, Any]:
    """Return the Python source code and metadata for an existing custom tool."""
    manifest = _read_manifest()
    entry = manifest.get(tool_name)
    if not entry:
        return {"ok": False, "error": f"Custom tool '{tool_name}' not found."}
    file_path = CUSTOM_TOOLS_DIR / entry.get("file", "")
    code = file_path.read_text(encoding="utf-8") if file_path.exists() else ""
    return {
        "ok": True,
        "name": tool_name,
        "code": code,
        "category": entry.get("category", "Custom"),
        "permission": entry.get("permission", "system_read"),
    }


def get_custom_tool_names() -> set[str]:
    return set(_LOADED_CUSTOM_CALLABLES.keys())


def get_custom_tool_meta(tool_name: str) -> Optional[dict[str, Any]]:
    return _LOADED_CUSTOM_META.get(tool_name)
