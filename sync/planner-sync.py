#!/usr/bin/env python3
"""Synchronize the planner and mirror its archive and history to the laptop."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile

FILE = "daily_planner.md"
COUNTER_FILE = "counter.csv"
COUNTER_HEADER = b"timestamp_utc,id\n"
GYM_FILE = "gym.csv"
REMOVED_FILE = "gym-removed.jsonl"
VISITS_FILE = "gym-visits.csv"
ARCHIVE_FILE = "archive.md"
REMOTE_REF = "refs/remotes/origin/main"
BASE_REF = "refs/planner/last-synced"
COUNTER_REF = "refs/planner/counter-synced"
GYM_REF = "refs/planner/gym-synced"
REMOVED_REF = "refs/planner/gym-removed-synced"
VISITS_REF = "refs/planner/visits-synced"
ARCHIVE_REF = "refs/planner/archive-synced"
MAX_BYTES = 128 * 1024
ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}


class SyncError(Exception):
    pass


def run(*command, data=None, check=True):
    result = subprocess.run(command, input=data, capture_output=True, timeout=30, env=ENV)
    if check and result.returncode:
        detail = result.stderr.decode(errors="replace").strip()
        raise SyncError(detail or f"{command[0]} exited with {result.returncode}")
    return result


def atomic_write(path, data, mode=0o600, expected=None, exclusive=False):
    fd, name = tempfile.mkstemp(prefix=".planner-sync-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            os.fchmod(file.fileno(), mode)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        if expected is not None and path.read_bytes() != expected:
            raise SyncError("The planner changed during sync. Retrying on the next run.")
        if exclusive:
            os.link(name, path)
        else:
            os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def merge(state, local, base, remote, *, diff3=False):
    with tempfile.TemporaryDirectory(dir=state) as temp:
        paths = [Path(temp) / name for name in ("laptop", "base", "phone")]
        for path, contents in zip(paths, (local, base, remote)):
            path.write_bytes(contents)
        options = ("--diff3",) if diff3 else ()
        result = run("git", "merge-file", "-p", *options, "-L", "Laptop", "-L",
                     "Last synced", "-L", "GitHub / iPhone", *paths, check=False)
        if result.returncode >= 128:
            raise SyncError("Git could not merge the planner.")
        return result.returncode == 0, result.stdout


def show_conflict(state, ref, local, base, remote, combined):
    path = state / "conflict"
    path.mkdir(mode=0o700, exist_ok=True)
    marker = ref + " " + hashlib.sha256(local).hexdigest()
    key = path / "revision"
    if key.exists() and key.read_text() == marker:
        return
    for name, contents in (
        ("laptop.md", local), ("last-synced.md", base),
        ("iphone.md", remote), ("review.md", combined),
    ):
        atomic_write(path / name, contents)
    atomic_write(key, marker.encode())
    print(f"Sync paused for conflicting edits. Review {path / 'review.md'}", flush=True)
    if shutil.which("notify-send"):
        run("notify-send", "Planner sync paused",
            f"Both devices edited the same lines. Review {path / 'review.md'}.", check=False)


def mirror_file(git, ref, target, filename, synced_ref, empty):
    remote = git("show", f"{ref}:{filename}", check=False)
    try:
        local = target.read_bytes()
    except FileNotFoundError:
        local = None
    if remote.returncode:
        if local not in (None, empty):
            raise SyncError(f"The local {filename} has no matching GitHub file.")
        return False
    if local is None:
        atomic_write(target, remote.stdout, exclusive=True)
    elif local != remote.stdout:
        base = git("show", f"{synced_ref}:{filename}", check=False)
        if base.returncode or base.stdout != local:
            raise SyncError(f"{filename} has local edits. The laptop copy was left in place.")
        atomic_write(target, remote.stdout, mode=stat.S_IMODE(target.stat().st_mode), expected=local)
    git("update-ref", synced_ref, ref)
    return True


def sync(source, state, remote_url, seed, resolve, date_normalizer=None, counter_source=None, gym_source=None,
         archive_source=None, visits_source=None):
    repo = state / "git"
    if not (repo / "HEAD").is_file():
        run("git", "init", "--bare", "--quiet", repo)

    def git(*args, data=None, check=True):
        return run("git", f"--git-dir={repo}", *args, data=data, check=check)

    git("fetch", "--quiet", "--no-tags", remote_url, f"refs/heads/main:{REMOTE_REF}")
    ref = git("rev-parse", REMOTE_REF).stdout.decode().strip()
    seed_counter = False
    if counter_source is not None:
        try:
            seed_counter = not mirror_file(git, ref, counter_source, COUNTER_FILE, COUNTER_REF, COUNTER_HEADER)
        except (SyncError, OSError) as error:
            print(f"Counter sync paused. {error}", file=sys.stderr, flush=True)
    if visits_source is not None:
        try:
            mirror_file(git, ref, visits_source, VISITS_FILE, VISITS_REF, b"date\n")
        except (SyncError, OSError) as error:
            print(f"Gym visit sync paused. {error}", file=sys.stderr, flush=True)
    if archive_source is not None:
        try:
            mirror_file(git, ref, archive_source, ARCHIVE_FILE, ARCHIVE_REF, b"")
        except (SyncError, OSError) as error:
            print(f"Archive sync paused. {error}", file=sys.stderr, flush=True)
    remote = git("show", f"{ref}:{FILE}").stdout
    local = source.read_bytes()
    if max(len(local), len(remote)) > MAX_BYTES:
        raise SyncError("Planner exceeds 128 KiB; changes were left in place.")
    for content in (local, remote):
        try:
            content.decode("utf-8")
        except UnicodeDecodeError as error:
            raise SyncError("Planner must be saved as UTF-8.") from error

    base_ref = git("rev-parse", "--verify", BASE_REF, check=False)
    if base_ref.returncode:
        if seed:
            git("merge-base", "--is-ancestor", seed, ref)
            git("update-ref", BASE_REF, seed)
        elif local == remote:
            git("update-ref", BASE_REF, ref)
        else:
            raise SyncError("First sync needs a common Git revision.")
    conflict = state / "conflict"
    if resolve:
        revision = conflict / "revision"
        if not revision.exists() or revision.read_text().split()[0] != ref:
            raise SyncError("The phone version has changed since the conflict was recorded. Review the newest conflict first.")
        git("update-ref", BASE_REF, ref)

    base = git("show", f"{BASE_REF}:{FILE}").stdout
    if local == remote or remote == base:
        combined = local
    elif local == base:
        combined = remote
    else:
        clean, combined = merge(state, local, base, remote, diff3=True)
        if not clean:
            show_conflict(state, ref, local, base, remote, combined)
            return

    if len(combined) > MAX_BYTES:
        raise SyncError("Merged planner exceeds 128 KiB; changes were left in place.")
    dates_changed = False
    write_gym = False
    removed_rows = b""
    if gym_source is not None:
        request = json.dumps({"previous": remote.decode(), "proposed": combined.decode()}).encode()
        formatted = json.loads(run(*date_normalizer, "--with-gym-changes", data=request).stdout)
        normalized = formatted["text"].encode()
        if len(normalized) > MAX_BYTES:
            raise SyncError("Canonical dates would exceed the planner's size limit.")
        dates_changed = normalized != combined
        combined = normalized
        gym_header = formatted["gymHeader"].encode()
        gym_rows = formatted["gymRows"].encode()
        has_gym = mirror_file(git, ref, gym_source, GYM_FILE, GYM_REF, gym_header)
        write_gym = not has_gym or bool(gym_rows)
        removed_rows = formatted["removedRows"].encode()
        removed_source = gym_source.with_name(REMOVED_FILE)
        has_removed = mirror_file(git, ref, removed_source, REMOVED_FILE, REMOVED_REF, b"")
    elif date_normalizer:
        try:
            normalized = run(*date_normalizer, data=combined).stdout
            if len(normalized) > MAX_BYTES:
                raise SyncError("Canonical dates would exceed the planner's size limit.")
            dates_changed = normalized != combined
            combined = normalized
        except (SyncError, OSError, subprocess.TimeoutExpired) as error:
            print(f"Date conversion unavailable. Syncing the planner as written. {error}", file=sys.stderr, flush=True)
    if combined != local:
        mode = stat.S_IMODE(source.stat().st_mode)
        atomic_write(source, combined, mode=mode, expected=local)
        message = "Updated the laptop planner with canonical dates." if dates_changed else "Applied GitHub edits to the laptop planner."
        print(message, flush=True)
    if source.read_bytes() != combined:
        raise SyncError("The planner changed during sync. Retrying on the next run.")
    git("update-ref", BASE_REF, ref)
    if combined != remote or seed_counter or write_gym:
        paths = set(git("ls-tree", "--name-only", ref).stdout.splitlines())
        known_paths = {path.encode() for path in (FILE, COUNTER_FILE, GYM_FILE, REMOVED_FILE, VISITS_FILE, ARCHIVE_FILE)}
        if FILE.encode() not in paths or not paths <= known_paths:
            raise SyncError("Unexpected files in the planner sync repository.")
        counter_entry = git("ls-tree", ref, "--", COUNTER_FILE).stdout
        gym_entry = git("ls-tree", ref, "--", GYM_FILE).stdout
        removed_entry = git("ls-tree", ref, "--", REMOVED_FILE).stdout
        visits_entry = git("ls-tree", ref, "--", VISITS_FILE).stdout
        archive_entry = git("ls-tree", ref, "--", ARCHIVE_FILE).stdout
        if seed_counter:
            counter_blob = git("hash-object", "-w", "--stdin", data=COUNTER_HEADER).stdout.strip()
            counter_entry = b"100644 blob " + counter_blob + b"\t" + COUNTER_FILE.encode() + b"\n"
        if write_gym:
            history = git("show", f"{ref}:{GYM_FILE}").stdout if has_gym else gym_header
            gym_blob = git("hash-object", "-w", "--stdin", data=history.rstrip(b"\r\n") + b"\n" + gym_rows).stdout.strip()
            gym_entry = b"100644 blob " + gym_blob + b"\t" + GYM_FILE.encode() + b"\n"
        if removed_rows:
            removed = git("show", f"{ref}:{REMOVED_FILE}").stdout if has_removed else b""
            records = (removed.rstrip(b"\r\n") + b"\n" if removed else b"") + removed_rows
            removed_blob = git("hash-object", "-w", "--stdin", data=records).stdout.strip()
            removed_entry = b"100644 blob " + removed_blob + b"\t" + REMOVED_FILE.encode() + b"\n"
        blob = git("hash-object", "-w", "--stdin", data=combined).stdout.strip()
        planner_entry = b"100644 blob " + blob + b"\t" + FILE.encode() + b"\n"
        entries = counter_entry + gym_entry + removed_entry + visits_entry + archive_entry + planner_entry
        new_tree = git("mktree", data=entries).stdout.decode().strip()
        commit = git("commit-tree", new_tree, "-p", ref, "-m", "Sync planner from laptop").stdout.decode().strip()
        git("push", "--quiet", remote_url, f"{commit}:refs/heads/main")
        git("update-ref", BASE_REF, commit)
        if seed_counter:
            mirror_file(git, commit, counter_source, COUNTER_FILE, COUNTER_REF, COUNTER_HEADER)
        if write_gym:
            mirror_file(git, commit, gym_source, GYM_FILE, GYM_REF, gym_header)
        if removed_rows:
            mirror_file(git, commit, removed_source, REMOVED_FILE, REMOVED_REF, b"")
        print("Pushed laptop edits to GitHub.", flush=True)
    if conflict.exists():
        shutil.rmtree(conflict)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, required=True)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--remote", required=True)
    parser.add_argument("--counter-file", type=Path, help="Mirror the app's counter history to this CSV")
    parser.add_argument("--gym-file", type=Path, help="Record gym measurement changes and mirror the history to this CSV")
    parser.add_argument("--visits-file", type=Path, help="Mirror recorded gym visit dates to this CSV")
    parser.add_argument("--archive-file", type=Path, help="Mirror archived notes to this Markdown file")
    parser.add_argument("--date-normalizer", nargs=2, metavar=("NODE", "SCRIPT"),
                        help="Run the shared date formatter on the merged planner before saving")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--seed", help="Common first Git commit, if needed")
    modes.add_argument("--resolve", action="store_true", help="Use the reviewed laptop file to resolve the recorded conflict")
    args = parser.parse_args()
    if args.gym_file and not args.date_normalizer:
        parser.error("--gym-file requires --date-normalizer")
    os.umask(0o077)
    args.state.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (args.state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            sync(args.file, args.state, args.remote, args.seed, args.resolve, args.date_normalizer,
                 args.counter_file, args.gym_file, args.archive_file, args.visits_file)
        except (SyncError, OSError, subprocess.TimeoutExpired) as error:
            parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
