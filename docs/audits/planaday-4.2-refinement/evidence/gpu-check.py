"""Verify the Planaday GPU service on synthetic data over a loopback listener."""
import base64
import io
import json
import os
from pathlib import Path
import socket
import sys
from threading import Thread
import time
import urllib.request

from PIL import Image
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "gpu-service"))
os.environ["PLANADAY_GPU_INTERNAL_TOKEN"] = "local-synthetic-audit-only"
from app import app


def request(base, route, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + route, data=data, headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer local-synthetic-audit-only",
    })
    with urllib.request.urlopen(req, timeout=45) as response:
        return json.load(response)


def main():
    expect_gpu = sys.argv[1] == "gpu"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        base = "http://127.0.0.1:" + str(sock.getsockname()[1])
        server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(200):
                if server.started:
                    break
                time.sleep(0.02)
            health = request(base, "/health")
            status = request(base, "/status")
            benchmark = request(base, "/benchmark", {})
            image_bytes = io.BytesIO()
            Image.new("RGB", (32, 32), (190, 180, 165)).save(image_bytes, format="PNG")
            enhance = request(base, "/enhance", {
                "imageBase64": base64.b64encode(image_bytes.getvalue()).decode(),
            })
            size = Image.open(io.BytesIO(base64.b64decode(enhance["imageBase64"]))).size
            check = {"status": health, "engines": status["enginesAvailable"], "benchmark": benchmark,
                     "enhancement": {"deviceUsed": enhance["deviceUsed"], "size": list(size)}}
            assert health["cudaAvailable"] == expect_gpu
            assert benchmark["gpuExecuted"] == expect_gpu and benchmark["cpuMs"] > 0
            assert check["enhancement"] == {"deviceUsed": "CPU", "size": [32, 32]}
            if expect_gpu:
                import torch
                assert benchmark["gpuMs"] > 0
                values = torch.arange(16, dtype=torch.float32).reshape(4, 4)
                gpu = values.cuda()
                start, end = torch.cuda.Event(enable_timing=True), torch.cuda.Event(enable_timing=True)
                start.record()
                product = gpu @ gpu
                end.record()
                end.synchronize()
                assert product.is_cuda and torch.equal(product.cpu(), values @ values)
                check["cudaProof"] = {"torch": torch.__version__, "cuda": torch.version.cuda,
                                      "device": torch.cuda.get_device_name(), "resultDevice": str(product.device),
                                      "eventTimeMs": start.elapsed_time(end), "matchesCpu": True}
            else:
                assert benchmark["gpuMs"] is None and benchmark["speedupFactor"] is None
            print(json.dumps(check, indent=2))
        finally:
            server.should_exit = True
            thread.join(timeout=5)


if __name__ == "__main__":
    main()
