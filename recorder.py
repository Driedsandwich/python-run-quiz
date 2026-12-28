"""Trace-only quiz recorder, shared verbatim by CPython and Pyodide.

Line snapshots are BEFORE execution; return snapshots include the returned value.
This is a debugger for learner code, not a security sandbox for hostile Python.
"""
import ast
import builtins
import contextlib
import dis
import itertools
import json
import sys
import time
import types

FILENAME = "<quiz-user>"
MAX_STEPS = 100_000


class TraceLimit(BaseException):
    pass


class UnsupportedInput(Exception):
    pass


def _bounded_int(value, default, low, high):
    try:
        return min(high, max(low, int(value)))
    except (TypeError, ValueError, OverflowError):
        return default


def snapshot(value, max_repr=180):
    """Bounded, deterministic display; never invokes a user-defined __repr__."""
    seen = set()
    truncated = False
    remaining_nodes = 256

    def render(v, depth=0):
        nonlocal truncated, remaining_nodes
        remaining_nodes -= 1
        if remaining_nodes < 0:
            truncated = True
            return "..."
        t = type(v)
        if t in (str, bytes):
            if len(v) > max_repr:
                truncated = True
            return repr(v[:max_repr]) + ("..." if len(v) > max_repr else "")
        if t in (int, float, bool, type(None), complex):
            try:
                return repr(v)
            except ValueError:
                truncated = True
                return "<large integer>"
        if t in (list, tuple, dict, set, frozenset):
            if id(v) in seen:
                truncated = True
                return "<cycle>"
            if depth >= 4:
                truncated = True
                return "<max depth>"
            seen.add(id(v))
            if t is dict:
                entries = list(itertools.islice(v.items(), 32))
                parts = [render(k, depth + 1) + ": " + render(x, depth + 1) for k, x in entries]
                left, right = "{", "}"
            else:
                # Sets may have different hash iteration orders across runtimes.
                if t in (set, frozenset):
                    truncated = True
                    seen.remove(id(v))
                    return "<" + t.__name__ + " size=" + str(len(v)) + ">"
                parts = [render(x, depth + 1) for x in v[:32]]
                left, right = ("[", "]") if t is list else ("(", ")")
                if t is tuple and len(v) == 1:
                    right = ",)"
            if len(v) > 32:
                parts.append("...")
                truncated = True
            seen.remove(id(v))
            return left + ", ".join(parts) + right
        if t is types.FunctionType:
            return "<function " + v.__qualname__ + ">"
        if t is types.ModuleType:
            return "<module " + v.__name__ + ">"
        truncated = True
        return "<" + t.__name__ + ">"

    result = render(value)
    if len(result) > max_repr:
        result = result[:max_repr - 3] + "..."
        truncated = True
    return {"type": type(value).__name__, "repr": result, "truncated": truncated}


class Output:
    def __init__(self):
        self.text = ""
        self.truncated = False

    def write(self, value):
        room = 8192 - len(self.text)
        self.text += value[:max(0, room)]
        self.truncated |= len(value) > room
        return len(value)

    def flush(self):
        pass


def record(source, entry=None, args=None, limits=None):
    limits = limits or {}
    max_steps = _bounded_int(limits.get("maxSteps"), MAX_STEPS, 1, MAX_STEPS)
    timeout_ms = _bounded_int(limits.get("timeoutMs"), 3000, 1, 30_000)
    max_depth = _bounded_int(limits.get("maxDepth"), 128, 1, 200)
    max_repr = _bounded_int(limits.get("maxRepr"), 180, 32, 500)
    result = {
        "schemaVersion": 1, "status": "ok", "message": None,
        "trace": [], "truncation": None, "structure": {"loops": [], "branches": []},
        "stdout": "", "stderr": "", "outputTruncated": False,
    }
    started = time.perf_counter()
    calls = {}
    active = {}
    next_call_id = 0
    output, errors = Output(), Output()

    def stop(reason):
        result["status"] = "truncated"
        result["message"] = {
            "step_limit": "Execution stopped: step limit reached.",
            "time_limit": "Execution stopped: time limit reached.",
            "depth_limit": "Execution stopped: call depth limit reached.",
        }[reason]
        result["truncation"] = {"reason": reason, "afterStep": len(result["trace"]) - 1}
        raise TraceLimit()

    def trace(frame, event, arg):
        nonlocal next_call_id
        if frame.f_code.co_filename != FILENAME:
            # Keep checking time at library boundaries without recording libraries.
            if (time.perf_counter() - started) * 1000 >= timeout_ms:
                stop("time_limit")
            return None
        if event not in ("call", "line", "return", "exception"):
            return trace
        if len(result["trace"]) >= max_steps:
            stop("step_limit")
        if (time.perf_counter() - started) * 1000 >= timeout_ms:
            stop("time_limit")
        key = id(frame)
        if event == "call":
            if len(active) >= max_depth:
                stop("depth_limit")
            next_call_id += 1
            function_id = frame.f_code.co_qualname + "@" + str(frame.f_code.co_firstlineno)
            calls[function_id] = calls.get(function_id, 0) + 1
            parent = active.get(id(frame.f_back))
            active[key] = {
                "callId": next_call_id, "function": frame.f_code.co_qualname,
                "functionId": function_id, "invocation": calls[function_id],
                "depth": len(active), "parentCallId": parent["callId"] if parent else None,
            }
        info = active.get(key)
        if info is None:
            return trace
        # Bound local count as well as each value; use strings/JSON, never references.
        names = sorted(n for n in frame.f_locals if n != "__builtins__")
        item = {
            "step": len(result["trace"]), "line": frame.f_lineno, "event": event,
            **info,
            "locals": {n: snapshot(frame.f_locals[n], max_repr) for n in names[:64]},
            "localsTruncated": len(names) > 64,
        }
        if event == "return":
            item["returnValue"] = snapshot(arg, max_repr)
            opcode = dis.opname[frame.f_code.co_code[frame.f_lasti]] if frame.f_lasti >= 0 else ""
            item["returnKind"] = "return" if opcode.startswith("RETURN_") else "yield" if opcode == "YIELD_VALUE" else "unwind"
        if event == "exception":
            item["exception"] = {"type": arg[0].__name__, "message": _exception_text(arg[1])}
        result["trace"].append(item)
        if event == "return":
            del active[key]
        return trace

    old_input, old_trace = builtins.input, sys.gettrace()

    def no_input(*unused, **unused_kw):
        raise UnsupportedInput("Interactive input is not supported.")

    try:
        if not isinstance(source, str):
            raise ValueError("Source must be a string.")
        if args is not None and not isinstance(args, list):
            raise ValueError("Arguments must be a JSON array.")
        tree = ast.parse(source, filename=FILENAME)
        for node in ast.walk(tree):
            if isinstance(node, (ast.For, ast.While)):
                result["structure"]["loops"].append({
                    "header": node.lineno, "firstBodyLine": node.body[0].lineno,
                    "bodyEnd": node.body[-1].end_lineno, "hasElse": bool(node.orelse),
                })
            if isinstance(node, ast.If):
                result["structure"]["branches"].append({
                    "header": node.lineno, "trueLine": node.body[0].lineno,
                    "falseLine": node.orelse[0].lineno if node.orelse else None,
                    "endLine": node.end_lineno,
                })
        code = compile(tree, FILENAME, "exec")
        namespace = {"__name__": "__main__", "__builtins__": builtins.__dict__}
        builtins.input = no_input
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            sys.settrace(trace)
            exec(code, namespace)
            if entry is not None:
                function = namespace.get(entry)
                if not callable(function):
                    raise ValueError("Entry function was not found.")
                function(*(args or []))
    except TraceLimit:
        pass
    except SyntaxError as exc:
        result.update(status="syntax_error", message=f"Syntax error on line {exc.lineno}.")
    except UnsupportedInput:
        result.update(status="unsupported_input", message="Interactive input is not supported.")
    except ImportError as exc:
        name = getattr(exc, "name", None) or "requested module"
        result.update(status="import_error", message=f"Library unavailable: {str(name)[:100]}.")
    except RecursionError:
        result.update(status="truncated", message="Execution stopped: recursion limit reached.",
                      truncation={"reason": "recursion_limit", "afterStep": len(result["trace"]) - 1})
    except BaseException as exc:
        result.update(status="runtime_error", message=f"Execution failed: {type(exc).__name__}: {_exception_text(exc)}")
    finally:
        sys.settrace(old_trace)
        builtins.input = old_input
        result["stdout"], result["stderr"] = output.text, errors.text
        result["outputTruncated"] = output.truncated or errors.truncated
        result["stats"] = {"steps": len(result["trace"]), "calls": next_call_id,
                           "durationMs": round((time.perf_counter() - started) * 1000, 3)}
    return result


def _exception_text(exc):
    # Built-in exceptions have useful messages; don't execute custom __str__.
    if type(exc).__module__ == "builtins":
        try:
            return str(exc)[:160]
        except BaseException:
            pass
    return type(exc).__name__


def record_json(payload_json):
    payload = json.loads(payload_json)
    return json.dumps(record(payload["source"], payload.get("entry"), payload.get("args"),
                             payload.get("limits")), ensure_ascii=True, allow_nan=False)
