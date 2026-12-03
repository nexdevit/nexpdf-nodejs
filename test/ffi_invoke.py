"""Runs a batch of nexpdf_invoke calls in one process and prints their replies as a JSON array,
for tests that drive the native engine (libnexpdf_ffi) where no WebAssembly module is built.
stdin: {"lib": "<path to libnexpdf_ffi>", "calls": [{"fn": ..., "args": [...]}, ...]}; an argument
{"$result": n} is the result of call n of the same batch (a document handle, say)."""
import ctypes
import json
import sys

req = json.load(sys.stdin)
lib = ctypes.CDLL(req["lib"])
lib.nexpdf_invoke.restype = ctypes.c_void_p
lib.nexpdf_invoke.argtypes = [ctypes.c_char_p]
lib.nexpdf_free_string.argtypes = [ctypes.c_void_p]

replies = []
for call in req["calls"]:
    args = [replies[a["$result"]].get("result") if isinstance(a, dict) and "$result" in a else a for a in call["args"]]
    p = lib.nexpdf_invoke(json.dumps({"fn": call["fn"], "args": args}).encode())
    replies.append(json.loads(ctypes.string_at(p)))
    lib.nexpdf_free_string(p)
json.dump(replies, sys.stdout)
