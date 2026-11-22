"""Independent answer oracle: raw CPython traces, no imports from quiz.mjs.

The recorder is intentionally shared; answer evaluation is independently written.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from recorder import record


def answer(question, recorded):
    trace = recorded["trace"]
    kind, target = question["kind"], question["target"]
    if kind in ("line_count", "call_count", "exception_count"):
        if kind == "line_count":
            visits = [step for step in trace if step["event"] == "line" and step["line"] == target["line"]]
        elif kind == "call_count":
            visits = [step for step in trace if step["event"] == "call" and step["functionId"] == target["functionId"]]
        else:
            visits = [step for step in trace if step["event"] == "exception" and step["exception"]["type"] == target["exceptionType"]]
        assert question["evidence"]["steps"] == [step["step"] for step in visits]
        return str(len(visits))
    event = trace[target["step"]]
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
    elif kind == "list_value":
        assert event["locals"][target["name"]]["type"] == "list"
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
            computed = answer(question, recorded)
            checks.append({"id": question["id"], "computed": computed, "matches": computed == question["answer"]})
        except Exception as exc:
            checks.append({"id": question["id"], "matches": False, "error": str(exc)})
    results.append({"name": case["name"], "record": recorded, "checks": checks})
json.dump({"pythonVersion": sys.version.split()[0], "results": results}, sys.stdout)
