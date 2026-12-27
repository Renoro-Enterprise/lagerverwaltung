"""Einmalcodes zum Abtippen oder Scannen. Gespeichert wird immer nur der Hash."""

import hashlib
import secrets

LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # ohne 0/O, 1/I/L


def new(groups):
    return "-".join("".join(secrets.choice(LETTERS) for _ in range(4)) for _ in range(groups))


def digest(code):
    clean = "".join(c for c in str(code).upper() if c in LETTERS)
    return hashlib.sha256(clean.encode()).hexdigest()
