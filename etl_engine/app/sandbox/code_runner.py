from __future__ import annotations

import ast
import json
import subprocess
import sys
from typing import Any

DISALLOWED_IMPORTS = {
    "os",
    "subprocess",
    "socket",
    "shutil",
    "pathlib",
    "ctypes",
    "urllib",
    "http",
    "requests",
    "httpx",
    "multiprocessing",
    "signal",
}

DISALLOWED_CALLS = {"eval", "exec", "open", "__import__", "compile", "input"}


def validate_custom_python_ast(code: str) -> tuple[bool, list[str]]:
    """Static AST guardrails for custom Python transformation code before isolated execution."""
    errors: list[str] = []
    if not code or not code.strip():
        return False, ["Custom Python code cannot be empty."]
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return False, [f"Syntax error at line {exc.lineno}: {exc.msg}"]

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root in DISALLOWED_IMPORTS:
                    errors.append(f"Disallowed import: {alias.name}")
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root in DISALLOWED_IMPORTS:
                errors.append(f"Disallowed import from: {node.module}")
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in DISALLOWED_CALLS:
                errors.append(f"Disallowed builtin call: {node.func.id}()")

    return len(errors) == 0, errors


def run_sandboxed_python(
    code: str,
    input_rows: list[dict[str, Any]],
    *,
    timeout_seconds: int = 10,
) -> dict[str, Any]:
    """Execute custom Python transform in a separate isolated subprocess with timeout."""
    ok, errors = validate_custom_python_ast(code)
    if not ok:
        return {"ok": False, "errors": errors, "output_rows": []}

    wrapper = (
        "import json, sys\n"
        "payload = json.loads(sys.stdin.read())\n"
        "rows = payload['rows']\n"
        "output_rows = rows\n"
        + code
        + "\n"
        "print(json.dumps({'ok': True, 'output_rows': output_rows}))\n"
    )
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", wrapper],
            input=json.dumps({"rows": input_rows}),
            text=True,
            capture_output=True,
            timeout=max(1, min(timeout_seconds, 60)),
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "errors": [f"Execution timed out after {timeout_seconds}s."], "output_rows": []}

    if proc.returncode != 0:
        return {"ok": False, "errors": [proc.stderr.strip() or "Sandboxed execution failed."], "output_rows": []}

    try:
        return json.loads(proc.stdout.strip())
    except json.JSONDecodeError:
        return {"ok": False, "errors": ["Sandbox output was not valid JSON."], "output_rows": []}
