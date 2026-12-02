"""Create a private Compose environment for a new installation."""
from pathlib import Path
import os
import secrets

root = Path(__file__).resolve().parent.parent
template = (root / ".env.example").read_text(encoding="utf-8")
lines = [
    line + secrets.token_hex(32) if line and not line.startswith("#") and line.endswith("=") else line
    for line in template.splitlines()
]
target = root / ".env"
try:
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
except FileExistsError:
    raise SystemExit(".env already exists; keep it and edit it for this deployment.")
with os.fdopen(fd, "w", encoding="utf-8") as stream:
    stream.write("\n".join(lines) + "\n")
print("Created .env. The first administrator needs its MC_SETUP_TOKEN.")
