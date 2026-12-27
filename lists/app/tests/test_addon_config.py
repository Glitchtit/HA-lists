"""HA-lists — config.json must not ask HA for folders the add-on never uses."""

from __future__ import annotations

import json
from pathlib import Path

_CONFIG = Path(__file__).resolve().parents[2] / "config.json"


class TestAddonConfig:
    def test_config_maps_no_host_folder(self):
        # All data lives in /data, which every add-on gets without a map entry.
        config = json.loads(_CONFIG.read_text())
        assert not config.get("map"), f"config.json maps {config['map']}; the add-on uses none"

    def test_ai_api_keys_are_password_fields(self):
        # password? hides the value on the add-on's Configuration tab.
        schema = json.loads(_CONFIG.read_text())["schema"]
        assert schema["ai_gemini_api_key"] == "password?"
        assert schema["ai_claude_api_key"] == "password?"
