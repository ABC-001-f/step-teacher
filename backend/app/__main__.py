"""``python -m app`` -> run the server on settings.host:settings.port."""
from __future__ import annotations

import uvicorn

from .config import settings


def main() -> None:
    settings.ensure_dirs()
    print(f"Step Teacher backend on {settings.base_url}  (projects: {settings.projects_dir})")
    uvicorn.run("app.main:app", host=settings.host, port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
