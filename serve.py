#!/usr/bin/env python3
"""A tiny development server for this folder: python3 serve.py [port]

Unlike `python -m http.server`, it has a long listen backlog, so loading many modules at once does
not get connections reset, and it makes the browser revalidate, so that edits show on reload.
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'  # keep-alive

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


class Server(ThreadingHTTPServer):
    request_queue_size = 128


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
    handler = partial(Handler, directory=str(Path(__file__).resolve().parent))
    with Server(('127.0.0.1', port), handler) as server:
        print(f'Serving http://localhost:{port}')
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
