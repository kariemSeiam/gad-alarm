#!/usr/bin/env python3
"""ask.py TOOL [JSON] [--test]: one MCP call to the live relay (or the test room)."""
import json, os, re, sys, urllib.request
test = "--test" in sys.argv
a = [x for x in sys.argv[1:] if x != "--test"]
s = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.secrets")).read()
t = re.search(r"^%sMCP_TOKEN=(.+)$" % ("TEST_" if test else ""), s, re.M)[1].strip().strip('"')
q = urllib.request.Request("https://gad-alarm.kariem.dev/mcp", data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
    "params": {"name": a[0], "arguments": json.loads(a[1]) if len(a) > 1 else {}}}).encode(),
    headers={"Authorization": "Bearer " + t, "Content-Type": "application/json", "User-Agent": "curl/8"})
print(json.loads(urllib.request.urlopen(q, timeout=30).read())["result"]["content"][0]["text"])
