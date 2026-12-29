"""Check the local server: pages, the probe experiment, and refused requests."""

import http.client
import json
from pathlib import Path
import sys
from threading import Thread

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import run_app  # noqa: E402


@pytest.fixture(scope="module")
def server():
    app_server = run_app.create_server(0)
    Thread(target=app_server.serve_forever, daemon=True).start()
    yield app_server
    app_server.shutdown()
    app_server.server_close()


def request(server, method, path, value=None, headers=None):
    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=60)
    body = None if value is None else json.dumps(value)
    connection.request(method, path, body, headers or {})
    response = connection.getresponse()
    content = response.read()
    connection.close()
    return response.status, content


def test_page_and_all_its_files_load(server):
    status, page = request(server, "GET", "/")
    assert status == 200 and b'"roost_lab": "/python_bridge.js"' in page
    for path in ["/python_bridge.js", *run_app.page_files()]:
        assert request(server, "GET", path)[0] == 200


def test_experiment_runs_once_per_page_load(server):
    request(server, "GET", "/")
    status, content = request(server, "POST", "/api/submit_json", [4, 512])
    record = json.loads(content)
    assert status == 200 and record["status"] == "complete"
    assert record["analysis"]["returned_total"] == 512
    assert request(server, "POST", "/api/submit_json", [4, 512])[0] == 400

    request(server, "GET", "/")
    assert request(server, "POST", "/api/submit_json", [2, 128])[0] == 200


def test_game_loads_without_qiskit(server, monkeypatch):
    monkeypatch.setattr(run_app, "load_experiment", lambda: (None, None))
    assert request(server, "GET", "/")[0] == 200
    status, content = request(server, "POST", "/api/submit_json", [4, 512])
    assert status == 503 and "requirements.txt" in json.loads(content)["error"]


def test_other_websites_files_and_bad_settings_are_refused(server):
    foreign_origin = {"Origin": "http://example.com"}
    request(server, "GET", "/")
    assert (
        request(server, "POST", "/api/submit_json", [4, 512], foreign_origin)[0] == 403
    )
    assert request(server, "GET", "/", headers={"Host": "example.com"})[0] == 403
    assert request(server, "GET", "/roost_lab.py")[0] == 404
    assert request(server, "POST", "/api/download_json", [])[0] == 404
    assert request(server, "POST", "/api/submit_json", [3, 512])[0] == 400
