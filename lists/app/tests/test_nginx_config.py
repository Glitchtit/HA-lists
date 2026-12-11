"""HA-lists — nginx.conf.template must not refuse uploads the backend accepts."""

from __future__ import annotations

import re
from pathlib import Path

import routers.boards as boards

_TEMPLATE = Path(__file__).resolve().parents[2] / "nginx.conf.template"

_MULTIPLIERS = {"": 1, "k": 1024, "K": 1024, "m": 1024**2, "M": 1024**2}


class TestNginxConfig:
    def test_nginx_body_limit_allows_backend_upload_cap(self):
        text = _TEMPLATE.read_text()
        match = re.search(r"client_max_body_size\s+(\d+)([kKmM]?)\s*;", text)
        assert match is not None, "no client_max_body_size directive in nginx.conf.template"
        limit = int(match.group(1)) * _MULTIPLIERS[match.group(2)]
        assert limit > boards.MAX_UPLOAD_BYTES, (
            f"nginx client_max_body_size is {limit} bytes but the backend accepts "
            f"{boards.MAX_UPLOAD_BYTES} bytes (MAX_UPLOAD_BYTES); nginx would 413 first"
        )