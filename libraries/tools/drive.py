#!/usr/bin/env python3
"""Drive one library plugin over the real bus protocol, without the editor: starts the ecosystem's host as the hub
would (editor-rs/hosts/hosts.json), sends `host.init`, then a script of service calls in ONE session (so handles
returned by `open` stay valid), and shuts the host down. Standard library only.

    python3 libraries/tools/drive.py <plugin dir> <script.json | ->  [--eco python]

The script is a JSON list of steps `["service", "method", {params}]`. A string value "$name.path.to.member" in params
is replaced by a member of an earlier result saved with a fourth element: `["svc", "open", {...}, "src"]`, then
`{"handle": "$src.handle"}`. Each result is printed as one JSON line. A step answering `{pending: true, job}` is
polled (`poll {job}`) until done, as the registry does. Exit code 1 when a call fails.

As a module: `with Session(plugin_dir) as bus: bus.call(service, method, params)` (raises BusFailure).
"""
import json
import os
import subprocess
import sys
import threading
import time

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
HOSTS = os.path.join(REPO, "editor-rs", "hosts")


class BusFailure(Exception):
    def __init__(self, code, message):
        super().__init__("%s: %s" % (code, message))
        self.code = code


class Session:
    def __init__(self, plugin_dir, eco=None, project=None, verbose=False):
        self.dir = os.path.abspath(plugin_dir)
        self.eco = eco or os.path.basename(os.path.dirname(self.dir))
        self.project = project or os.path.dirname(os.path.dirname(os.path.dirname(self.dir)))
        self.verbose = verbose
        with open(os.path.join(self.dir, "plugin.json"), encoding="utf-8") as f:
            self.manifest = json.load(f)
        self.id = self.manifest["id"]
        self.next_id = 1
        self.answers = {}
        self.arrived = threading.Condition()
        self.notes = []                                   # notifications and requests the host sent

    def __enter__(self):
        with open(os.path.join(HOSTS, "hosts.json"), encoding="utf-8") as f:
            entry = json.load(f)[self.eco]
        fill = lambda s: (s.replace("{hosts}", HOSTS).replace("{project}", self.project)
                          .replace("{plugin}", self.dir).replace("{id}", self.id))
        env = dict(os.environ, AGPU_PROJECT=self.project, AGPU_HOST=self.eco, AGPU_BUS_PROTOCOL="0")
        if entry.get("mode") == "per-plugin" and entry.get("build"):
            subprocess.check_call([fill(a) for a in entry["build"]], cwd=self.dir, stdout=sys.stderr)
        self.host = subprocess.Popen([fill(a) for a in entry["command"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=None if self.verbose else subprocess.DEVNULL, env=env,
                                     cwd=self.dir if entry.get("mode") == "per-plugin" else None)
        threading.Thread(target=self._read, daemon=True).start()
        started = self.request("host.init", {"protocol": 0, "project": self.project,
                                             "plugins": [{"id": self.id, "dir": self.dir, "manifest": self.manifest}]},
                               timeout=180)
        for plugin in started.get("plugins", []):
            if not plugin.get("ok"):
                raise BusFailure("plugin-error", "the plugin did not load: %s" % plugin.get("error"))
        return self

    def __exit__(self, *exc):
        try:
            self.request("host.shutdown", {}, timeout=3)
        except Exception:
            pass
        try:
            self.host.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.host.kill()                              # our own child, never anything else
        return False

    def _read(self):
        for line in self.host.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if "method" in message:                       # the host asks the editor: there is none here
                self.notes.append(message)
                if "id" in message:
                    self._send({"id": message["id"], "result": {}})
                continue
            with self.arrived:
                self.answers[message.get("id")] = message
                self.arrived.notify_all()
        with self.arrived:
            self.answers[None] = {"error": {"code": "unavailable", "message": "the host exited"}}
            self.arrived.notify_all()

    def _send(self, message):
        self.host.stdin.write((json.dumps(message) + "\n").encode())
        self.host.stdin.flush()

    def request(self, method, params, timeout=10):
        id = self.next_id
        self.next_id += 1
        self._send({"id": id, "method": method, "params": params})
        deadline = time.monotonic() + timeout
        with self.arrived:
            while id not in self.answers and None not in self.answers:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise BusFailure("timeout", "%s did not answer within %d s" % (method, timeout))
                self.arrived.wait(left)
            answer = self.answers.pop(id, None) or self.answers[None]
        if "error" in answer:
            raise BusFailure(answer["error"].get("code", "plugin-error"), answer["error"].get("message", ""))
        return answer.get("result")

    def call(self, service, method, params=None, wait=120):
        """A service call with the bus's 10 s limit; a pending job is polled until it is done."""
        result = self.request("plugin.call", {"plugin": self.id, "service": service, "method": method,
                                              "params": params or {}})
        deadline = time.monotonic() + wait
        while isinstance(result, dict) and result.get("pending"):
            job = result["job"]
            time.sleep(0.1)
            state = self.request("plugin.call", {"plugin": self.id, "service": service, "method": "poll",
                                                 "params": {"job": job}})
            if state.get("done"):
                return state.get("result")
            if time.monotonic() > deadline:
                raise BusFailure("timeout", "job %s was not done after %d s" % (job, wait))
            result = {"pending": True, "job": job}
        return result


def substitute(value, saved):
    if isinstance(value, str) and value.startswith("$"):
        name, *path = value[1:].split(".")
        found = saved[name]
        for part in path:
            found = found[int(part)] if isinstance(found, list) else found[part]
        return found
    if isinstance(value, dict):
        return {k: substitute(v, saved) for k, v in value.items()}
    if isinstance(value, list):
        return [substitute(v, saved) for v in value]
    return value


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    eco = argv[argv.index("--eco") + 1] if "--eco" in argv else None
    if eco in args:
        args.remove(eco)
    if len(args) != 2:
        print(__doc__)
        return 2
    steps = json.load(sys.stdin if args[1] == "-" else open(args[1], encoding="utf-8"))
    saved, status = {}, 0
    with Session(args[0], eco=eco, verbose="--verbose" in argv) as bus:
        for step in steps:
            service, method, params = step[0], step[1], substitute(step[2] if len(step) > 2 else {}, saved)
            try:
                result = bus.call(service, method, params)
            except BusFailure as failure:
                print(json.dumps({"call": "%s.%s" % (service, method), "error": str(failure)}))
                status = 1
                continue
            if len(step) > 3:
                saved[step[3]] = result
            print(json.dumps({"call": "%s.%s" % (service, method), "result": result}))
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
