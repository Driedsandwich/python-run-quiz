"""Independent answer oracle: raw CPython traces, no imports from quiz.mjs.

The recorder is intentionally shared; answer evaluation is independently written.
"""
import ast
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from recorder import record


def passes(recorded, header, call_id):
    loop = next(x for x in recorded["structure"]["loops"] if x["header"] == header)
    own = [s for s in recorded["trace"] if s["event"] == "line" and s["callId"] == call_id]
    boundaries = [i for i, s in enumerate(own) if s["line"] == header]
    completed = []
    for left, right in zip(boundaries, boundaries[1:]):
        if any(s["line"] == loop["firstBodyLine"] for s in own[left + 1:right]):
            completed.append((own[left]["step"], own[right]["step"]))
    return completed


def quality(question, recorded, source):
    """Independent AST checks for trivial targets, not generator exclusion metadata."""
    tree = ast.parse(source)
    kind, target = question["kind"], question["target"]
    if kind == "branch_count":
        assert int(question["answer"]) > 1
        assert any(isinstance(node, ast.If) and any(
            child.lineno <= target["line"] <= child.end_lineno for child in node.body + node.orelse
        ) for node in ast.walk(tree)), "Count must concern a branch body"
    if target.get("name"):
        bound = {n.id for node in ast.walk(tree) if isinstance(node, (ast.For, ast.comprehension))
                 for n in ast.walk(node.target) if isinstance(n, ast.Name)}
        changed = True
        while changed:
            old = set(bound)
            for node in ast.walk(tree):
                if isinstance(node, ast.Assign) and isinstance(node.value, ast.Name) and node.value.id in bound:
                    bound.update(n.id for t in node.targets for n in ast.walk(t) if isinstance(n, ast.Name))
            changed = old != bound
        assert target["name"] not in bound, "Loop elements and direct aliases are trivial"
        at = recorded["trace"][target["step"]]
        values = {s["locals"][target["name"]]["repr"] for s in recorded["trace"]
                  if s["callId"] == at["callId"] and target["name"] in s["locals"]}
        assert len(values) > 1, "An unchanged variable is trivial"
    if kind == "return_value":
        at = recorded["trace"][target["step"]]
        ret = next(n for n in ast.walk(tree) if isinstance(n, ast.Return) and n.lineno == at["line"])
        assert not isinstance(ret.value, ast.Constant), "Literal return is trivial"
        if isinstance(ret.value, ast.Name):
            assignments = [n for n in ast.walk(tree) if isinstance(n, ast.Assign) and
                           any(isinstance(t, ast.Name) and t.id == ret.value.id for t in n.targets)]
            if len(assignments) == 1 and isinstance(assignments[0].value, ast.Constant):
                values = {s["locals"][ret.value.id]["repr"] for s in recorded["trace"]
                          if s["callId"] == at["callId"] and ret.value.id in s["locals"]}
                assert len(values) > 1, "Returning a one-time constant is trivial"


def answer(question, recorded, source=""):

    trace = recorded["trace"]
    kind, target = question["kind"], question["target"]
    if kind in ("line_count", "call_count", "exception_count", "branch_count"):
        if kind in ("line_count", "branch_count"):
            visits = [step for step in trace if step["event"] == "line" and step["line"] == target["line"]]
        elif kind == "call_count":
            visits = [step for step in trace if step["event"] == "call" and step["functionId"] == target["functionId"]]
        else:
            visits = [step for step in trace if step["event"] == "exception" and step["exception"]["type"] == target["exceptionType"]]
        assert question["evidence"]["steps"] == [step["step"] for step in visits]
        return str(len(visits))
    event = trace[target["step"]]
    if kind == "branch_choice":
        assert question["evidence"]["steps"] == [target["decisionStep"], target["step"]]
        assert event["event"] == "line" and event["line"] == target["line"]
        decision = trace[target["decisionStep"]]
        assert decision["line"] == target["branch"] and decision["callId"] == event["callId"]
        node = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.If) and n.lineno == target["branch"])
        arms, conditions = [], []
        while node:
            conditions.append(node.lineno)
            arms.append(node.body[0].lineno)
            if node.orelse and isinstance(node.orelse[0], ast.If):
                node = node.orelse[0]
            else:
                if node.orelse:
                    arms.append(node.orelse[0].lineno)
                node = None
        following = [s for s in trace[target["decisionStep"] + 1:] if s["callId"] == event["callId"] and s["event"] == "line"]
        chosen = next(s for s in following if s["line"] not in conditions)
        assert chosen["step"] == target["step"] and chosen["line"] in arms
        left, right = passes(recorded, target["header"], target["callId"])[target["iteration"] - 1]
        assert left < decision["step"] < event["step"] < right
        return f"The line `{source.splitlines()[event['line'] - 1].strip()}` (line {event['line']})"
    assert question["evidence"]["steps"] == [target["step"]]
    if kind == "return_value":
        assert event["event"] == "return"
        assert event.get("returnKind", "return") == "return"
        return event["returnValue"]["repr"]
    assert event["event"] == "line"
    if kind == "loop_end":
        loop = next(x for x in recorded["structure"]["loops"] if x["header"] == target["header"])
        own = [s for s in trace[:target["step"] + 1]
               if s["event"] == "line" and s["callId"] == target["callId"]]
        # Partition at headers, count intervals that contain actual body entry.
        boundaries = [i for i, s in enumerate(own) if s["line"] == loop["header"]]
        finished = 0
        for left, right in zip(boundaries, boundaries[1:]):
            if any(s["line"] == loop["firstBodyLine"] for s in own[left + 1:right]):
                finished += 1
        assert own[-1]["line"] == loop["header"]
        assert finished == target["iteration"], (finished, target)
    elif kind == "loop_start":
        loop = next(x for x in recorded["structure"]["loops"] if x["header"] == target["header"])
        left, right = passes(recorded, target["header"], target["callId"])[target["iteration"] - 1]
        body = next(s for s in trace[left + 1:right] if s["event"] == "line"
                    and s["callId"] == target["callId"] and s["line"] == loop["firstBodyLine"])
        assert event["step"] == body["step"], "Value must be from the actual body entry"
    elif kind == "after_loop":
        loop = next(x for x in recorded["structure"]["loops"] if x["header"] == target["header"])
        own = [s for s in trace[:target["step"]] if s["event"] == "line" and s["callId"] == target["callId"]]
        assert own[-1]["line"] == loop["header"]
        assert event["line"] > loop["bodyEnd"]
        assert passes(recorded, target["header"], target["callId"])[-1][1] == own[-1]["step"]
    elif kind == "list_value":
        assert event["locals"][target["name"]]["type"] == "list"
        if "iteration" in target:
            left, right = passes(recorded, target["header"], target["callId"])[target["iteration"] - 1]
            assert left < target["step"] <= right
    else:
        assert kind == "local_value", kind
    value = event["locals"][target["name"]]
    assert not value["truncated"]
    return value["repr"]


payload = json.load(sys.stdin)
results = []
for case in payload["cases"]:
    recorded = record(case["source"], case.get("entry"), case.get("args"), case.get("limits"))
    checks = []
    for question in case.get("questions", []):
        try:
            computed = answer(question, recorded, case["source"])
            if "choices" in question:
                quality(question, recorded, case["source"])
            checks.append({"id": question["id"], "computed": computed, "matches": computed == question["answer"]})
        except Exception as exc:
            checks.append({"id": question["id"], "matches": False, "error": str(exc)})
    results.append({"name": case["name"], "record": recorded, "checks": checks})
json.dump({"pythonVersion": sys.version.split()[0], "results": results}, sys.stdout)
