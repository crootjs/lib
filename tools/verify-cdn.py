"""Mencocokkan semua berkas sebuah rilis di jsDelivr dengan integrity.json-nya. Dijalankan workflow
setelah tag dibuat, sebelum pin dinaikkan:

    python3 tools/verify-cdn.py 0.0.44

Berkas yang belum tersedia atau belum cocok di-purge dan dicoba lagi. Kalau min/, .js, atau .css
tetap tidak cocok, keluar dengan kode 1, supaya versi itu tidak diumumkan. Nama lama *.min.js dan
*.min.css hanya diperingatkan: jsDelivr kadang menggantinya selamanya dengan hasil minifier-nya
sendiri (lihat tools/build-min.py). Diunduh satu per satu, karena beban serentak memperbesar
kemungkinan itu.
"""
import base64
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

ATTEMPTS = 6
WAIT = 10


def fetch(url):
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            return response.read()
    except (urllib.error.URLError, TimeoutError):
        return None


def matches(base, name, expected):
    data = fetch(base + name)
    return data is not None and "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode() == expected


def main():
    if len(sys.argv) != 2:
        sys.exit("Pakai: python3 tools/verify-cdn.py <versi>")
    path = f"gh/crootjs/lib@{sys.argv[1]}/"
    base = "https://cdn.jsdelivr.net/" + path
    raw = None
    for _ in range(ATTEMPTS):
        raw = fetch(base + "integrity.json")
        if raw:
            break
        fetch("https://purge.jsdelivr.net/" + path + "integrity.json")
        time.sleep(WAIT)
    if not raw:
        sys.exit(f"{base}integrity.json tidak tersedia.")
    files = json.loads(raw)["files"]
    legacy = [name for name in files if name.endswith((".min.js", ".min.css"))]
    failed = []
    for name in sorted(files, key=lambda name: (name in legacy, name)):
        ok = matches(base, name, files[name])
        # Mengulang nama lama tidak ada gunanya: hasil buatan jsDelivr tersimpan permanen.
        for _ in range(0 if name in legacy else ATTEMPTS):
            if ok:
                break
            fetch("https://purge.jsdelivr.net/" + path + name)
            time.sleep(WAIT)
            ok = matches(base, name, files[name])
        if not ok:
            failed.append(name)
            print(f"{name}: TIDAK COCOK")
    replaced = [name for name in failed if name in legacy]
    broken = [name for name in failed if name not in legacy]
    print(f"{len(files) - len(failed)} dari {len(files)} berkas cocok dengan integrity.json.")
    if replaced:
        print(f"::warning::jsDelivr mengganti {', '.join(replaced)} dengan hasil minifier-nya sendiri; versi di min/ tidak terpengaruh.")
    if broken:
        print(f"::error::Tidak cocok di jsDelivr: {', '.join(broken)}")
        sys.exit(1)


if __name__ == "__main__":
    main()
