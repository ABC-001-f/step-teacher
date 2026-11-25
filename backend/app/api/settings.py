"""App settings (SQLite)."""
from __future__ import annotations

from fastapi import APIRouter, Body

from .. import db

router = APIRouter(prefix="/api/settings")


@router.get("")
def get_settings():
    return db.get_settings()


@router.put("")
def put_settings(partial: dict = Body(...)):
    partial = dict(partial)
    partial.pop("recentProjects", None)  # read-only
    return db.update_settings(partial)
