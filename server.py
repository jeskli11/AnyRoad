import argparse
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
GLO30_TILE_PATTERN = re.compile(r"([NS]\d{2}_00_[EW]\d{3}_00)")
GLO30_BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
FORWARDED_HEADERS = (
    "Accept-Ranges",
    "Content-Length",
    "Content-Range",
    "Content-Type",
    "ETag",
    "Last-Modified",
)


class AnyRoadHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_HEAD(self):
        if self.path.startswith("/api/glo30/"):
            self.proxy_glo30_tile(include_body=False)
            return
        super().do_HEAD()

    def do_GET(self):
        if self.path.startswith("/api/glo30/"):
            self.proxy_glo30_tile(include_body=True)
            return
        super().do_GET()

    def proxy_glo30_tile(self, include_body):
        tile_name = self.path[len("/api/glo30/"):]
        if not GLO30_TILE_PATTERN.fullmatch(tile_name):
            self.send_error(404, "Unknown Copernicus GLO-30 tile.")
            return

        range_header = self.headers.get("Range")
        if include_body and not range_header:
            self.send_error(400, "A byte range is required for cloud-optimized GeoTIFF access.")
            return

        file_name = f"Copernicus_DSM_COG_10_{tile_name}_DEM"
        tile_url = f"{GLO30_BUCKET}/{file_name}/{file_name}.tif"
        request_headers = {}
        if range_header:
            request_headers["Range"] = range_header
        if self.headers.get("If-Range"):
            request_headers["If-Range"] = self.headers["If-Range"]

        try:
            request = Request(tile_url, headers=request_headers, method="HEAD" if not include_body else "GET")
            with urlopen(request, timeout=30) as response:
                self.send_response(response.status)
                for header in FORWARDED_HEADERS:
                    value = response.headers.get(header)
                    if value:
                        self.send_header(header, value)
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                if include_body:
                    self.wfile.write(response.read())
        except HTTPError as error:
            self.send_response(error.code)
            self.send_header("Content-Length", "0")
            self.end_headers()
        except (TimeoutError, URLError, OSError) as error:
            self.send_error(502, f"Could not retrieve the GLO-30 tile: {error}")


def main():
    parser = argparse.ArgumentParser(description="Serve the AnyRoad preview and proxy public GLO-30 COG byte ranges.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), AnyRoadHandler)
    print(f"AnyRoad preview listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
