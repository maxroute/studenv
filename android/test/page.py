"""Runs one line of JavaScript in Studenv's own page and prints the answer: page.py <port> <script>.
The emulator's build of Android lets it; a person's phone doesn't (StudenvActivity.java)."""
import base64, json, os, socket, struct, sys, urllib.request

port, script = int(sys.argv[1]), sys.argv[2]
pages = json.load(urllib.request.urlopen(f"http://localhost:{port}/json", timeout=5))
where = next(p for p in pages if p["type"] == "page")["webSocketDebuggerUrl"].split("/", 3)[3]
link = socket.create_connection(("localhost", port), timeout=10)
link.sendall((f"GET /{where} HTTP/1.1\r\nHost: localhost:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
              f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
read = link.makefile("rb")
while read.readline().strip():
    pass
ask = json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": script, "returnByValue": True, "userGesture": True}}).encode()
mask = os.urandom(4)
size = bytes([0x80 | len(ask)]) if len(ask) < 126 else b"\xfe" + struct.pack(">H", len(ask))
link.sendall(b"\x81" + size + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(ask)))
while True:
    read.read(1)
    size = read.read(1)[0]
    if size == 126: size = struct.unpack(">H", read.read(2))[0]
    elif size == 127: size = struct.unpack(">Q", read.read(8))[0]
    said = json.loads(read.read(size))
    if said.get("id") == 1:
        print(said["result"]["result"].get("value", ""))
        break
