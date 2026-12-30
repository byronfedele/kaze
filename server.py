import http.server
import urllib.request
import urllib.parse
import json
import os

PORT = 8000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class KazeHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def do_GET(self):
        if self.path.startswith('/api/jisho?'):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            keyword = query.get('keyword', [''])[0]
            target = 'https://jisho.org/api/v1/search/words?keyword=' + urllib.parse.quote(keyword)
            try:
                req = urllib.request.Request(target, headers={'User-Agent': 'Kaze-Local/1.0'})
                with urllib.request.urlopen(req, timeout=10) as resp:
                    data = resp.read()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(data)
            except Exception as e:
                self.send_response(502)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'error': str(e)}).encode('utf-8'))
            return
        super().do_GET()

if __name__ == '__main__':
    print(f'Starting Kaze (with live Jisho proxy) at http://localhost:{PORT}')
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), KazeHandler).serve_forever()
