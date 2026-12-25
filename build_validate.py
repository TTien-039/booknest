"""Compatibility entry point for the BookNest static validator."""
from pathlib import Path
import subprocess
import sys

base = Path(__file__).resolve().parent
validator = base / 'scripts' / 'validate_project.py'
result = subprocess.run([sys.executable, str(validator)], text=True)
raise SystemExit(result.returncode)
