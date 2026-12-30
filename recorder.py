"""Trace-only quiz recorder, shared verbatim by CPython and Pyodide.

Line snapshots are BEFORE execution; return snapshots include the returned value.
This is a debugger for learner code, not a security sandbox for hostile Python.
"""
import ast
import builtins
from collections import deque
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


def _structure(tree, source):
    """Describe unambiguous statement lines and bindings in each Python scope."""
    lines = source.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    statements, ambiguous = set(), set()
    bindings: dict[int, set[str]] = {}
    aliases: dict[tuple[int, str], set[str]] = {}
    loops, branches = [], []
    pending = deque([(tree, 0)])
    while pending:
        node, scope = pending.popleft()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            scope = node.decorator_list[0].lineno if node.decorator_list else node.lineno
        pending.extend((child, scope) for child in ast.iter_child_nodes(node))
        # A line callback need not mean a statement started. The same
        # line may also run in a nested frame or inside a comprehension.
        if isinstance(node, ast.stmt):
            if node.lineno == node.end_lineno or (isinstance(node, ast.If)
                    and node.test.end_lineno == node.lineno):
                statements.add(node.lineno)
            elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                call = node.value
                if node.lineno == call.lineno:
                    parts = [call.func, *call.args, *(keyword.value for keyword in call.keywords)]
                    # Folded literals can span lines without executing anything on the continuation.
                    if all(part.lineno == call.lineno and
                           (part.end_lineno == call.lineno or isinstance(part, ast.Constant))
                           for part in parts):
                        statements.add(call.lineno)
                elif call.lineno == call.end_lineno and call.end_lineno != node.end_lineno:
                    # Only the outer parentheses are on separate lines.
                    line = lines[call.lineno - 1].encode()
                    tail = line[call.end_col_offset:].strip()
                    if not line[:call.col_offset].strip() and (not tail or tail.startswith(b"#")):
                        statements.add(call.lineno)
        if isinstance(node, (ast.GeneratorExp, ast.ListComp, ast.SetComp,
                             ast.DictComp, ast.With, ast.AsyncWith, ast.ClassDef,
                             ast.FunctionDef, ast.AsyncFunctionDef, ast.Yield, ast.YieldFrom)):
            ambiguous.add(node.lineno)
        if isinstance(node, ast.For):
            bindings.setdefault(scope, set()).update(
                n.id for n in ast.walk(node.target)
                if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store))
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Name):
            aliases.setdefault((scope, node.value.id), set()).update(
                target.id for target in node.targets if isinstance(target, ast.Name))
        if isinstance(node, (ast.For, ast.While)):
            loop: dict[str, object] = {
                "header": node.lineno, "firstBodyLine": node.body[0].lineno,
                "bodyEnd": node.body[-1].end_lineno, "hasElse": bool(node.orelse),
            }
            # AST columns are UTF-8 byte offsets. Only a colon following
            # the entire expression can end the header, even inside quotes.
            expr = node.iter if isinstance(node, ast.For) else node.test
            if expr.end_lineno == node.lineno:
                line = lines[node.lineno - 1].encode()
                colon = line.find(b":", expr.end_col_offset)
                if colon >= 0:
                    loop["label"] = line[:colon].decode().strip()
            loops.append(loop)
        if isinstance(node, ast.If):
            branches.append({
                "header": node.lineno, "trueLine": node.body[0].lineno,
                "falseLine": node.orelse[0].lineno if node.orelse else None,
                "endLine": node.end_lineno,
            })
    # Only propagate direct copies in the same scope as the for target.
    for scope, names in bindings.items():
        todo = list(names)
        while todo:
            for name in aliases.get((scope, todo.pop()), ()):
                if name not in names:
                    names.add(name)
                    todo.append(name)
    return {"loops": loops, "branches": branches,
            "bindings": {str(scope): sorted(names) for scope, names in bindings.items()},
            "statementLines": sorted(statements - ambiguous)}


def record(source, entry=None, args=None, limits=None):
    limits = limits or {}
    max_steps = _bounded_int(limits.get("maxSteps"), MAX_STEPS, 1, MAX_STEPS)
    timeout_ms = _bounded_int(limits.get("timeoutMs"), 3000, 1, 30_000)
    max_depth = _bounded_int(limits.get("maxDepth"), 128, 1, 200)
    max_repr = _bounded_int(limits.get("maxRepr"), 180, 32, 500)
    events: list[dict] = []
    result = {
        "schemaVersion": 1, "status": "ok", "message": None,
        "trace": events, "truncation": None, "structure": {"loops": [], "branches": []},
        "stdout": "", "stderr": "", "outputTruncated": False,
    }
    started = time.perf_counter()
    calls: dict[str, int] = {}
    active: dict[int, dict] = {}
    suspended: dict[int, dict] = {}
    next_call_id = 0
    output, errors = Output(), Output()

    def stop(reason):
        result["status"] = "truncated"
        result["message"] = {
            "step_limit": "Execution stopped: step limit reached.",
            "time_limit": "Execution stopped: time limit reached.",
            "depth_limit": "Execution stopped: call depth limit reached.",
        }[reason]
        result["truncation"] = {"reason": reason, "afterStep": len(events) - 1}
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
        if len(events) >= max_steps:
            stop("step_limit")
        if (time.perf_counter() - started) * 1000 >= timeout_ms:
            stop("time_limit")
        key = id(frame)
        if event == "call":
            if len(active) >= max_depth:
                stop("depth_limit")
            # Resuming a generator produces another call event in the same
            # frame. Keep its identity without holding the generator alive.
            info = suspended.pop(key, None)
            if info is None or frame.f_trace is not trace:
                next_call_id += 1
                function_id = frame.f_code.co_qualname + "@" + str(frame.f_code.co_firstlineno)
                calls[function_id] = calls.get(function_id, 0) + 1
                info = {
                    "callId": next_call_id, "function": frame.f_code.co_qualname,
                    "functionId": function_id, "invocation": calls[function_id],
                }
            parent = active.get(id(frame.f_back))
            active[key] = {
                **info, "depth": len(active), "parentCallId": parent["callId"] if parent else None,
            }
        info = active.get(key)
        if info is None:
            return trace
        # Bound local count as well as each value; use strings/JSON, never references.
        names = sorted(n for n in frame.f_locals if n != "__builtins__")
        item = {
            "step": len(events), "line": frame.f_lineno, "event": event,
            **info,
            "locals": {n: snapshot(frame.f_locals[n], max_repr) for n in names[:64]},
            "localsTruncated": len(names) > 64,
        }
        if event == "return":
            item["returnValue"] = snapshot(arg, max_repr)
            opcode = dis.opname[frame.f_code.co_code[frame.f_lasti]] if frame.f_lasti >= 0 else ""
            # In 3.13 the instruction pointer at a yield already points
            # to RESUME. An exception thrown into that frame can also unwind there.
            if (opcode == "RESUME" and frame.f_lasti >= 2
                    and dis.opname[frame.f_code.co_code[frame.f_lasti - 2]] == "YIELD_VALUE"
                    and events[-1]["event"] != "exception"):
                opcode = "YIELD_VALUE"
            item["returnKind"] = "return" if opcode.startswith("RETURN_") else "yield" if opcode == "YIELD_VALUE" else "unwind"
            if item["returnKind"] == "yield":
                suspended[key] = info
        if event == "exception":
            item["exception"] = {"type": arg[0].__name__, "message": _exception_text(arg[1])}
        events.append(item)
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
        result["structure"] = _structure(tree, source)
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
                      truncation={"reason": "recursion_limit", "afterStep": len(events) - 1})
    except BaseException as exc:
        result.update(status="runtime_error", message=f"Execution failed: {type(exc).__name__}: {_exception_text(exc)}")
    finally:
        sys.settrace(old_trace)
        builtins.input = old_input
        result["stdout"], result["stderr"] = output.text, errors.text
        result["outputTruncated"] = output.truncated or errors.truncated
        result["stats"] = {"steps": len(events), "calls": next_call_id,
                           "durationMs": round((time.perf_counter() - started) * 1000, 3)}
    return result


def _exception_args(exc):
    if isinstance(exc, OSError):
        return exc.args + (exc.filename, exc.filename2, exc.strerror, exc.errno)
    return exc.args


def _plain_exception_args(args):
    pending, seen = list(args), set()
    while pending:
        value = pending.pop()
        kind = type(value)
        if any(kind is plain for plain in (str, bytes, bytearray, int, float, bool, complex,
                                             range, type(None), type(Ellipsis), type(NotImplemented))):
            continue
        if id(value) in seen:
            continue
        seen.add(id(value))
        if kind is dict:
            pending.extend(itertools.chain.from_iterable(value.items()))
        elif any(kind is container for container in (list, tuple, set, frozenset)):
            pending.extend(value)
        elif kind is slice:
            pending.extend((value.start, value.stop, value.step))
        elif isinstance(value, BaseException) and getattr(builtins, kind.__name__, None) is kind:
            pending.extend(_exception_args(value))
        else:
            return False
    return True


def _exception_text(exc):
    # Even built-in exceptions can format learner objects via str or repr.
    kind = type(exc)
    if kind.__module__ == "builtins":
        args = _exception_args(exc)
        # Built-in groups format only the message and the number of exceptions.
        if kind in (getattr(builtins, "BaseExceptionGroup", None), getattr(builtins, "ExceptionGroup", None)):
            args = (exc.message,)
        if not _plain_exception_args(args):
            return kind.__name__
        try:
            return str(exc)[:160]
        except BaseException:
            pass
    return type(exc).__name__


def record_json(payload_json):
    payload = json.loads(payload_json)
    return json.dumps(record(payload["source"], payload.get("entry"), payload.get("args"),
                             payload.get("limits")), ensure_ascii=True, allow_nan=False)
