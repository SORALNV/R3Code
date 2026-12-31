#!/usr/bin/env python3
"""Version helpers used by the R3Code release workflow."""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent


def current_version() -> str:
    config = json.loads((ROOT / "tauri.conf.json").read_text(encoding="utf-8"))
    return str(config["version"])


def parse_version(value: str) -> tuple[int, int, int]:
    match = re.fullmatch(r"(?:r3code-v)?(\d+)\.(\d+)\.(\d+)", value.strip())
    if match is None:
        raise SystemExit(f"unsupported R3Code version: {value}")
    return tuple(int(part) for part in match.groups())


def bump_patch(version: tuple[int, int, int]) -> tuple[int, int, int]:
    major, minor, patch = version
    return major, minor, patch + 1


def latest_tag(tags: list[str]) -> str:
    versions = []
    for tag in tags:
        if re.fullmatch(r"r3code-v\d+\.\d+\.\d+", tag):
            versions.append((parse_version(tag), tag))
    return max(versions)[1] if versions else ""


def next_version(latest: str) -> str:
    current = current_version()
    latest_tuple = parse_version(latest) if latest else (0, 0, 0)
    current_tuple = parse_version(current)
    if current_tuple > latest_tuple:
        return current
    return ".".join(str(part) for part in bump_patch(max(current_tuple, latest_tuple)))


def replace_once(path: pathlib.Path, pattern: str, replacement: str) -> None:
    text = path.read_text(encoding="utf-8")
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.MULTILINE)
    if count != 1:
        raise SystemExit(f"could not update {path} with {pattern!r}")
    path.write_text(updated, encoding="utf-8")


def bump_version(version: str) -> None:
    parse_version(version)
    replace_once(
        ROOT / "tauri.conf.json",
        r'^  "version": "[^"]+",',
        f'  "version": "{version}",',
    )
    replace_once(
        ROOT / "Cargo.toml",
        r'^version = "[^"]+"',
        f'version = "{version}"',
    )
    replace_once(
        ROOT / "Cargo.lock",
        r'^name = "r3code"\nversion = "[^"]+"',
        f'name = "r3code"\nversion = "{version}"',
    )
    package = (ROOT / "package.sh").read_text(encoding="utf-8")
    match = re.search(r"^add CFBundleVersion (\d+)$", package, re.MULTILINE)
    if match is None:
        raise SystemExit("could not find CFBundleVersion in package.sh")
    build_number = int(match.group(1)) + 1
    package = re.sub(
        r"^add CFBundleVersion \d+$",
        f"add CFBundleVersion {build_number}",
        package,
        count=1,
        flags=re.MULTILINE,
    )
    (ROOT / "package.sh").write_text(package, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("version")
    subparsers.add_parser("latest-tag")
    next_parser = subparsers.add_parser("next-version")
    next_parser.add_argument("--latest", default="")
    bump_parser = subparsers.add_parser("bump")
    bump_parser.add_argument("--version", required=True)
    args = parser.parse_args()
    if args.command == "version":
        print(current_version())
    elif args.command == "latest-tag":
        print(latest_tag([line.strip() for line in sys.stdin if line.strip()]))
    elif args.command == "next-version":
        print(next_version(args.latest))
    elif args.command == "bump":
        bump_version(args.version)
        print(args.version)


if __name__ == "__main__":
    sys.exit(main())
