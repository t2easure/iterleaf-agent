import shutil, sys
from pathlib import Path
import pytest
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    for f in ("sample.json", "events.json"):
        shutil.copy(ROOT / "data" / f, tmp_path / f)
    monkeypatch.setenv("ITERLEAF_DATA", str(tmp_path))
    monkeypatch.setenv("ITERLEAF_OUT", str(tmp_path / "out"))
    monkeypatch.setenv("ITERLEAF_RUNS", str(tmp_path / "runs"))
    monkeypatch.setenv("ITERLEAF_LEDGER", str(tmp_path / "runs" / "api_ledger.jsonl"))
    from iterleaf_agent import tools
    tools.reset()
