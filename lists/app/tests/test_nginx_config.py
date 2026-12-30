"""HA-lists — nginx.conf.template must not refuse uploads the backend accepts."""

from __future__ import annotations

import re
from pathlib import Path

import routers.boards as boards

_TEMPLATE = Path(__file__).resolve().parents[2] / "nginx.conf.template"

_MULTIPLIERS = {"": 1, "k": 1024, "K": 1024, "m": 1024**2, "M": 1024**2}


def _routine_map():
    m = re.search(r"map\s+(\S+|\"[^\"]+\")\s+\$is_routine\s*\{([\s\S]*?)\}", _TEMPLATE.read_text())
    assert m, "no $is_routine map"
    key = m.group(1)
    rules = [re.compile(r.group(1)) for r in re.finditer(r"^\s*~(\S+)\s+1;", m.group(2), re.M)]
    return key, rules


def _hidden(method: str, uri: str) -> bool:
    key, rules = _routine_map()
    value = f"{method}:{uri}" if "$request_method" in key else uri
    return any(r.search(value) for r in rules)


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

    def test_nginx_logs_chat_writes(self):
        assert not _hidden("POST", "/api/ai/chats/"), \
            "POST /api/ai/chats/ is hidden as routine polling"
        assert not _hidden("POST", "/api/ai/chats/abc/undo")
        assert not _hidden("DELETE", "/api/ai/chats/abc")
        assert not _hidden("POST", "/api/ai/chats/abc/stop")
        assert not _hidden("POST", "/api/notes/")

    def test_nginx_hides_get_polls(self):
        assert _hidden("GET", "/api/ai/chats/abc")
        assert _hidden("GET", "/api/health")
        assert _hidden("GET", "/api/changes")
        assert _hidden("GET", "/api/live")
        assert _hidden("GET", "/api/persons")
        assert _hidden("GET", "/assets/index-abc.js")

    def test_nginx_upgrades_only_the_live_connection(self):
        text = _TEMPLATE.read_text()
        block = re.search(r"location = /api/live \{([\s\S]*?)\}", text).group(1)
        assert text.count("$http_upgrade") == 1 and "$http_upgrade" in block
        for name in ("id", "name", "display_name"):
            assert f"$http_x_remote_user_{name};" in block
