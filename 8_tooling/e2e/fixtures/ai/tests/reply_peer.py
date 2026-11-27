"""AI_HTTP_REPLY_PEER, specified in ../spec.md."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from threading import Thread


class ReplyHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.states.append(request['state'])
        if len(self.server.states) == 1:
            reply = self.server.first_reply
        else:
            reply = (200, json.dumps({'answers': {
                key: {'type': 'noul', 'noul': 1.0} for key in request['questions']
            }}).encode())
        if reply is None:
            self.close_connection = True
            return
        status, body = reply
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class DecisionReplyPeer:
    def __init__(self, first_reply):
        self.server = HTTPServer(('127.0.0.1', 0), ReplyHandler)
        self.server.first_reply = first_reply
        self.server.states = self.states = []
        self.url = f'http://127.0.0.1:{self.server.server_port}/v1/systemone'
        self.thread = Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.025})
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
