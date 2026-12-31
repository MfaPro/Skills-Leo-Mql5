#!/usr/bin/env python3
"""Install the shared market-guards header into MQL5/Include/mql5-skills.

`Modules/Risk.mqh` and `Modules/Execution.mqh` include it stdlib-style:

    #include <mql5-skills/market-guards.mqh>

Angle-bracket includes are resolved by MetaEditor against the terminal's
`MQL5/Include/` directory (quoted includes are resolved next to the including
file), so the canonical template
`skills/mql5/assets/templates/market-guards.mqh` must be copied there before
compiling. Re-run this script whenever that template changes.

Usage:
    uv run python Tools/install_guards.py
    uv run python Tools/install_guards.py --mql5-dir "/path/to/MQL5"
    uv run python Tools/install_guards.py --check      # fail if out of sync
"""

from __future__ import annotations

import argparse
import filecmp
import os
import shutil
import sys
from pathlib import Path

GUARD_NAME = "market-guards.mqh"
INCLUDE_SUBDIR = Path("mql5-skills")


def ea_root() -> Path:
    # .../skills/mql5/assets/experts/multi-fx-ea/
    return Path(__file__).resolve().parents[1]


def source_guard() -> Path:
    # .../skills/mql5/assets/templates/market-guards.mqh
    return ea_root().parent.parent / "templates" / GUARD_NAME


def project_root() -> Path:
    # .../skills/mql5/assets/experts/multi-fx-ea/Tools/install_guards.py
    return Path(__file__).resolve().parents[6]


def read_env_value(key: str) -> str:
    for directory in [Path.cwd(), Path(__file__).resolve().parent, project_root()]:
        env_file = directory / ".env"
        if not env_file.is_file():
            continue
        for line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = line.split("=", 1)
            if name.strip() == key:
                return value.strip().strip('"').strip("'")
    return ""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--mql5-dir",
        default=os.environ.get("MQL5_DIR") or read_env_value("MQL5_DIR"),
        help="terminal MQL5 directory (default: $MQL5_DIR or project .env)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify the installed copy matches the canonical template",
    )
    args = parser.parse_args()

    source = source_guard()
    if not source.is_file():
        raise SystemExit(f"canonical guard header not found: {source}")

    if not args.mql5_dir:
        raise SystemExit("pass --mql5-dir or set MQL5_DIR")
    mql5_dir = Path(args.mql5_dir).expanduser().resolve()
    if not mql5_dir.is_dir():
        raise SystemExit(f"MQL5 directory not found: {mql5_dir}")

    target_dir = mql5_dir / "Include" / INCLUDE_SUBDIR
    target = target_dir / GUARD_NAME

    if args.check:
        if not target.is_file():
            print(f"MISSING {target}")
            return 1
        if not filecmp.cmp(source, target, shallow=False):
            print(f"OUT OF SYNC {target} != {source}")
            return 1
        print(f"ok {target}")
        return 0

    target_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
    print(f"installed {source.name} -> {target} ({target.stat().st_size:,} bytes)")
    print("Recompile MultiFXEA.mq5 after changing the guard template.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
