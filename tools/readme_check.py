"""Copy every command out of README.md and run it, verbatim, in order, in an empty directory.

This is the check that the page is true rather than merely well written. It is not part of
the unit suite: it needs the network, and the suite must never do that.

    python3 tools/readme_check.py              # every command, verbatim (needs the network)
    python3 tools/readme_check.py --offline    # no network: parsing and the local commands

What it does
  * reads README.md from this checkout
  * takes every ```sh block, in the order they appear on the page
  * runs the lines in one shell, in a fresh temporary directory with an empty HOME, so the
    run starts on a machine that has never seen EON
  * checks each command's output against what the page says that command produces

Two substitutions, both of them the page's own rules:
  GOAL_ID            -> the id printed by `python3 -m eon goal list`, as the page says
  (nothing else)     -> every other character is run as written, including the `...` in
                        `export EON_MODEL_API_KEY=...`, which is why the two agent examples
                        are expected to fail the way the page says a bad key fails
"""
from __future__ import annotations

import contextlib
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# command fragment -> a pattern that must appear in that command's output
EXPECT = [
    ("cd ", None),                     # a directory change has no output
    ("export ", None),                 # an export has no output
    ("git clone", r"Cloning into"),
    ("goal add", r"goal added: goal_[0-9a-f]{12}"),
    ("tick --force --goal", r"Did:\s+Checked|Found:\s+(Nothing new|First look)"),
    ("--wikipedia", r"goal added: goal_"),
    ("--feed", r"goal added: goal_"),
    ("eon tick", r"(Did:\s+|nothing due)"),
    ("goal list", r"goal_[0-9a-f]{12}\s+RUNNING"),
    ("report GOAL_ID", r"Did:\s+"),
    ("eon status", r"audit_chain_ok: True"),
    ("evidence list", r"ev_[0-9a-f]{12}"),
    ("resume GOAL_ID", r"folder and ledger agree"),
    ("eon capabilities", r"IMPLEMENTED"),
    ("agent --prices", r"gpt-6\.2-sol"),
    ("agent --resume", r"FAILED|DONE"),
    ('agent "Check Hacker News', r"HTTP 401"),
    ("agent --model llama", r"HTTP 401"),
    ("unittest discover", r"Ran \d+ tests"),
    ("agent_red_green.py", r"every behaviour has a test"),
    ("pip install", r"."),
]


LOCAL_ONLY = ("eon capabilities", "agent --prices", "unittest discover", "agent_red_green.py")
NO_OUTPUT = ("cd ", "export ", "git clone", "pip install")


def offline(readme: str) -> int:
    """No network. Two static rules and the commands whose output needs nothing but this tree.

    Static rule 1: no bare `eon` command. The page installs nothing, so `eon anchor` as typed
    is "command not found", and that is exactly the fault this file exists to catch.
    Static rule 2: the CLI's own parser accepts every `python3 -m eon ...` line. That catches
    a flag that does not exist or a subcommand that moved, without running anything.
    """
    import shlex
    sys.path.insert(0, ROOT)
    from eon.cli import build_parser
    parser = build_parser()
    problems, commands = [], []
    for block in sh_blocks(readme):
        for line in block.splitlines():
            if line.strip() and not line.strip().startswith("#"):
                commands.append(line)
    for command in commands:
        bare = command.split("  #")[0].strip()
        if bare == "eon" or bare.startswith("eon "):
            problems.append((command, "a bare `eon` command: nothing installs that on the PATH", ""))
        elif bare.startswith("python3 -m eon"):
            for part in bare.split("&&"):          # a shell runs both halves; check both
                part = part.strip()
                if not part.startswith("python3 -m eon"):
                    continue
                tokens = shlex.split(part)[3:]
                try:
                    with contextlib.redirect_stderr(io.StringIO()):
                        parser.parse_args(tokens)
                except SystemExit:
                    problems.append((command, "the CLI does not accept these arguments", ""))
    work = tempfile.mkdtemp(prefix="eon-readme-offline-")
    home = os.path.join(work, "home")
    os.makedirs(home)
    try:
        for command in commands:
            bare = command.split("  #")[0].strip()
            if not any(fragment in bare for fragment in LOCAL_ONLY):
                continue
            want = None
            for fragment, pattern in EXPECT:
                if fragment in bare:
                    want = pattern
                    break
            run = subprocess.run(["/bin/bash", "-c", bare], cwd=ROOT,
                                 env={"PATH": os.environ["PATH"], "HOME": home},
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
            if want and not re.search(want, run.stdout):
                problems.append((command, want, run.stdout.strip()[:400]))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(f"offline: {len(commands)} commands on the page, "
          f"{sum(1 for c in commands if any(f in c for f in LOCAL_ONLY))} run here")
    for command, want, got in problems:
        print(f"\nPROBLEM  {command}\n  expected /{want}/\n  got      {got}")
    print("\nthe page's commands parse and the local ones produce what it says" if not problems
          else f"\n{len(problems)} problem(s)")
    return 0 if not problems else 1


def sh_blocks(text: str):
    return re.findall(r"```sh\n(.*?)```", text, re.S)


def main() -> int:
    readme = open(os.path.join(ROOT, "README.md"), encoding="utf-8").read()
    if "--offline" in sys.argv:
        return offline(readme)
    blocks = sh_blocks(readme)
    if not blocks:
        print("no ```sh blocks found in README.md")
        return 1
    work = tempfile.mkdtemp(prefix="eon-readme-")
    home = os.path.join(work, "home")
    os.makedirs(home)
    try:
        # one shell, so `cd EON` carries into the next command exactly as it does for a reader
        script = ["set +e"]
        for bi, block in enumerate(blocks, 1):
            for li, line in enumerate(block.splitlines(), 1):
                if not line.strip() or line.strip().startswith("#"):
                    continue
                script.append(f'echo "@@@ {bi}.{li}"')
                script.append(line)
                script.append('echo "@@@ rc=$?"')
        run = subprocess.run(["/bin/bash", "-c", "\n".join(script)], cwd=work,
                             env={"PATH": os.environ["PATH"], "HOME": home, "TERM": "dumb"},
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600)
        out = run.stdout

        # split the transcript into (block.line, command output)
        parts = re.split(r"@@@ (\d+\.\d+)\n", out)
        results = []
        for i in range(1, len(parts) - 1, 2):
            tag, body = parts[i], parts[i + 1]
            body = body.split("@@@ rc=")[0]
            results.append((tag, body))

        # the goal id, as the page says it comes from goal list
        goal_ids = re.findall(r"(goal_[0-9a-f]{12})", out)
        goal_id = goal_ids[0] if goal_ids else ""

        commands = []
        for block in blocks:
            for line in block.splitlines():
                if line.strip() and not line.strip().startswith("#"):
                    commands.append(line)

        problems, checked = [], 0
        for (tag, body), command in zip(results, commands):
            resolved = command.replace("GOAL_ID", goal_id)
            # the commands were run as written; GOAL_ID only appears in the two commands that
            # the page defines it for, so re-run those with the id to get their real output
            if "GOAL_ID" in command and goal_id:
                rr = subprocess.run(["/bin/bash", "-c", resolved], cwd=os.path.join(work, "EON") if os.path.isdir(os.path.join(work, "EON")) else work,
                                    env={"PATH": os.environ["PATH"], "HOME": home}, stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, text=True, timeout=120)
                body = rr.stdout
            bare = command.split("  #")[0].rstrip()   # the page's inline comments are not shell
            want, found_expectation = None, False
            for fragment, pattern in EXPECT:
                if fragment in bare or (fragment in command and not bare):
                    want, found_expectation = pattern, True
                    break
            checked += 1
            if want and not re.search(want, body):
                problems.append((command, want, body.strip()[:400]))
            if not found_expectation:
                problems.append((command, "(no expectation written for this command)", body.strip()[:200]))
        print(f"read {len(blocks)} shell blocks, {checked} commands, from README.md")
        for command, want, got in problems:
            print(f"\nPROBLEM  {command}\n  expected /{want}/\n  got      {got}")
        print("\nall commands produce what the page says" if not problems else f"\n{len(problems)} problem(s)")
        return 0 if not problems else 1
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
