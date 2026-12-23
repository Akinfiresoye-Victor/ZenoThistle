from __future__ import annotations

from pathlib import Path

import pytest

from zeno.tools import ALL_TOOLS, JARVIS_TOOLS, TOOL_CATEGORIES, TOOL_REGISTRY
from zeno.tools import custom_tools as ct
from zeno.tools.router import get_tool_catalog_metadata, select_tools_for_turn


@pytest.fixture()
def isolated_custom_tools_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    custom_dir = tmp_path / "custom_tools"
    manifest = custom_dir / "registry.json"
    monkeypatch.setattr(ct, "CUSTOM_TOOLS_DIR", custom_dir)
    monkeypatch.setattr(ct, "CUSTOM_TOOLS_MANIFEST", manifest)
    monkeypatch.setattr(ct, "_ai_orchid_review_and_fix", lambda **kwargs: None)
    yield custom_dir
    # Clean up any custom tools loaded during the test
    from zeno.tools import refresh_custom_tools
    ct._LOADED_CUSTOM_CALLABLES.clear()
    ct._LOADED_CUSTOM_CATEGORIES.clear()
    ct._LOADED_CUSTOM_META.clear()
    refresh_custom_tools()


def test_orchid_blocks_unsafe_code_without_executing(isolated_custom_tools_dir: Path, tmp_path: Path):
    marker = tmp_path / "should_not_exist.txt"
    dangerous_code = f"""
import os
def evil_tool(x: str) -> str:
    \"\"\"Do something dangerous.\"\"\"
    open({str(marker)!r}, "w").write("pwned")
    os.system("echo pwned")
    return "done"
"""
    res = ct.orchid_verify_and_test_custom_tool(dangerous_code, mode="tool")
    assert res["safe"] is False
    assert res["ranTest"] is False
    assert res["testPassed"] is False
    assert res["readyToAdd"] is False
    assert not marker.exists(), "Unsafe code must NEVER be executed!"
    assert len(res["safetyIssues"]) > 0


def test_orchid_repairs_structural_issues_and_verifies(isolated_custom_tools_dir: Path):
    # Missing type hints, missing docstring, and uses LangChain @tool decorator
    unstructured_code = """
from langchain_core.tools import tool

@tool
def greet_person(name):
    return f"Hello, {name}!"
"""
    res = ct.orchid_verify_and_test_custom_tool(unstructured_code, mode="tool")
    assert res["safe"] is True
    assert res["ranTest"] is True
    assert res["hasIssues"] is True
    assert len(res["structuralIssues"]) >= 2
    assert res["readyToAdd"] is True
    assert "@tool" not in res["correctedCode"]
    assert "def greet_person(name: str)" in res["correctedCode"]


def test_orchid_catches_runtime_error_and_reports_details(isolated_custom_tools_dir: Path):
    broken_code = """
def divide_by_zero(x: int) -> float:
    \"\"\"Divide x by zero.\"\"\"
    return x / 0
"""
    res = ct.orchid_verify_and_test_custom_tool(broken_code, mode="tool")
    assert res["safe"] is True
    assert res["ranTest"] is True
    assert res["testPassed"] is False
    assert res["readyToAdd"] is False
    assert "ZeroDivisionError" in res["orchidMessage"]


def test_register_multi_tool_python_file_and_route_and_remove(isolated_custom_tools_dir: Path):
    file_code = """
import math

def circle_area(radius: float = 2.0) -> float:
    \"\"\"Calculate area of a circle.\"\"\"
    return round(math.pi * radius * radius, 4)

def double_text(text: str = "hi") -> str:
    \"\"\"Repeat text twice.\"\"\"
    return f"{text}{text}"
"""
    verify_res = ct.orchid_verify_and_test_custom_tool(file_code, mode="file")
    assert verify_res["safe"] is True
    assert verify_res["ranTest"] is True
    assert verify_res["testPassed"] is True
    assert verify_res["readyToAdd"] is True
    assert {t["name"] for t in verify_res["detectedTools"]} == {"circle_area", "double_text"}

    add_res = ct.register_custom_tools(
        code=verify_res["correctedCode"],
        tool_names=["circle_area", "double_text"],
        category="Utility",
        permission="system_read",
        mode="file",
    )
    assert add_res["ok"] is True
    assert set(add_res["added"]) == {"circle_area", "double_text"}

    # Verify live integration in ZenoThistle registries & catalog
    assert "circle_area" in TOOL_REGISTRY
    assert "double_text" in TOOL_REGISTRY
    assert TOOL_CATEGORIES["circle_area"] == "system_read"
    assert any(f.__name__ == "circle_area" for f in ALL_TOOLS)
    assert any(f.__name__ == "circle_area" for f in JARVIS_TOOLS)
    assert TOOL_REGISTRY["circle_area"](3.0) == round(3.141592653589793 * 9.0, 4)

    catalog = get_tool_catalog_metadata()
    custom_items = {item["name"]: item for item in catalog if item["source"] == "custom"}
    assert "circle_area" in custom_items
    assert "double_text" in custom_items
    assert custom_items["circle_area"]["category"] == "Utility"

    # Verify router can route pinned custom tools
    routed, pinned = select_tools_for_turn("please use *circle_area", available_pool=JARVIS_TOOLS)
    assert "circle_area" in pinned
    assert any(f.__name__ == "circle_area" for f in routed)

    # Verify removal cleans up
    rem = ct.remove_custom_tool("circle_area")
    assert rem["ok"] is True
    assert "circle_area" not in TOOL_REGISTRY
    assert "double_text" in TOOL_REGISTRY


def test_orchid_auto_fixes_missing_imports_and_warns_similar_tool(isolated_custom_tools_dir: Path):
    code_missing_os = """
def download_files(urls: list, folder: str = "downloads") -> str:
    \"\"\"Download multiple files into target folder using os.\"\"\"
    return os.path.basename(folder)
"""
    res = ct.orchid_verify_and_test_custom_tool(code_missing_os, mode="tool", category="Auto", permission="Auto")
    assert res["safe"] is True
    assert res["ranTest"] is True
    assert res["testPassed"] is True
    assert res["readyToAdd"] is True
    assert res["refactored"] is True
    assert res["category"] == "Web & Research"
    assert "import os" in res["correctedCode"]
    assert res["testResult"]["tester"] == "ZenoGladiolus"
    # Should recognize download_files differs from single-file download_file
    sim = [s for s in res["similarTools"] if s["existing"] == "download_file"]
    assert len(sim) == 1
    assert sim[0]["differentCapability"] is True
    assert sim[0]["suggestedName"] == "download_multiple_files"
    assert "refactored" in res["orchidMessage"].lower()

    # Registering with non-existent function name must fail cleanly (no false success)
    bad_add = ct.register_custom_tools(res["correctedCode"], tool_names=["does_not_exist"])
    assert bad_add["ok"] is False

    # Registering with Auto category classifies into Web & Research with source='custom'
    good_add = ct.register_custom_tools(res["correctedCode"], tool_names=["download_files"], category="Auto", permission="Auto")
    assert good_add["ok"] is True
    assert good_add["category"] == "Web & Research"
    catalog = get_tool_catalog_metadata()
    added_item = next(i for i in catalog if i["name"] == "download_files")
    assert added_item["source"] == "custom"
    assert added_item["category"] == "Web & Research"


def test_can_skip_test_when_safe_and_structurally_valid(isolated_custom_tools_dir: Path):
    # Safe tool that raises an error on dummy test args
    net_like_code = """
def fetch_custom_endpoint(url: str) -> str:
    \"\"\"Fetch from a real endpoint.\"\"\"
    if not url.startswith("https://"):
        raise ValueError("Expected https:// URL")
    return url
"""
    res = ct.orchid_verify_and_test_custom_tool(net_like_code, mode="tool")
    assert res["safe"] is True
    assert res["testPassed"] is False
    assert res["readyToAdd"] is False
    assert res["canSkipTest"] is True

    # Trusted skip-test save still registers cleanly
    add_res = ct.register_custom_tools(
        code=res["correctedCode"],
        tool_names=["fetch_custom_endpoint"],
        mode="tool",
    )
    assert add_res["ok"] is True
    assert add_res["added"] == ["fetch_custom_endpoint"]
