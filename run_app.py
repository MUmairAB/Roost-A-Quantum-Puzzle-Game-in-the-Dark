"""Play Roost in the browser and run its Qiskit probe experiment locally."""

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib
import json
from pathlib import Path
import sys

APP_FOLDER = Path(__file__).resolve().parent / "app"
sys.path.insert(0, str(APP_FOLDER))

PYTHON_CALLS = ("submit_json", "collect_json")
MAX_REQUEST_BYTES = 4096

# On Qollab, the page imports roost_lab.py directly. Here the import map points to
# this small module, which sends the same calls to the local server.
PYTHON_BRIDGE = """
const callPython = name => ({
  callPromising: async (...values) => {
    const settings = values.filter(value => value !== globalThis.backend);
    const response = await fetch('/api/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(JSON.parse(text).error);
    return text;
  },
});
export const submit_json = callPython('submit_json');
export const collect_json = callPython('collect_json');
"""

PAGE_TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Roost</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/main.css">
<style>body {{ margin: 0; background: #faf8f1; }}</style>
<script type="importmap">{{"imports": {{"roost_lab": "/python_bridge.js"}}}}</script>
<script>globalThis.backend = {{ name: "local simulator" }};</script>
</head>
<body>
{body}
<script type="module" src="/main.js"></script>
</body>
</html>"""


def page_files():
    """Only the page's own scripts and styles are served."""
    files = [APP_FOLDER / "main.css", APP_FOLDER / "main.js"]
    files += sorted((APP_FOLDER / "src").glob("*.js"))
    return {f"/{path.relative_to(APP_FOLDER).as_posix()}": path for path in files}


def load_experiment():
    """Import the experiment fresh, because it allows one run per page load."""
    try:
        import roost_lab
        from qiskit.providers.basic_provider import BasicSimulator
    except ModuleNotFoundError:
        # The game itself needs no packages.
        return None, None
    return importlib.reload(roost_lab), BasicSimulator()


class AppHandler(BaseHTTPRequestHandler):
    def send_content(self, status, content, content_type="application/json"):
        data = content.encode() if isinstance(content, str) else content
        self.send_response(status)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_error_message(self, status, message):
        self.send_content(status, json.dumps({"error": message}))

    def is_local_request(self):
        # Another website open in the browser must not reach this server.
        port = self.server.server_port
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        return host in {f"127.0.0.1:{port}", f"localhost:{port}"} and origin in {
            None,
            f"http://{host}",
        }

    def do_GET(self):
        files = page_files()
        if not self.is_local_request():
            self.send_error_message(403, "Only local requests are accepted.")
        elif self.path == "/":
            self.server.experiment, self.server.backend = load_experiment()
            page_body = (APP_FOLDER / "index.html").read_text(encoding="utf-8")
            self.send_content(200, PAGE_TEMPLATE.format(body=page_body), "text/html")
        elif self.path == "/python_bridge.js":
            self.send_content(200, PYTHON_BRIDGE, "text/javascript")
        elif self.path in files:
            content_type = (
                "text/css" if self.path.endswith(".css") else "text/javascript"
            )
            self.send_content(200, files[self.path].read_bytes(), content_type)
        else:
            self.send_error_message(404, "Not found.")

    def do_POST(self):
        function_name = self.path.removeprefix("/api/")
        if not self.is_local_request():
            self.send_error_message(403, "Only local requests are accepted.")
            return
        if function_name not in PYTHON_CALLS:
            self.send_error_message(404, "Not found.")
            return
        if self.server.experiment is None:
            self.send_error_message(
                503, "Install the packages in requirements.txt to run the experiment"
            )
            return
        try:
            request_bytes = int(self.headers.get("Content-Length", "0"))
            if not 0 < request_bytes <= MAX_REQUEST_BYTES:
                raise ValueError("The request is empty or too large.")
            settings = json.loads(self.rfile.read(request_bytes))
            if function_name == "submit_json":
                settings = [self.server.backend, *settings]
            python_function = getattr(self.server.experiment, function_name)
            self.send_content(200, python_function(*settings))
        except (ValueError, TypeError) as error:
            self.send_error_message(400, str(error))
        except Exception as error:
            self.send_error_message(500, f"{type(error).__name__}: {error}")

    def log_message(self, *args):
        """Keep the terminal quiet; errors are shown on the page."""


def create_server(port):
    server = HTTPServer(("127.0.0.1", port), AppHandler)
    server.experiment, server.backend = load_experiment()
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    arguments = parser.parse_args()

    server = create_server(arguments.port)
    print(f"Roost is running at http://127.0.0.1:{server.server_port}/")
    if server.experiment is None:
        print("Qiskit is not installed, so only the game is available.")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
