"""Offline S6 rehearsal with synthetic data only. Run on the demonstration host."""

import argparse
import hashlib
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from netguard.assistance import suggest_owner

MODEL = ROOT / "models/qwen-005.gguf"
DIGEST = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"
IMAGE = "ghcr.io/ggml-org/llama.cpp@sha256:bb4deab99dcaf6d19d27a04b27b11e387721426482e95cf1cc8943c28975433d"


def infer(prompt):
    """Verify weights before starting a disposable, networkless CPU process."""
    with MODEL.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != DIGEST:
            raise ValueError("Unexpected model")
    name = "ng-rehearsal-" + uuid4().hex
    message = "<|im_start|>user\n" + prompt + "<|im_end|>\n<|im_start|>assistant\n"
    command = [
        "docker",
        "run",
        "--rm",
        "--pull=never",
        "--name",
        name,
        "--network",
        "none",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--read-only",
        "--tmpfs",
        "/tmp",
        "--memory",
        "2g",
        "--cpus",
        "4",
        "-v",
        f"{MODEL}:/model.gguf:ro",
        "--entrypoint",
        "/app/llama-completion",
        IMAGE,
        "-m",
        "/model.gguf",
        "-c",
        "1024",
        "-n",
        "80",
        "-t",
        "4",
        "--temp",
        "0",
        "--no-display-prompt",
        "--no-conversation",
        "--grammar",
        'root ::= [A-Z] [a-zA-Z ,\'-]{10,180} "."',
        "-p",
        message,
    ]
    try:
        output = subprocess.run(
            command, check=True, capture_output=True, timeout=100
        ).stdout.decode()
        # llama-completion appends this marker to a completed generation.
        return output.strip().removesuffix(" [end of text]")
    except subprocess.TimeoutExpired as exc:
        subprocess.run(
            ["docker", "rm", "-f", name], check=False, capture_output=True, timeout=15
        )
        raise TimeoutError from exc
    except subprocess.CalledProcessError as exc:
        print(exc.stderr.decode(errors="replace")[-350:], file=sys.stderr)
        raise ValueError from exc


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", action="store_true")
    start = time.monotonic()
    review = parser.parse_args().review
    result = suggest_owner(infer)
    print(result.status, round(time.monotonic() - start, 2), "seconds")
    if result.text is None:
        return 1
    print(result.text)
    if review:
        include = (
            input("Include in synthetic preview only? [y/N] ").strip().lower() == "y"
        )
        print("Preview:", result.text if include else "Excluded")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
