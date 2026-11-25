"""Merging an imported (AI / steps) script into an existing project script.

Events the user changed by hand (``edited: true``) or created in the editor
(``origin: "user"``) are *protected*: a re-import never silently drops them.

* ``replace``: the new script wins, but protected old events survive. If an id
  exists in both, the protected old event replaces the new one; otherwise it is
  appended to the scene with the same id (or the last scene). Scenes created in
  the editor (``origin: "user"``) that are missing from the new script are kept.
* ``append``: new scenes are appended; clashing scene/event ids are renamed (and
  references inside the appended scenes updated).
* ``scene``: one scene's events are replaced using the same protection rules.

All functions work on plain dicts and never mutate their inputs.
"""
from __future__ import annotations

import copy


def _iter(events: list) -> list[dict]:
    out = []
    for ev in events or []:
        if isinstance(ev, dict):
            out.append(ev)
            if ev.get("type") == "group":
                out.extend(_iter(ev.get("children") or []))
    return out


def _protected(ev: dict) -> bool:
    return bool(ev.get("edited")) or ev.get("origin") == "user"


def _all_ids(script: dict) -> set[str]:
    return {str(ev.get("id")) for sc in script.get("scenes") or [] for ev in _iter(sc.get("events"))}


def _rename_refs(events: list, mapping: dict[str, str]) -> None:
    def ren(ref: str) -> str:
        base, sep, idx = ref.partition("#")
        return mapping.get(base, base) + (sep + idx if sep else "")

    for ev in _iter(events):
        if isinstance(ev.get("dependsOn"), list):
            ev["dependsOn"] = [ren(str(d)) for d in ev["dependsOn"]]
        elif isinstance(ev.get("dependsOn"), str):
            ev["dependsOn"] = ren(ev["dependsOn"])
        if isinstance(ev.get("targets"), list):
            ev["targets"] = [ren(str(t)) for t in ev["targets"]]
        elif isinstance(ev.get("targets"), str):
            ev["targets"] = ren(ev["targets"])
        if isinstance(ev.get("target"), str):
            ev["target"] = ren(ev["target"])


def _unique(wanted: str, used: set[str]) -> str:
    if wanted not in used:
        return wanted
    i = 2
    while f"{wanted}_{i}" in used:
        i += 1
    return f"{wanted}_{i}"


def _make_ids_unique(events: list, used: set[str], warnings: list[str], where: str) -> None:
    mapping: dict[str, str] = {}
    for ev in _iter(events):
        eid = str(ev.get("id"))
        if eid in used:
            new = _unique(eid, used)
            mapping[eid] = new
            ev["id"] = new
            warnings.append(f"{where}: event id {eid!r} already exists, renamed to {new!r}")
        used.add(str(ev["id"]))
    if mapping:
        _rename_refs(events, mapping)


def _fix_dangling(script: dict, preserved_ids: set[str], warnings: list[str]) -> None:
    """Preserved events may refer to events that no longer exist: drop such references
    (dependsOn) or the whole preserved annotation (targets) with a warning."""
    ids = _all_ids(script)

    def ok(ref: str) -> bool:
        return ref.partition("#")[0] in ids

    for sc in script.get("scenes") or []:
        kept = []
        for ev in sc.get("events") or []:
            if ev.get("id") in preserved_ids:
                deps = ev.get("dependsOn")
                if isinstance(deps, str):
                    deps = [deps]
                if isinstance(deps, list):
                    good = [d for d in deps if ok(str(d))]
                    if len(good) != len(deps):
                        warnings.append(f"kept event {ev['id']!r}: removed dependsOn on deleted events")
                    ev["dependsOn"] = good
                tgts = ev.get("targets")
                if isinstance(tgts, str):
                    tgts = [tgts]
                if isinstance(tgts, list):
                    good_t = [t for t in tgts if ok(str(t))]
                    if not good_t:
                        warnings.append(f"kept event {ev['id']!r} dropped: all its targets were removed")
                        continue
                    ev["targets"] = good_t
                if isinstance(ev.get("target"), str) and not ok(ev["target"]):
                    warnings.append(f"kept event {ev['id']!r}: its target {ev['target']!r} was removed, target cleared")
                    ev.pop("target")
                    if ev.get("type") in ("highlight", "underline", "circle") and not ev.get("box") and not ev.get("radius"):
                        if ev.get("type") == "highlight":
                            warnings.append(f"kept event {ev['id']!r} dropped: highlight without target")
                            continue
            kept.append(ev)
        sc["events"] = kept


def _preserve_into(new_scenes: list[dict], old_scenes: list[dict], warnings: list[str]) -> set[str]:
    """Apply the protection rules; returns ids of preserved events."""
    new_index: dict[str, tuple[list, int]] = {}

    def index(events: list):
        for i, ev in enumerate(events):
            new_index[str(ev.get("id"))] = (events, i)
            if ev.get("type") == "group":
                index(ev.get("children") or [])

    for sc in new_scenes:
        index(sc.get("events") or [])

    preserved: set[str] = set()
    scene_by_id = {sc.get("id"): sc for sc in new_scenes}
    for old_sc in old_scenes:
        for ev in old_sc.get("events") or []:
            if not _protected(ev):
                continue
            eid = str(ev.get("id"))
            ev = copy.deepcopy(ev)
            if eid in new_index:
                lst, i = new_index[eid]
                lst[i] = ev
                warnings.append(f"kept your edited version of event {eid!r}")
            else:
                target = scene_by_id.get(old_sc.get("id")) or (new_scenes[-1] if new_scenes else None)
                if target is None:
                    continue
                target.setdefault("events", []).append(ev)
                warnings.append(f"kept your event {eid!r} (not in the imported script) in scene {target.get('id')!r}")
            preserved.add(eid)
    return preserved


def merge_replace(old: dict, new: dict) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    result = copy.deepcopy(new)
    new_scenes = result.setdefault("scenes", [])
    new_scene_ids = {sc.get("id") for sc in new_scenes}
    old_scenes = old.get("scenes") or []
    # editor-created scenes missing from the import are kept (at their old relative position: end)
    for sc in old_scenes:
        if sc.get("origin") == "user" and sc.get("id") not in new_scene_ids:
            new_scenes.append(copy.deepcopy(sc))
            new_scene_ids.add(sc.get("id"))
            warnings.append(f"kept your scene {sc.get('id')!r}")
    kept_user_scenes = {sc.get("id") for sc in old_scenes if sc.get("origin") == "user"}
    preserved = _preserve_into(new_scenes, [sc for sc in old_scenes if sc.get("id") not in kept_user_scenes], warnings)
    # duplicates can appear when a protected event was appended but a group child had its id
    used: set[str] = set()
    for sc in new_scenes:
        _make_ids_unique(sc.get("events") or [], used, warnings, f"scene {sc.get('id')!r}")
    # keep project-level settings the user may have tuned when the import does not set them
    for key in ("canvas", "palette", "defaults", "audioTracks"):
        if key not in new and key in old:
            result[key] = copy.deepcopy(old[key])
    _fix_dangling(result, preserved, warnings)
    return result, warnings


def merge_append(old: dict, new: dict) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    result = copy.deepcopy(old)
    scenes = result.setdefault("scenes", [])
    # a blank project's single empty scene is replaced rather than kept
    if len(scenes) == 1 and not scenes[0].get("events") and not scenes[0].get("edited") and scenes[0].get("origin") != "user":
        scenes.clear()
    used_scene_ids = {sc.get("id") for sc in scenes}
    used_ids = _all_ids(result)
    for sc in copy.deepcopy(new.get("scenes") or []):
        sid = str(sc.get("id") or "scene")
        if sid in used_scene_ids:
            nid = _unique(sid, used_scene_ids)
            warnings.append(f"scene id {sid!r} already exists, renamed to {nid!r}")
            sc["id"] = nid
        used_scene_ids.add(sc["id"])
        _make_ids_unique(sc.get("events") or [], used_ids, warnings, f"scene {sc['id']!r}")
        scenes.append(sc)
    return result, warnings


def extract_scene(new: dict, scene_id: str | None = None) -> dict:
    """The imported scene: a scene dict, or the matching/first scene of a script."""
    if "scenes" in new and isinstance(new["scenes"], list):
        if not new["scenes"]:
            raise ValueError("the imported JSON contains no scene")
        for sc in new["scenes"]:
            if sc.get("id") == scene_id:
                return sc
        return new["scenes"][0]
    if "events" in new:
        return new
    raise ValueError("expected one scene object with 'events'")


def merge_scene(old: dict, new_scene: dict, scene_id: str) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    result = copy.deepcopy(old)
    scenes = result.get("scenes") or []
    idx = next((i for i, sc in enumerate(scenes) if sc.get("id") == scene_id), None)
    if idx is None:
        raise KeyError(f"scene {scene_id!r} not found")
    old_scene = scenes[idx]
    incoming = copy.deepcopy(new_scene)
    replaced = copy.deepcopy(old_scene)
    replaced["events"] = incoming.get("events") or []
    if incoming.get("title"):
        replaced["title"] = incoming["title"]
    for key in ("tail", "minDuration", "background", "notes", "transition"):
        if key in incoming:
            replaced[key] = incoming[key]
    # ids used by the other scenes must not be reused
    other_ids = {str(ev.get("id")) for j, sc in enumerate(scenes) if j != idx for ev in _iter(sc.get("events"))}
    _make_ids_unique(replaced["events"], set(other_ids), warnings, f"scene {scene_id!r}")
    preserved = _preserve_into([replaced], [old_scene], warnings)
    used: set[str] = set(other_ids)
    _make_ids_unique(replaced["events"], used, warnings, f"scene {scene_id!r}")
    scenes[idx] = replaced
    _fix_dangling(result, preserved, warnings)
    return result, warnings


def merge(old: dict, new: dict, mode: str, scene_id: str | None = None) -> tuple[dict, list[str]]:
    if mode == "replace":
        return merge_replace(old, new)
    if mode == "append":
        return merge_append(old, new)
    if mode == "scene":
        if not scene_id:
            raise ValueError("sceneId is required for mode 'scene'")
        return merge_scene(old, extract_scene(new, scene_id), scene_id)
    raise ValueError(f"unknown import mode {mode!r} (use replace, append or scene)")
