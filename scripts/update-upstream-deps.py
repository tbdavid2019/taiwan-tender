#!/usr/bin/env python3
"""檢查並套用 taiwan-tender 每週相容上游 NPM 套件更新。"""

from __future__ import annotations

import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "package.json"
LOCKFILE = ROOT / "package-lock.json"
CHANGELOG = ROOT / "CHANGELOG.md"

ALIGNED_FAMILIES: dict[str, tuple[str, ...]] = {
    "react": ("react", "react-dom"),
    "tailwind": ("tailwindcss", "@tailwindcss/vite"),
}


def parse_semver(version: str) -> tuple[int, int, int, str] | None:
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?", version.strip())
    if not match:
        return None
    return (
        int(match.group(1)),
        int(match.group(2)),
        int(match.group(3)),
        match.group(4) or "",
    )


def split_spec(spec: str) -> tuple[str, str] | None:
    stripped = spec.strip()
    if stripped.startswith(("^", "~")):
        prefix, raw = stripped[0], stripped[1:]
    else:
        prefix, raw = "", stripped
    if parse_semver(raw) is None:
        return None
    return prefix, raw


def npm_view_latest(package_name: str) -> str:
    result = subprocess.run(
        ["npm", "view", package_name, "version"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
        timeout=30,
    )
    return result.stdout.strip()


def npm_view_versions(package_name: str) -> list[str]:
    result = subprocess.run(
        ["npm", "view", package_name, "versions", "--json"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
        timeout=30,
    )
    data = json.loads(result.stdout.strip() or "[]")
    return data if isinstance(data, list) else [str(data)]


def is_compatible_update(
    prefix: str,
    current_base: str,
    locked_version: str | None,
    latest: str,
) -> tuple[bool, str | None]:
    cur = parse_semver(current_base)
    lat = parse_semver(latest)
    if not cur or not lat or lat[3]:
        return False, None

    if prefix == "~":
        if lat[:2] != cur[:2]:
            return False, f"{locked_version or current_base} -> {latest}"
    elif cur[0] == 0:
        if lat[:2] != cur[:2]:
            return False, f"{locked_version or current_base} -> {latest}"
    elif lat[0] != cur[0]:
        return False, f"{locked_version or current_base} -> {latest}"

    baseline = parse_semver(locked_version) if locked_version else cur
    if baseline and lat[:3] > baseline[:3]:
        return True, None
    return False, None


def find_common_compatible_version(
    pkg_names: tuple[str, ...],
    specs: dict[str, tuple[str, str]],
    locked: dict[str, str | None],
) -> tuple[str | None, list[tuple[str, str]]]:
    first_prefix, _ = specs[pkg_names[0]]
    version_sets: list[set[str]] = []
    latest_per_pkg: dict[str, str] = {}
    for pkg in pkg_names:
        prefix, base = specs[pkg]
        locked_v = locked.get(pkg)
        all_vers = npm_view_versions(pkg)
        compat: set[str] = set()
        best_v = ""
        best_t = (-1, -1, -1)
        for v in all_vers:
            p = parse_semver(v)
            if not p or p[3]:
                continue
            if p[:3] > best_t:
                best_t = p[:3]
                best_v = v
            if is_compatible_update(prefix or first_prefix, base, locked_v, v)[0]:
                compat.add(v)
        latest_per_pkg[pkg] = best_v
        version_sets.append(compat)

    common = set.intersection(*version_sets) if version_sets else set()
    if common:
        return max(common, key=lambda s: parse_semver(s)[:3]), []  # type: ignore[index]

    skipped: list[tuple[str, str]] = []
    for pkg, lat in latest_per_pkg.items():
        prefix, base = specs[pkg]
        locked_v = locked.get(pkg)
        if lat and lat != (locked_v or base):
            _, reason = is_compatible_update(prefix, base, locked_v, lat)
            if reason:
                skipped.append((pkg, reason))
    return None, skipped


def update_npm_packages() -> tuple[list[tuple[str, str, str, str]], list[tuple[str, str]]]:
    package = json.loads(PACKAGE.read_text(encoding="utf-8"))
    lock = json.loads(LOCKFILE.read_text(encoding="utf-8"))
    lock_packages: dict[str, Any] = lock.get("packages", {})

    updated: list[tuple[str, str, str, str]] = []
    skipped_majors: list[tuple[str, str]] = []
    handled: set[str] = set()

    for family_name, sec in (("react", "dependencies"), ("tailwind", "devDependencies")):
        sec_deps = package.get(sec, {})
        members = ALIGNED_FAMILIES[family_name]
        if all(m in sec_deps for m in members):
            parsed = {m: split_spec(sec_deps[m]) for m in members}
            if all(parsed.values()):
                specs = {m: parsed[m] for m in members}  # type: ignore[misc]
                locked = {m: lock_packages.get(f"node_modules/{m}", {}).get("version") for m in members}
                handled.update(members)
                target, fam_skipped = find_common_compatible_version(members, specs, locked)  # type: ignore[arg-type]
                skipped_majors.extend(fam_skipped)
                if target:
                    for m in members:
                        prefix, base = specs[m]  # type: ignore[misc]
                        old_v = locked.get(m) or base
                        sec_deps[m] = f"{prefix}{target}"
                        updated.append((sec, m, old_v, target))

    for section in ("dependencies", "devDependencies"):
        sec_deps = package.get(section, {})
        for pkg_name, spec in list(sec_deps.items()):
            if pkg_name in handled:
                continue
            split = split_spec(spec)
            if not split:
                continue
            prefix, base = split
            locked_ver = lock_packages.get(f"node_modules/{pkg_name}", {}).get("version")
            latest = npm_view_latest(pkg_name)
            should_update, skipped = is_compatible_update(prefix, base, locked_ver, latest)
            if skipped:
                skipped_majors.append((pkg_name, skipped))
            if should_update:
                sec_deps[pkg_name] = f"{prefix}{latest}"
                updated.append((section, pkg_name, locked_ver or base, latest))

    overrides = package.get("overrides", {})
    for pkg_name, spec in list(overrides.items()):
        if isinstance(spec, str):
            split = split_spec(spec)
            if not split:
                continue
            prefix, base = split
            latest = npm_view_latest(pkg_name)
            should_update, skipped = is_compatible_update(prefix, base, base, latest)
            if skipped:
                skipped_majors.append((f"override:{pkg_name}", skipped))
            if should_update:
                overrides[pkg_name] = f"{prefix}{latest}"
                updated.append(("overrides", pkg_name, base, latest))

    if updated:
        orig_pkg_text = PACKAGE.read_text(encoding="utf-8")
        orig_lock_text = LOCKFILE.read_text(encoding="utf-8")
        PACKAGE.write_text(json.dumps(package, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            subprocess.run(["npm", "install"], cwd=ROOT, check=True, timeout=300)
        except subprocess.CalledProcessError:
            PACKAGE.write_text(orig_pkg_text, encoding="utf-8")
            LOCKFILE.write_text(orig_lock_text, encoding="utf-8")
            accepted: list[tuple[str, str, str, str]] = []
            # 依序單獨驗證每個套件更新（家族套件群組維持同步）
            work_pkg = json.loads(orig_pkg_text)
            remaining = list(updated)
            idx = 0
            while idx < len(remaining):
                sec, pkg_name, old_v, new_v = remaining[idx]
                group = [
                    u for u in remaining[idx:]
                    if u[0] == sec and u[3] == new_v and any(
                        pkg_name in fam and u[1] in fam for fam in ALIGNED_FAMILIES.values()
                    )
                ]
                if not group:
                    group = [(sec, pkg_name, old_v, new_v)]
                    idx += 1
                else:
                    group_keys = {(g[0], g[1]) for g in group}
                    remaining = [u for j, u in enumerate(remaining) if j < idx or (u[0], u[1]) not in group_keys]

                prev_pkg_snapshot = json.dumps(work_pkg, ensure_ascii=False, indent=2) + "\n"
                prev_lock_snapshot = LOCKFILE.read_text(encoding="utf-8")
                for g_sec, g_pkg, _old, g_new in group:
                    container = work_pkg.get("overrides", {}) if g_sec == "overrides" else work_pkg.get(g_sec, {})
                    old_spec = container.get(g_pkg, "")
                    sp = split_spec(old_spec)
                    prefix = sp[0] if sp else "^"
                    container[g_pkg] = f"{prefix}{g_new}"

                PACKAGE.write_text(json.dumps(work_pkg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                try:
                    subprocess.run(["npm", "install"], cwd=ROOT, check=True, timeout=300)
                    accepted.extend(group)
                except subprocess.CalledProcessError:
                    work_pkg = json.loads(prev_pkg_snapshot)
                    PACKAGE.write_text(prev_pkg_snapshot, encoding="utf-8")
                    LOCKFILE.write_text(prev_lock_snapshot, encoding="utf-8")
                    for _g_sec, g_pkg, g_old, g_new in group:
                        skipped_majors.append((g_pkg, f"{g_old} -> {g_new} (peer conflict)"))
            updated = accepted

    return updated, skipped_majors


def update_changelog(npm_changes: list[tuple[str, str, str, str]]) -> None:
    if not npm_changes or not CHANGELOG.exists():
        return
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    desc = ", ".join(f"`{pkg}` (`{o}` → `{n}`)" for _, pkg, o, n in npm_changes)
    block = f"- **每週上游相依套件自動更新 (Weekly Upstream Update)**: NPM 相依更新：{desc}。\n"

    changelog = CHANGELOG.read_text(encoding="utf-8")
    header = f"## {today}"
    if header in changelog:
        idx = changelog.find(header)
        after_header = changelog.find("\n", idx) + 1
        changelog = changelog[:after_header] + "\n" + block + changelog[after_header:]
    else:
        entry = f"{header}\n\n{block}\n"
        first_section = changelog.find("\n## ")
        if first_section != -1:
            changelog = changelog[: first_section + 1] + entry + changelog[first_section + 1 :]
        else:
            changelog = changelog.rstrip() + "\n\n" + entry
    CHANGELOG.write_text(changelog, encoding="utf-8")


def write_output(name: str, value: str) -> None:
    output_path = os.environ.get("GITHUB_OUTPUT")
    if output_path:
        with open(output_path, "a", encoding="utf-8") as handle:
            handle.write(f"{name}={value}\n")


def write_summary(
    npm_changes: list[tuple[str, str, str, str]],
    skipped_majors: list[tuple[str, str]],
) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    lines = ["### taiwan-tender Weekly Upstream Update Check", ""]
    if npm_changes:
        lines.append(f"- **NPM updates ({len(npm_changes)})**:")
        for sec, pkg, o, n in npm_changes:
            lines.append(f"  - `{sec}` `{pkg}`: `{o}` -> `{n}`")
    else:
        lines.append("- **NPM updates**: none within compatible semver tracks")
    if skipped_majors:
        lines.append("")
        lines.append("#### Skipped Major / Minor-Locked Releases")
        for pkg, desc in skipped_majors:
            lines.append(f"- `{pkg}`: `{desc}`")
    text = "\n".join(lines) + "\n"
    print(text)
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as handle:
            handle.write(text)


def main() -> None:
    npm_changes, npm_skipped = update_npm_packages()
    changed = bool(npm_changes)
    if changed:
        update_changelog(npm_changes)
    write_output("changed", "true" if changed else "false")
    write_summary(npm_changes, npm_skipped)


if __name__ == "__main__":
    main()
