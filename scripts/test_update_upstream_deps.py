#!/usr/bin/env python3
"""Unit tests for taiwan-tender automated weekly upstream updater."""

from __future__ import annotations

import importlib.util
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
UPDATER_PATH = ROOT / "scripts/update-upstream-deps.py"


def load_updater():
    spec = importlib.util.spec_from_file_location("update_upstream_deps", UPDATER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class UpdateTaiwanTenderUpstreamTest(unittest.TestCase):
    def setUp(self) -> None:
        self.updater = load_updater()

    def test_main_updates_compatible_packages_and_skips_majors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            for rel in ("package.json", "package-lock.json"):
                shutil.copy2(ROOT / rel, tmp_root / rel)

            def fake_versions(pkg: str) -> list[str]:
                if pkg in ("react", "react-dom"):
                    return ["19.3.1", "19.9.0", "20.0.0"]
                if pkg in ("tailwindcss", "@tailwindcss/vite"):
                    return ["4.3.5", "4.9.0"]
                return ["1.0.0"]

            def fake_latest(pkg: str) -> str:
                if pkg == "lucide-react":
                    return "0.512.0"
                if pkg == "vite":
                    return "6.9.0"
                if pkg == "@vitejs/plugin-react":
                    return "4.9.0"
                if pkg == "gh-pages":
                    return "7.0.0"
                lock = json.loads((tmp_root / "package-lock.json").read_text(encoding="utf-8"))
                meta = lock.get("packages", {}).get(f"node_modules/{pkg}", {})
                return meta.get("version", "1.0.0")

            def fake_run(cmd, cwd=None, check=True, timeout=300):
                self.assertEqual(cmd, ["npm", "install"])
                return mock.Mock(returncode=0)

            with (
                mock.patch.object(self.updater, "ROOT", tmp_root),
                mock.patch.object(self.updater, "PACKAGE", tmp_root / "package.json"),
                mock.patch.object(self.updater, "LOCKFILE", tmp_root / "package-lock.json"),
                mock.patch.object(self.updater, "CHANGELOG", tmp_root / "CHANGELOG.md"),
                mock.patch.object(self.updater, "npm_view_versions", side_effect=fake_versions),
                mock.patch.object(self.updater, "npm_view_latest", side_effect=fake_latest),
                mock.patch.object(self.updater.subprocess, "run", side_effect=fake_run),
            ):
                self.updater.os.environ.pop("GITHUB_OUTPUT", None)
                self.updater.os.environ.pop("GITHUB_STEP_SUMMARY", None)
                self.updater.main()

            updated_pkg = json.loads((tmp_root / "package.json").read_text(encoding="utf-8"))
            self.assertEqual(updated_pkg["dependencies"]["react"], "^19.9.0")
            self.assertEqual(updated_pkg["dependencies"]["react-dom"], "^19.9.0")
            self.assertEqual(updated_pkg["dependencies"]["lucide-react"], "^0.511.0")
            self.assertEqual(updated_pkg["devDependencies"]["tailwindcss"], "^4.9.0")
            self.assertEqual(updated_pkg["devDependencies"]["@tailwindcss/vite"], "^4.9.0")
            self.assertEqual(updated_pkg["devDependencies"]["vite"], "^6.9.0")
            self.assertEqual(updated_pkg["devDependencies"]["gh-pages"], "^6.3.0")

    def test_peer_conflict_rolls_back_failing_candidate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            for rel in ("package.json", "package-lock.json"):
                shutil.copy2(ROOT / rel, tmp_root / rel)

            def fake_versions(pkg: str) -> list[str]:
                if pkg in ("react", "react-dom"):
                    return ["19.3.1", "19.9.0"]
                if pkg in ("tailwindcss", "@tailwindcss/vite"):
                    return ["4.3.5"]
                return ["1.0.0"]

            def fake_latest(pkg: str) -> str:
                if pkg == "@vitejs/plugin-react":
                    return "4.9.9"
                lock = json.loads((tmp_root / "package-lock.json").read_text(encoding="utf-8"))
                meta = lock.get("packages", {}).get(f"node_modules/{pkg}", {})
                return meta.get("version", "1.0.0")

            def fake_run(cmd, cwd=None, check=True, timeout=300):
                self.assertEqual(cmd, ["npm", "install"])
                cur_pkg = json.loads((tmp_root / "package.json").read_text(encoding="utf-8"))
                if cur_pkg["devDependencies"].get("@vitejs/plugin-react") == "^4.9.9":
                    raise self.updater.subprocess.CalledProcessError(1, cmd)
                return mock.Mock(returncode=0)

            with (
                mock.patch.object(self.updater, "ROOT", tmp_root),
                mock.patch.object(self.updater, "PACKAGE", tmp_root / "package.json"),
                mock.patch.object(self.updater, "LOCKFILE", tmp_root / "package-lock.json"),
                mock.patch.object(self.updater, "CHANGELOG", tmp_root / "CHANGELOG.md"),
                mock.patch.object(self.updater, "npm_view_versions", side_effect=fake_versions),
                mock.patch.object(self.updater, "npm_view_latest", side_effect=fake_latest),
                mock.patch.object(self.updater.subprocess, "run", side_effect=fake_run),
            ):
                self.updater.os.environ.pop("GITHUB_OUTPUT", None)
                self.updater.os.environ.pop("GITHUB_STEP_SUMMARY", None)
                self.updater.main()

            updated_pkg = json.loads((tmp_root / "package.json").read_text(encoding="utf-8"))
            self.assertEqual(updated_pkg["dependencies"]["react"], "^19.9.0")
            self.assertEqual(updated_pkg["devDependencies"]["@vitejs/plugin-react"], "^4.5.2")


if __name__ == "__main__":
    unittest.main()
