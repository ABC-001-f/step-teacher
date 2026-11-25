import dataclasses
import os
import sys
import tempfile
from pathlib import Path

import pytest

# Isolate from the user's real projects/data before the app is imported.
_SESSION_TMP = Path(tempfile.mkdtemp(prefix="stepteacher_tests_"))
os.environ["STEP_TEACHER_PROJECTS"] = str(_SESSION_TMP / "projects")
os.environ["STEP_TEACHER_DATA"] = str(_SESSION_TMP / "data")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import config  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_settings(tmp_path, monkeypatch):
    """Each test gets its own projects/data folders."""
    new = dataclasses.replace(
        config.settings,
        projects_dir=tmp_path / "projects",
        data_dir=tmp_path / "data",
    )
    new.ensure_dirs()
    monkeypatch.setattr(config, "settings", new)
    from app import storage

    storage._locks.clear()
    yield new


@pytest.fixture
def client(isolated_settings):
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c


def pytest_configure(config):
    config.addinivalue_line("markers", "network: needs internet access (skipped when offline)")


def online(host: str, port: int = 443) -> bool:
    import socket

    try:
        with socket.create_connection((host, port), timeout=4):
            return True
    except OSError:
        return False
