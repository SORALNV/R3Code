#!/usr/bin/env python3
"""Create and sign R3Code updater keys and release manifests.

The updater plugin verifies Tauri-style minisign signatures. This script only
needs Python's standard library and the openssl command line tool.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time

KEY_ALGORITHM = b"ED"


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def run_openssl(args: list[str], stdin: bytes | None = None) -> bytes:
    result = subprocess.run(
        ["openssl", *args],
        input=stdin,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode != 0:
        sys.stderr.write(result.stderr.decode("utf-8", "replace"))
        raise SystemExit(f"openssl failed: {' '.join(args)}")
    return result.stdout


def public_key_raw(key_path: pathlib.Path) -> bytes:
    der = run_openssl(
        ["pkey", "-in", str(key_path), "-pubout", "-outform", "DER"]
    )
    if len(der) < 32:
        raise SystemExit("openssl did not return an Ed25519 public key")
    return der[-32:]


def key_id(public_raw: bytes) -> bytes:
    return hashlib.blake2b(public_raw, digest_size=8).digest()


def public_key_file(key_path: pathlib.Path) -> str:
    public_raw = public_key_raw(key_path)
    identifier = key_id(public_raw)
    encoded = b64(b"Ed" + identifier + public_raw)
    return (
        f"untrusted comment: minisign public key: {identifier.hex().upper()}\n"
        f"{encoded}\n"
    )


def tauri_public_key(key_path: pathlib.Path) -> str:
    return b64(public_key_file(key_path).encode("utf-8"))


def openssl_sign(key_path: pathlib.Path, message: bytes) -> bytes:
    with tempfile.TemporaryDirectory() as directory:
        message_path = pathlib.Path(directory) / "message"
        signature_path = pathlib.Path(directory) / "signature"
        message_path.write_bytes(message)
        run_openssl(
            [
                "pkeyutl",
                "-sign",
                "-rawin",
                "-inkey",
                str(key_path),
                "-in",
                str(message_path),
                "-out",
                str(signature_path),
            ]
        )
        signature = signature_path.read_bytes()
    if len(signature) != 64:
        raise SystemExit("openssl returned an unexpected Ed25519 signature length")
    return signature


def verify_signature(key_path: pathlib.Path, message: bytes, signature: bytes) -> None:
    public_pem = run_openssl(
        ["pkey", "-in", str(key_path), "-pubout", "-outform", "PEM"]
    )
    with tempfile.TemporaryDirectory() as directory:
        public_path = pathlib.Path(directory) / "public.pem"
        message_path = pathlib.Path(directory) / "message"
        signature_path = pathlib.Path(directory) / "signature"
        public_path.write_bytes(public_pem)
        message_path.write_bytes(message)
        signature_path.write_bytes(signature)
        run_openssl(
            [
                "pkeyutl",
                "-verify",
                "-rawin",
                "-pubin",
                "-inkey",
                str(public_path),
                "-in",
                str(message_path),
                "-sigfile",
                str(signature_path),
            ]
        )


def sign_archive(key_path: pathlib.Path, archive: pathlib.Path, version: str) -> str:
    data = archive.read_bytes()
    # Tauri/minisign signs the BLAKE2b-512 digest in pre-hashed (ED) mode.
    digest = hashlib.blake2b(data, digest_size=64).digest()
    signature = openssl_sign(key_path, digest)
    public_raw = public_key_raw(key_path)
    identifier = key_id(public_raw)
    trusted_comment = (
        f"timestamp:{int(time.time())}\tfile:{archive.name}\tversion:{version}"
    )
    global_signature = openssl_sign(
        key_path, signature + trusted_comment.encode("utf-8")
    )
    verify_signature(key_path, digest, signature)
    verify_signature(
        key_path, signature + trusted_comment.encode("utf-8"), global_signature
    )
    return (
        "untrusted comment: signature from R3Code updater key\n"
        f"{b64(KEY_ALGORITHM + identifier + signature)}\n"
        f"trusted comment: {trusted_comment}\n"
        f"{b64(global_signature)}\n"
    )


def write_key(path: pathlib.Path) -> None:
    if path.exists():
        raise SystemExit(f"key already exists: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    run_openssl(["genpkey", "-algorithm", "ED25519", "-out", str(path)])
    os.chmod(path, 0o600)
    public_path = path.with_suffix(".pub")
    public_path.write_text(public_key_file(path), encoding="utf-8")
    os.chmod(public_path, 0o644)


def release_manifest(
    version: str,
    notes: str,
    url: str,
    signature_file: pathlib.Path,
) -> dict:
    signature = b64(signature_file.read_text(encoding="utf-8").encode("utf-8"))
    platform = {"signature": signature, "url": url}
    return {
        "version": version,
        "notes": notes,
        "pub_date": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "platforms": {
            "darwin-aarch64-app": platform,
            "darwin-aarch64": platform,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)

    keygen = subparsers.add_parser("keygen")
    keygen.add_argument("--key", type=pathlib.Path, required=True)

    pubkey = subparsers.add_parser("pubkey")
    pubkey.add_argument("--key", type=pathlib.Path, required=True)

    sign = subparsers.add_parser("sign")
    sign.add_argument("--key", type=pathlib.Path, required=True)
    sign.add_argument("--version", required=True)
    sign.add_argument("--file", type=pathlib.Path, required=True)
    sign.add_argument("--sig", type=pathlib.Path, required=True)

    manifest = subparsers.add_parser("manifest")
    manifest.add_argument("--version", required=True)
    manifest.add_argument("--notes-file", type=pathlib.Path)
    manifest.add_argument("--url", required=True)
    manifest.add_argument("--sig", type=pathlib.Path, required=True)
    manifest.add_argument("--out", type=pathlib.Path, required=True)

    args = parser.parse_args()
    if args.command == "keygen":
        write_key(args.key)
        print(tauri_public_key(args.key))
    elif args.command == "pubkey":
        print(tauri_public_key(args.key))
    elif args.command == "sign":
        signature = sign_archive(args.key, args.file, args.version)
        args.sig.write_text(signature, encoding="utf-8")
        print(f"signed {args.file} -> {args.sig}")
    elif args.command == "manifest":
        notes = (
            args.notes_file.read_text(encoding="utf-8")
            if args.notes_file is not None
            else f"R3Code {args.version}"
        )
        document = release_manifest(args.version, notes, args.url, args.sig)
        args.out.write_text(
            json.dumps(document, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
