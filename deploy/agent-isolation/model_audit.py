#!/usr/bin/python3
"""Compare the model and effort agents really ran with what they are set to.

buzz-acp already refuses a turn when the adapter reports the wrong model. This
is the independent check: it reads each CLI's own session log, so it also
catches a cause buzz-acp cannot see. Run daily and after an update. It reads
logs only: no model calls, no writes, no message text.

    model_audit.py [--hours 26] [--all] [AGENT ...]

Prints one line per problem (every agent with --all). Exit 1 if there is any.

How sure each log is:
  claude              model comes from the provider's reply; effort is the CLI's own
  codex, cursor, agy  the CLI's own record of the model it selected
  others              no usable log; only the setting is reported
"""
import argparse
import json
import re
import subprocess
import sys

PREFIX = 'buzz-isolated-'

# Runs inside the container, where each CLI's home is readable. Prints
# {"runs": [[model, effort, replies], ...], "configured": [model, effort]} for
# Buzz sessions since a time.
COLLECT = r'''
import collections, datetime, json, os, re, sqlite3, sys
family, since = sys.argv[1], float(sys.argv[2])
home = os.path.expanduser("~")
runs = collections.Counter()
configured = [None, None]

def files(root, wanted):
    for folder, _, names in os.walk(root):
        for name in names:
            path = os.path.join(folder, name)
            if wanted(name):
                try:
                    if os.path.getmtime(path) >= since:
                        yield path
                except OSError:
                    pass

def lines(path):
    with open(path, errors="replace") as handle:
        for line in handle:
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if isinstance(item, dict):
                yield item

def at(value):
    try:
        return datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0

if family == "claude":
    # sdk-ts is the ACP adapter; `claude -p` probes are sdk-cli.
    for path in files(home + "/.claude/projects", lambda n: n.endswith(".jsonl")):
        for item in lines(path):
            model = (item.get("message") or {}).get("model") if item.get("type") == "assistant" else None
            if (model and model != "<synthetic>" and item.get("entrypoint") == "sdk-ts"
                    and not item.get("isSidechain") and at(item.get("timestamp")) >= since):
                runs[model, item.get("effort")] += 1
elif family == "codex":
    root = os.environ.get("CODEX_HOME") or home + "/.codex"
    # Codex keeps its own setting; it applies when buzz-acp sets none.
    try:
        with open(root + "/config.toml") as handle:
            top = re.split(r"(?m)^\s*\[", handle.read())[0]
        found = dict(re.findall(r'(?m)^(model|model_reasoning_effort)\s*=\s*"([^"]+)"', top))
        configured = [found.get("model"), found.get("model_reasoning_effort")]
    except OSError:
        pass
    for path in files(root + "/sessions", lambda n: n.endswith(".jsonl")):
        ours = False
        for item in lines(path):
            body = item.get("payload") or {}
            if item.get("type") == "session_meta":
                # Automatic reviews are subagents on their own small model.
                ours = body.get("originator") == "buzz-acp" and not isinstance(body.get("source"), dict)
            elif ours and item.get("type") == "turn_context" and at(item.get("timestamp")) >= since:
                runs[body.get("model"), body.get("effort")] += 1
elif family == "cursor":
    for path in files(home + "/.cursor/acp-sessions", lambda n: n == "store.db"):
        db = sqlite3.connect("file:" + path + "?mode=ro", uri=True, timeout=5)
        try:
            row = db.execute("select value from meta limit 1").fetchone()
            if not row:                       # just created, nothing ran yet
                continue
            # Replies carry no time. A session older than the period counts by
            # its last reply only: the file changed since, the rest may be old.
            older = json.loads(bytes.fromhex(row[0])).get("createdAt", 0) / 1000 < since
            replies = []
            for (blob,) in db.execute("select data from blobs order by rowid"):
                try:
                    item = json.loads(blob)
                except ValueError:            # binary index blobs
                    continue
                # Only the reply's own metadata: files and prompts can hold
                # the same words as text.
                if not isinstance(item, dict) or item.get("role") != "assistant":
                    continue
                parts = [p for p in item.get("content") or [] if isinstance(p, dict)]
                names = {((p.get("providerOptions") or {}).get("cursor") or {}).get("modelName")
                         for p in [item, *parts]} - {None}
                replies += sorted(names)
            for name in replies[-1:] if older else replies:
                runs[name, None] += 1
        finally:
            db.close()
elif family == "agy":
    # Helper conversations have transcripts too, on models agy picks itself.
    # The server log names the sessions buzz-acp sent messages to. Matching on
    # those, not on model switches, also catches a session never switched.
    ours = set()
    for path in files(home + "/.gemini", lambda n: n.startswith("acp-server-")):
        with open(path, errors="replace") as handle:
            ours.update(re.findall(r"Sending user message to conversation ([0-9a-f-]{36})", handle.read()))
    for path in files(home + "/.gemini", lambda n: n == "transcript.jsonl"):
        if not ours.intersection(path.split("/")):
            continue
        for item in lines(path):
            if item.get("type") == "PLANNER_RESPONSE" and item.get("model"):
                when = item.get("timestamp") or item.get("created_at") or item.get("createdAt")
                if when is None or at(when) >= since:
                    runs[item["model"], None] += 1
print(json.dumps({"runs": [[m, e, n] for (m, e), n in runs.items()], "configured": configured}))
'''


def words(text):
    return [w for w in re.split(r'[^a-z0-9.]+', text.lower().replace('.', '-')) if w]


def same_model(wanted, ran):
    """Does the logged name `ran` satisfy the setting `wanted`?"""
    base, _, options = wanted.partition('[')
    base, logged = words(base), words(ran)
    if not any(w.isdigit() for w in base) and len(base) == 1:
        return base[0] in logged              # a plain alias follows upgrades
    if logged[:len(base)] != base:
        return False
    rest = logged[len(base):]
    if not options:                           # only a release date may follow
        return all(w.isdigit() and len(w) == 8 for w in rest)
    chosen = dict(p.split('=', 1) for p in options.rstrip(']').split(',') if '=' in p)
    effort = chosen.get('reasoning_effort') or chosen.get('effort')
    return (not effort or effort in rest) and (chosen.get('fast') == 'true') == ('fast' in rest)


def judge(family, env, runs, configured=(None, None)):
    """(problems, summary) for one agent."""
    wanted = env.get('BUZZ_ACP_MODEL') or configured[0]
    effort = env.get('BUZZ_ACP_EFFORT_LEVEL') or configured[1]
    if not wanted:
        fixed = env.get('BUZZ_AGENT_MODEL') or env.get('OPENAI_COMPAT_MODEL') or env.get('OPENROUTER_MODEL')
        if fixed:
            return [], f'set to {fixed}; no log to check'
        return ['has no model set, so it runs whatever its CLI defaults to'], ''
    if family not in {'claude', 'codex', 'cursor', 'agy'}:
        return [], f'set to {wanted}; no log to check'
    if not runs:
        return [], f'set to {wanted}; no jobs in this period'
    problems = []
    for model, ran_effort, count in runs:
        if not same_model(wanted, model or ''):
            problems.append(f'is set to {wanted} but ran {model} ({count} replies)')
        elif effort and ran_effort and effort != ran_effort:
            problems.append(f'is set to {effort} effort but ran at {ran_effort} ({count} replies)')
    ran = ', '.join(f'{m}{" " + e if e else ""} x{n}' for m, e, n in runs)
    return problems, f'set to {wanted}{" " + effort if effort else ""}; ran {ran}'


def docker(*args, **kwargs):
    return subprocess.run(['docker', *args], capture_output=True, text=True, timeout=120, **kwargs)


def audit(name, hours):
    data = json.loads(docker('inspect', name).stdout)[0]
    env = dict(item.split('=', 1) for item in data['Config']['Env'] if '=' in item)
    labels = data['Config'].get('Labels') or {}
    family = labels.get('buzz.isolation.native') or labels.get('buzz.isolation.family') or 'other'
    if env.get('BUZZ_ACP_AGENT_COMMAND', '').endswith('buzz-agent'):
        family = 'buzz-agent'
    # Older turns may have run under an earlier setting.
    script = f'''
import datetime, sys, time
started = datetime.datetime.fromisoformat({data['State']['StartedAt'][:19] + '+00:00'!r}).timestamp()
sys.argv[1:] = [{family!r}, str(max(started, time.time() - {float(hours)} * 3600))]
''' + COLLECT
    out = docker('exec', '-i', name, 'timeout', '60', 'python3', '-I', '-', input=script)
    if out.returncode:
        reason = (out.stderr.strip().splitlines() or [f'exit {out.returncode}'])[-1][:160]
        return [f'could not be checked: {reason}'], ''
    found = json.loads(out.stdout)
    return judge(family, env, found['runs'], found['configured'])


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--hours', type=float, default=26)
    parser.add_argument('--all', action='store_true')
    parser.add_argument('agents', nargs='*')
    args = parser.parse_args()
    listed = docker('ps', '--format', '{{.Names}}', '--filter', f'name=^{PREFIX}')
    if listed.returncode:
        sys.exit('docker is not reachable')
    names = sorted(n for n in listed.stdout.split() if not args.agents or n[len(PREFIX):] in args.agents)
    failed = False
    for name in names:
        agent = name[len(PREFIX):]
        try:
            problems, summary = audit(name, args.hours)
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
            problems, summary = [f'could not be checked: {type(error).__name__}'], ''
        for problem in problems:
            print(f'{agent} {problem}')
        if args.all and not problems:
            print(f'{agent}: ok, {summary}')
        failed |= bool(problems)
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
