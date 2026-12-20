"""Read named Git evidence without changing the checkout or fetching unrelated blobs."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from utilities.publication_request import Entry, IntegrityError


class Repository:
    """All Git calls are literal and lazy fetching is opt-in."""

    def __init__(self, repo: Path, *, git_dir: Path | None = None) -> None:
        self.repo = repo
        self.git_dir = git_dir
        self._entries: dict[tuple[str, str], Entry | None] = {}

    def prime(self, tree: str, paths: set[str]) -> None:
        """Read only named entries, in bounded argv batches."""
        batch: list[str] = []
        size = 0
        for path in sorted(paths):
            if size + len(path) > 16000 and batch:
                self._prime_batch(tree, batch)
                batch, size = [], 0
            batch.append(path)
            size += len(path) + 1
        if batch:
            self._prime_batch(tree, batch)

    def _prime_batch(self, tree: str, paths: list[str]) -> None:
        for path in paths:
            self._entries[tree, path] = None
        for line in self.git("ls-tree", "-z", tree, "--", *paths).split("\0"):
            if line:
                metadata, name = line.split("\t", 1)
                mode, _, oid = metadata.split()
                self._entries[tree, name] = Entry(mode, oid)

    def run(
        self,
        *args: str,
        data: bytes | None = None,
        fetches: bool = False,
    ) -> subprocess.CompletedProcess[bytes]:
        env = dict(os.environ)
        env.pop("GIT_INDEX_FILE", None)
        if not fetches:
            env["GIT_NO_LAZY_FETCH"] = "1"
        else:
            env.pop("GIT_NO_LAZY_FETCH", None)
        return subprocess.run(
            [
                "git",
                *(("--git-dir", str(self.git_dir)) if self.git_dir is not None else ()),
                "--literal-pathspecs",
                *args,
            ],
            input=data,
            cwd=self.repo,
            capture_output=True,
            env=env,
            check=False,
        )

    def git(
        self,
        *args: str,
        data: bytes | None = None,
        fetches: bool = False,
    ) -> str:
        done = self.run(*args, data=data, fetches=fetches)
        if done.returncode:
            raise RuntimeError(f"git {args[0]}: {done.stderr.decode('utf-8', errors='replace')}")
        return done.stdout.decode("utf-8")

    def entry(self, tree: str, path: str) -> Entry | None:
        if (tree, path) in self._entries:
            return self._entries[tree, path]
        listed = self.git("ls-tree", "-z", tree, "--", path).split("\0")
        for line in listed:
            if line:
                metadata, name = line.split("\t", 1)
                if name == path:
                    mode, _, oid = metadata.split()
                    entry = Entry(mode, oid)
                    self._entries[tree, path] = entry
                    return entry
        self._entries[tree, path] = None
        return None

    def index_entry(self, path: str) -> Entry | None:
        listed = self.git("ls-files", "--stage", "-z", "--", path)
        for line in listed.split("\0"):
            if not line:
                continue
            metadata, name = line.split("\t", 1)
            if name == path:
                mode, oid, stage = metadata.split()
                if stage != "0":
                    raise IntegrityError("named output has an unresolved index entry", (path,))
                return Entry(mode, oid)
        return None

    def blob(self, oid: str, *, fetches: bool = False) -> bytes:
        done = self.run("cat-file", "blob", oid, fetches=fetches)
        if done.returncode:
            raise RuntimeError(f"required blob {oid} is not materialized")
        return done.stdout
