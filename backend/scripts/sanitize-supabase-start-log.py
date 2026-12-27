#!/usr/bin/env python3
"""Print a bounded, credential-redacted Supabase CLI startup log."""

from pathlib import Path
import re
import sys


JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\b")
BEARER = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{16,}")
SUPABASE_KEY = re.compile(r"(?i)\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}\b")
DATABASE_URL = re.compile(r"(?i)(postgres(?:ql)?://[^:/\s]+:)[^@\s/]+@")
ASSIGNMENT = re.compile(
    r"""(?ix)
    (["']?(?:service[_ -]?role(?:[_ -]?key)?|anon[_ -]?key|jwt[_ -]?secret|
    access[_ -]?token|refresh[_ -]?token|auth[_ -]?token|password|secret)["']?
    \s*[:=]\s*["']?)
    ([^"'\s,;}]+)
    (["']?)
    """
)


def sanitize(text: str) -> str:
    text = JWT.sub("[REDACTED_JWT]", text)
    text = BEARER.sub("Bearer [REDACTED]", text)
    text = SUPABASE_KEY.sub("[REDACTED_SUPABASE_KEY]", text)
    text = DATABASE_URL.sub(r"\1[REDACTED]@", text)
    return ASSIGNMENT.sub(r"\1[REDACTED]\3", text)


def main() -> int:
    if len(sys.argv) != 2:
        print(f"usage: {Path(sys.argv[0]).name} LOGFILE", file=sys.stderr)
        return 2
    lines = sanitize(Path(sys.argv[1]).read_text(errors="replace")).splitlines()
    if len(lines) > 240:
        lines = lines[:40] + ["[... middle of sanitized startup log omitted ...]"] + lines[-200:]
    if lines:
        sys.stdout.write("\n".join(lines) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
