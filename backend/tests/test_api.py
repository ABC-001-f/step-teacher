import dataclasses
import sys
import time
from pathlib import Path

import pytest

from app import config

from .test_storage_misc import write_wav


def create(client, name="Lesson", template=None):
    r = client.post("/api/projects", json={"name": name, "templateId": template})
    assert r.status_code == 200, r.text
    return r.json()


def test_health_schema_templates(client):
    h = client.get("/api/health").json()
    assert h["ok"] is True and {e["id"] for e in h["ttsEngines"]} == {"edge", "sapi"}
    assert "properties" in client.get("/api/schema").json()
    ts = client.get("/api/templates").json()
    assert len(ts) == 6
    t = client.get("/api/templates/quadratic-graph").json()
    assert t["scenes"][0]["events"]
    assert client.get("/api/templates/nope").status_code == 404


def test_project_crud_and_script_save(client):
    d = create(client, "Algebra", "linear-equation")
    pid = d["meta"]["id"]
    assert d["recovered"] is False
    assert client.get("/api/projects").json()[0]["id"] == pid
    got = client.get(f"/api/projects/{pid}").json()
    script = got["script"]
    script["scenes"][0]["events"][0]["content"] = "Changed title"
    script["scenes"][0]["events"][0]["edited"] = True
    r = client.put(f"/api/projects/{pid}/script", json={"script": script})
    assert r.status_code == 200, r.text
    assert r.json()["ok"] and r.json()["script"]["scenes"][0]["events"][0]["content"] == "Changed title"

    bad = dict(script)
    bad["scenes"] = [{"id": "s", "events": [{"id": "x", "type": "write", "content": "a", "fontSize": 0}]}]
    r = client.put(f"/api/projects/{pid}/script", json={"script": bad})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["ok"] is False and detail["errors"][0]["path"] == "scenes[0].events[0].fontSize"

    assert client.patch(f"/api/projects/{pid}", json={"name": "New name"}).json()["name"] == "New name"
    dup = client.post(f"/api/projects/{pid}/duplicate", json={}).json()
    assert dup["id"] != pid
    hist = client.get(f"/api/projects/{pid}/history").json()
    assert hist
    restored = client.post(f"/api/projects/{pid}/history/restore", json={"file": hist[-1]["file"]}).json()
    assert restored["script"]["title"]
    assert client.delete(f"/api/projects/{pid}").json() == {"ok": True}
    assert client.get(f"/api/projects/{pid}").status_code == 404
    assert client.get("/api/projects/..%2F..%2Fetc").status_code == 404


def test_validate_steps_prompts(client):
    r = client.post("/api/script/validate", json={"text": "```json\n{\"events\":[{\"type\":\"write\",\"content\":\"x\",}]}\n```"}).json()
    assert r["ok"] and r["script"]["scenes"][0]["events"][0]["type"] == "write"
    r = client.post("/api/script/validate", json={"text": "{\"scenes\": 5}"}).json()
    assert not r["ok"] and r["errors"]
    r = client.post("/api/script/from-steps", json={"text": "# A\nx = 1 || x is one", "title": "T"}).json()
    assert r["ok"] and r["script"]["title"] == "T"
    p = client.post("/api/prompt/lesson", json={"topic": "fractions"}).json()["prompt"]
    assert "fractions" in p and "ONLY the JSON" in p
    tpl = client.get("/api/templates/linear-equation").json()
    assert "intro" in client.post("/api/prompt/scene", json={"script": tpl, "sceneId": "intro", "instruction": "x"}).json()["prompt"]
    assert client.post("/api/prompt/scene", json={"script": tpl, "sceneId": "zzz", "instruction": "x"}).status_code == 404
    assert client.post("/api/prompt/fix", json={"text": "{}", "errors": [{"path": "a", "message": "b"}]}).status_code == 200
    assert client.post("/api/prompt/youtube", json={"script": tpl}).status_code == 200


def test_import_modes_preserve_edits(client):
    pid = create(client, "Imp")["meta"]["id"]
    text = '{"title":"AI","scenes":[{"id":"s1","events":[{"id":"a","type":"write","content":"one"},{"id":"b","type":"write","content":"two"}]}]}'
    r = client.post(f"/api/projects/{pid}/import", json={"text": text, "mode": "replace"}).json()
    assert r["report"]["ok"], r["report"]
    assert [e["id"] for e in r["script"]["scenes"][0]["events"]] == ["a", "b"]
    pdir = config.settings.projects_dir / pid
    assert (pdir / "script.original.json").exists()

    script = r["script"]
    script["scenes"][0]["events"][1]["content"] = "two (mine)"
    script["scenes"][0]["events"][1]["edited"] = True
    client.put(f"/api/projects/{pid}/script", json={"script": script})

    text2 = text.replace('"one"', '"ONE"').replace('"two"', '"TWO"')
    r = client.post(f"/api/projects/{pid}/import", json={"text": text2, "mode": "replace"}).json()
    evs = {e["id"]: e["content"] for e in r["script"]["scenes"][0]["events"]}
    assert evs == {"a": "ONE", "b": "two (mine)"}

    r = client.post(f"/api/projects/{pid}/import", json={"text": text, "mode": "append"}).json()
    assert len(r["script"]["scenes"]) == 2

    scene_text = '{"id":"s1","title":"Redo","events":[{"id":"n","type":"write","content":"new"}]}'
    r = client.post(f"/api/projects/{pid}/import", json={"text": scene_text, "mode": "scene", "sceneId": "s1"}).json()
    assert r["report"]["ok"], r["report"]
    ids = [e["id"] for e in r["script"]["scenes"][0]["events"]]
    assert ids == ["n", "b"] and r["script"]["scenes"][0]["title"] == "Redo"
    assert (pdir / "scenes" / "s1.original.json").exists()

    # invalid import leaves the project untouched
    r = client.post(f"/api/projects/{pid}/import", json={"text": '{"scenes":[{"events":[{"type":"bogus"}]}]}', "mode": "replace"}).json()
    assert r["report"]["ok"] is False and r["script"]["scenes"][0]["title"] == "Redo"

    # steps format is accepted too
    r = client.post(f"/api/projects/{pid}/import", json={"text": "# Steps\nhello || hi", "mode": "append"}).json()
    assert r["report"]["ok"] and r["script"]["scenes"][-1]["title"] == "Steps"


def test_settings_api(client):
    s = client.get("/api/settings").json()
    assert "palette" in s and "recentProjects" in s
    s = client.put("/api/settings", json={"pronunciations": {"NaCl": "salt"}}).json()
    assert s["pronunciations"] == {"NaCl": "salt"}
    assert client.put("/api/settings", json={"palette": {"a": "zz"}}).status_code == 400


def test_assets_files_and_narration_upload(client, tmp_path):
    pid = create(client, "Assets", "linear-equation")["meta"]["id"]
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    r = client.post(f"/api/projects/{pid}/assets", files={"file": ("my pic.png", png, "image/png")}).json()
    assert r["path"] == "images/my_pic.png"
    f = client.get(r["url"])
    assert f.status_code == 200 and f.content == png and f.headers["access-control-allow-origin"] == "*"
    part = client.get(r["url"], headers={"Range": "bytes=0-3"})
    assert part.status_code == 206 and part.content == png[:4]
    assert client.get(f"/files/{pid}/../../secret.txt").status_code == 404
    assert client.get(f"/files/{pid}/%2E%2E/%2E%2E/x").status_code == 404
    assert client.get(f"/files/{pid}/.history").status_code == 404
    assert client.post(f"/api/projects/{pid}/assets", files={"file": ("x.exe", b"MZ", "application/octet-stream")}).status_code == 400

    wav = write_wav(tmp_path / "v.wav", 2.0)
    r = client.post(f"/api/projects/{pid}/narration/upload", data={"eventId": "lin_eq"},
                    files={"file": ("voice.wav", wav.read_bytes(), "audio/wav")})
    assert r.status_code == 200, r.text
    ev = next(e for e in r.json()["script"]["scenes"][0]["events"] if e["id"] == "lin_eq")
    assert ev["narration"]["imported"] is True and ev["narration"]["audioDuration"] == pytest.approx(2.0, abs=0.01)
    kinds = {a["path"]: a["kind"] for a in client.get(f"/api/projects/{pid}/assets").json()}
    assert kinds["images/my_pic.png"] == "image" and kinds[ev["narration"]["audio"]] == "audio"

    # generation skips imported audio (no network needed)
    g = client.post(f"/api/projects/{pid}/narration/generate", json={"eventIds": ["lin_eq"]}).json()
    assert g["generated"] == 0 and g["skipped"] == 1

    r = client.delete(f"/api/projects/{pid}/narration/lin_eq").json()
    ev = next(e for e in r["script"]["scenes"][0]["events"] if e["id"] == "lin_eq")
    assert "audio" not in ev["narration"]
    assert client.post(f"/api/projects/{pid}/narration/upload", data={"eventId": "nope"},
                       files={"file": ("voice.wav", wav.read_bytes(), "audio/wav")}).status_code == 400


def test_youtube_api(client):
    pid = create(client, "YT", "chemical-bonding")["meta"]["id"]
    y = client.get(f"/api/projects/{pid}/youtube").json()
    assert y["chapters"][0]["time"] == "0:00" and y["srt"].startswith("1\n")
    r = client.post(f"/api/projects/{pid}/youtube/export-srt").json()
    assert r["path"].startswith("exports/") and r["path"].endswith(".srt")
    assert client.get(r["url"]).text.startswith("1\n")


def test_fonts_api(client):
    fonts = client.get("/api/fonts").json()
    assert isinstance(fonts, list)
    if any(f["name"] == "Ink Free" for f in fonts):
        r = client.get("/fonts/file/Ink%20Free")
        assert r.status_code == 200 and r.headers["content-type"] == "font/ttf"
        assert r.headers["access-control-allow-origin"] == "*"
        assert client.get("/fonts/file/inkfree.ttf").status_code == 200
    assert client.get("/fonts/file/No%20Such%20Font%20XYZ").status_code == 404


FAKE_RENDERER = r'''
import json, sys, time
job = json.load(open(sys.argv[1], encoding="utf-8"))
assert job["props"]["assetBase"].startswith("http") and "/files/" in job["props"]["assetBase"]
print("STATUS bundling", flush=True)
print("STATUS rendering", flush=True)
for p in (0.25, 0.5, 1.0):
    print(f"PROGRESS {p}", flush=True)
if job["props"]["script"]["title"] == "FAIL":
    print("ERROR something broke", flush=True)
    sys.exit(1)
if job["props"]["script"]["title"] == "SLOW":
    time.sleep(30)
open(job["output"], "wb").write(b"fake")
print("DONE " + job["output"], flush=True)
'''


@pytest.fixture
def fake_studio(tmp_path, monkeypatch):
    studio = tmp_path / "studio"
    (studio / "render").mkdir(parents=True)
    (studio / "render" / "render.mjs").write_text(FAKE_RENDERER, encoding="utf-8")
    new = dataclasses.replace(config.settings, studio_dir=studio, node_bin=sys.executable)
    monkeypatch.setattr(config, "settings", new)
    return studio


def wait_job(client, job_id, statuses=("done", "error", "cancelled"), timeout=20):
    t = time.time()
    while time.time() - t < timeout:
        j = client.get(f"/api/render/{job_id}").json()
        if j["status"] in statuses:
            return j
        time.sleep(0.1)
    raise AssertionError(f"job stuck: {j}")


def test_render_protocol(client, fake_studio):
    d = create(client, "Render", "linear-equation")
    pid = d["meta"]["id"]
    r = client.post(f"/api/projects/{pid}/render", json={"kind": "video", "width": 1280, "height": 720, "fps": 30})
    assert r.status_code == 200, r.text
    assert any("no audio" in w for w in r.json()["warnings"])
    j = wait_job(client, r.json()["jobId"])
    assert j["status"] == "done", j
    assert j["progress"] == 1.0 and j["outputUrl"].startswith(f"/files/{pid}/exports/")
    assert "_1280x720_30fps_" in j["output"]
    job_files = list((config.settings.projects_dir / pid / "exports" / ".jobs").glob("*.json"))
    assert job_files

    r = client.post(f"/api/projects/{pid}/render", json={"kind": "still", "width": 1280, "height": 720, "fps": 30})
    j = wait_job(client, r.json()["jobId"])
    assert j["status"] == "done"
    meta = client.get("/api/projects").json()[0]
    assert meta["thumbnailUrl"].startswith(f"/files/{pid}/thumbnails/thumb.jpg")

    script = d["script"]
    script["title"] = "FAIL"
    client.put(f"/api/projects/{pid}/script", json={"script": script})
    r = client.post(f"/api/projects/{pid}/render", json={"kind": "video"})
    j = wait_job(client, r.json()["jobId"])
    assert j["status"] == "error" and "something broke" in j["message"]

    script["title"] = "SLOW"
    client.put(f"/api/projects/{pid}/script", json={"script": script})
    r = client.post(f"/api/projects/{pid}/render", json={"kind": "video"})
    jid = r.json()["jobId"]
    wait_job(client, jid, statuses=("rendering",))
    client.post(f"/api/render/{jid}/cancel")
    j = wait_job(client, jid)
    assert j["status"] == "cancelled"

    assert len(client.get(f"/api/render?projectId={pid}").json()) == 4
    assert client.post(f"/api/projects/{pid}/render", json={"kind": "video", "width": 1281}).status_code == 400
