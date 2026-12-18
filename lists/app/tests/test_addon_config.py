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
