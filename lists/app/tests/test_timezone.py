"""Tests for main.resolve_timezone (WRE-650: the timezone option must win over TZ)."""

from __future__ import annotations
import asyncio
import json

import main


def _write_options(tmp_path, payload):
    path = tmp_path / "options.json"
    path.write_text(json.dumps(payload))
    return str(path)


class TestResolveTimezone:
    def test_option_wins_over_env_tz(self, tmp_path, monkeypatch):
        """The add-on 'timezone' option must beat the Supervisor-set TZ."""
        async def _no_ha():
            raise AssertionError("should not reach get_ha_timezone")
        monkeypatch.setattr(main, "get_ha_timezone", _no_ha)

        options_path = _write_options(tmp_path, {"timezone": "America/New_York"})
        env = {"TZ": "Europe/Helsinki"}

        result = asyncio.run(
            main.resolve_timezone(env=env, options_path=options_path)
        )
        assert result == "America/New_York"

    def test_blank_option_falls_back_to_tz(self, tmp_path, monkeypatch):
        async def _no_ha():
            raise AssertionError("should not reach get_ha_timezone")
        monkeypatch.setattr(main, "get_ha_timezone", _no_ha)

        options_path = _write_options(tmp_path, {"timezone": "  "})
        env = {"TZ": "Europe/Helsinki"}

        result = asyncio.run(
            main.resolve_timezone(env=env, options_path=options_path)
        )
        assert result == "Europe/Helsinki"

    def test_missing_option_falls_back_to_tz(self, tmp_path, monkeypatch):
        async def _no_ha():
            raise AssertionError("should not reach get_ha_timezone")
        monkeypatch.setattr(main, "get_ha_timezone", _no_ha)

        options_path = _write_options(tmp_path, {})
        env = {"TZ": "Europe/Helsinki"}

        result = asyncio.run(
            main.resolve_timezone(env=env, options_path=options_path)
        )
        assert result == "Europe/Helsinki"

    def test_no_option_no_tz_uses_ha(self, tmp_path, monkeypatch):
        async def _ha_tz():
            return "Europe/Berlin"
        monkeypatch.setattr(main, "get_ha_timezone", _ha_tz)

        missing = str(tmp_path / "does-not-exist.json")

        result = asyncio.run(main.resolve_timezone(env={}, options_path=missing))
        assert result == "Europe/Berlin"
    def test_mistyped_option_falls_back_to_tz(self, tmp_path, monkeypatch, caplog):
        """WRE-712: an unknown zone name must not override the correct TZ."""
        async def _no_ha():
            raise AssertionError("should not reach get_ha_timezone")
        monkeypatch.setattr(main, "get_ha_timezone", _no_ha)

        options_path = _write_options(tmp_path, {"timezone": "Europe/helsinki"})
        env = {"TZ": "Europe/Helsinki"}

        with caplog.at_level("WARNING"):
            result = asyncio.run(
                main.resolve_timezone(env=env, options_path=options_path)
            )
        assert result == "Europe/Helsinki"
        assert "Europe/helsinki" in caplog.text
