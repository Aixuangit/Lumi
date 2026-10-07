"""Seedream 请求契约：不发付费请求，验证水印与参考图实际发送。"""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "skills/shared/scripts"))
import ai_image


@pytest.mark.parametrize("command", ["text2img", "img2img", "variations"])
def test_seedream_generations_default_no_watermark(command, tmp_path, monkeypatch):
    monkeypatch.delenv("IMG_WATERMARK", raising=False)
    monkeypatch.setattr(ai_image, "load_and_require", lambda: (
        "https://ark.cn-beijing.volces.com/api/v3", "doubao-seedream-5.0-pro", "test", None))
    monkeypatch.setattr(ai_image, "encode_image_data_uri", lambda path: f"data:{path}")
    monkeypatch.setattr(ai_image, "save_sync_data", lambda *args: [])
    requests = []

    class Response:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
        def read(self):
            return b'{"data":[{"url":"https://example.org/img.png"}]}'

    def capture(request, timeout):
        requests.append((request.full_url, json.loads(request.data)))
        return Response()

    monkeypatch.setattr(ai_image, "_open", capture)
    argv = [command, "--output", str(tmp_path / "out.png"), "--n", "2"]
    if command != "variations":
        argv += ["--prompt", "test"]
    if command != "text2img":
        argv += ["--image", "original.png"]
    if command == "img2img":
        argv += ["--reference-image", "logo.png"]
    getattr(ai_image, f"cmd_{command}")(ai_image.parse_args(argv))
    assert len(requests) == 2
    for url, payload in requests:
        assert url.endswith("/api/v3/images/generations")
        assert payload["watermark"] is False
        assert "n" not in payload
        if command == "img2img":
            assert payload["image"] == ["data:original.png", "data:logo.png"]
        elif command == "variations":
            assert payload["image"] == "data:original.png"
        else:
            assert "image" not in payload


@pytest.mark.parametrize("env,flag,expected", [
    ("true", [], True), ("true", ["--no-watermark"], False),
    ("false", ["--watermark"], True),
])
def test_watermark_override_precedence(env, flag, expected, monkeypatch):
    monkeypatch.setenv("IMG_WATERMARK", env)
    args = ai_image.parse_args(["text2img", "--prompt", "test", "--output", "out.png", *flag])
    assert ai_image.seedream_watermark(args) is expected


def test_invalid_watermark_and_mask_fail_before_network(monkeypatch):
    args = ai_image.parse_args(["img2img", "--prompt", "test", "--image", "in.png", "--output", "out.png"])
    monkeypatch.setenv("IMG_WATERMARK", "not-a-bool")
    monkeypatch.setattr(ai_image, "http_post", lambda *a, **kw: pytest.fail("Unexpected network request"))
    with pytest.raises(SystemExit):
        ai_image._seedream_generate("https://example.org/v1", "test", "seedream", "test", args, [])
    args.mask = "mask.png"
    with pytest.raises(SystemExit):
        ai_image._seedream_generate("https://example.org/v1", "test", "seedream", "test", args, [])


def test_other_models_do_not_receive_watermark(monkeypatch):
    monkeypatch.setenv("IMG_WATERMARK", "false")
    monkeypatch.setattr(ai_image, "load_and_require", lambda: (
        "https://api.openai.com/v1", "gpt-image-1", "test", None))
    captured = []
    monkeypatch.setattr(ai_image, "http_post", lambda u,k,p,**kw: captured.append(p) or {})
    monkeypatch.setattr(ai_image, "save_sync_data", lambda *a: [])
    ai_image.cmd_text2img(ai_image.parse_args(["text2img", "--prompt", "test", "--output", "out.png"]))
    assert "watermark" not in captured[0]


def test_ecom_seedream_uses_same_default(monkeypatch, tmp_path):
    spec = importlib.util.spec_from_file_location("ecom_seedream", ROOT / "skills/openclaw/ecom-details-image/scripts/generate_image.py")
    ecom = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ecom)
    monkeypatch.delenv("IMG_WATERMARK", raising=False)
    captured = []
    monkeypatch.setattr(ecom, "http_post", lambda u,k,p,**kw: captured.append(p) or {"data":[{"url":"test"}]})
    monkeypatch.setattr(ecom, "save_sync_images", lambda *a: [])
    ecom.run_sync("https://example.org/v1", "test", {
        "model":"doubao-seedream-5.0-pro", "prompt":"test", "size":"2K",
        "n":2, "image_urls":["data:original"],
    }, tmp_path, "png")
    assert len(captured) == 2
    assert captured[0]["watermark"] is False
    assert captured[0]["image"] == "data:original"
    assert "n" not in captured[0]
