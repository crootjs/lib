"""Membuat folder min/ (dianjurkan untuk produksi) dan nama lama *.min.js / *.min.css di folder utama.

min/<modul>.js, min/<nama>.css: isi yang sama dengan .min.js/.min.css, tetapi tanpa ".min" di namanya.
jsDelivr memperkecil sendiri berkas bernama *.min.js/*.min.css yang dikiranya tidak ada; kalau
pengambilan berkas dari GitHub lambat, berkas rilis yang sebenarnya ada pun diganti hasil itu, untuk
selamanya (purge tidak menolong). Setiap rilis 0.0.38-0.0.43 kena di 1-2 berkas, sehingga hash SRI-nya
tidak cocok. Nama tanpa ".min" selalu disajikan apa adanya.

min/<modul>.css untuk modul yang menyisipkan <style>: gaya yang sama sebagai berkas, untuk halaman
dengan Content-Security-Policy ketat (<link id="crootjs-<modul>-style">; modul lalu tidak menyisipkan).

Nama lama: <modul>.min.js (dan .min.js.map) untuk setiap modul, dengan import relatif yang
diarahkan ke ./<modul>.min.js, dan <nama>.min.css (dan .min.css.map) untuk setiap .css. Dipakai
tools/release.py: berkasnya masuk ke commit tag rilis saja, bukan ke main, lalu jsDelivr
menyajikannya apa adanya.

Tanpa ini jsDelivr memperkecil sendiri, tetapi tidak mengubah path import: api.min.js mengimpor
"./storage.js", sehingga halaman yang juga memuat storage.min.js mendapat dua salinan modul
storage, masing-masing dengan state sendiri (mapmodel.js + model3d.js lebih parah: viewer yang
dibuat lewat satu salinan tidak dikenal salinan lain).

.min.css dibuat sendiri (sejak 0.0.43) karena .min.css buatan jsDelivr bisa berubah kalau
minifier mereka diperbarui, sehingga hash SRI-nya tidak bisa diterbitkan.

Sekaligus menulis integrity.json: hash SRI (sha384) setiap .js, .css, dan berkas hasil build, plus
import relatif tiap modul, untuk atribut integrity dan tools/bump-pins.py. jsDelivr menyajikan
berkas dari tag byte per byte, jadi hash ini cocok dengan yang diunduh browser.

    python3 tools/build-min.py          # terser dan lightningcss lewat npx (versi dipatok)
    TERSER=/path/ke/terser LIGHTNINGCSS=/path/ke/lightningcss python3 tools/build-min.py
"""
import base64
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

LIB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TERSER = os.environ.get("TERSER", "npx --yes terser@5.51.4").split()
# Tanpa --targets: sintaks modern (@layer, :has(), @container) dibiarkan apa adanya.
LIGHTNINGCSS = os.environ.get("LIGHTNINGCSS", "npx --yes lightningcss-cli@1.33.0").split()
# Skrip klasik (bukan modul ES): dimuat lewat importScripts di service worker pengguna.
CLASSIC = {"serviceworker.js"}
# from "./x.js", import "./x.js", import("./x.js"), export ... from "./x.js"
RELATIVE = re.compile(r"""((?:\bfrom|\bimport)\s*\(?\s*)(["'])\./([\w-]+)\.js\2""")
# Import dinamis dengan URL hasil hitungan (sibling() di openapi.js), yang tidak terbaca regex.
DYNAMIC = {"openapi": ["yaml", "markdown"]}
MIN = os.path.join(LIB, "min")
STYLE_ID = re.compile(r'style\.id = "crootjs-([\w]+)-style"')
# Menjalankan injectStyles() dengan document tiruan dan mencetak CSS-nya.
EXTRACT = """
let css;
globalThis.window = { addEventListener() {} };   // pwa.js
globalThis.document = {
    getElementById: () => null,
    createElement: () => ({ set textContent(text) { css = text; } }),
    head: { querySelectorAll: () => [], prepend() {}, append() {}, appendChild() {} }
};
const { __injectStyles } = await import(process.argv[1]);
__injectStyles();
process.stdout.write(css);
"""
MIN_RELATIVE = re.compile(r"""(?:\bfrom|\bimport)\s*\(?\s*["']\./([\w-]+)\.min\.js["']""")


def modules():
    return sorted(name for name in map(os.path.basename, glob.glob(os.path.join(LIB, "*.js")))
                  if not name.endswith(".min.js"))


def stylesheets():
    return sorted(name for name in map(os.path.basename, glob.glob(os.path.join(LIB, "*.css")))
                  if not name.endswith(".min.css"))


def build_css(name, target, cwd=LIB):
    result = subprocess.run(LIGHTNINGCSS + ["--minify", "--sourcemap", name, "-o", os.path.join(LIB, target)],
                            cwd=cwd, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f"lightningcss {name} gagal:\n{result.stderr}")
    return target


def build_module_css():
    """min/<modul>.css dari <style> yang disisipkan modul."""
    built = []
    with tempfile.TemporaryDirectory() as workdir:
        styled = []
        for name in modules():
            source = open(os.path.join(LIB, name), encoding="utf-8").read()
            found = STYLE_ID.search(source)
            if found:
                if found.group(1) != name[:-3]:
                    sys.exit(f"{name}: id gaya harus crootjs-{name[:-3]}-style, bukan crootjs-{found.group(1)}-style")
                source += "\nexport { injectStyles as __injectStyles };\n"
                styled.append(name[:-3])
            open(os.path.join(workdir, name), "w", encoding="utf-8").write(source)
        open(os.path.join(workdir, "package.json"), "w").write('{"type": "module"}')
        for module in styled:
            result = subprocess.run(["node", "--input-type=module", "-e", EXTRACT, os.path.join(workdir, module + ".js")],
                                    capture_output=True, text=True)
            if result.returncode != 0 or not result.stdout.strip():
                sys.exit(f"CSS {module}.js gagal diambil:\n{result.stderr}")
            open(os.path.join(workdir, module + ".css"), "w", encoding="utf-8").write(result.stdout)
            built.append(build_css(module + ".css", f"min/{module}.css", workdir))
    return built


def build(name, workdir, folder):
    source = open(os.path.join(LIB, name), encoding="utf-8").read()
    # Di min/ nama modul tidak berubah, jadi import-nya juga tidak.
    rewritten = source if folder else RELATIVE.sub(lambda m: f"{m.group(1)}{m.group(2)}./{m.group(3)}.min.js{m.group(2)}", source)
    # Nama berkas sumber sama dengan aslinya, supaya source map menunjuk ke nama yang dikenal.
    temp = os.path.join(workdir, name)
    open(temp, "w", encoding="utf-8").write(rewritten)
    target = "min/" + name if folder else name[:-3] + ".min.js"
    args = TERSER + [name, "-c", "-m", "-o", os.path.join(LIB, target),
                     "--source-map", f"url='{os.path.basename(target)}.map',includeSources"]
    if name not in CLASSIC:
        args.append("--module")
    result = subprocess.run(args, cwd=workdir, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f"terser {name} gagal:\n{result.stderr}")
    output = open(os.path.join(LIB, target), encoding="utf-8").read()
    leftover = RELATIVE.findall(output.replace(".min.js", ".MIN"))
    if leftover and not folder:
        sys.exit(f"{target} masih mengimpor versi biasa: {leftover}")
    return target


def sri(path):
    return "sha384-" + base64.b64encode(hashlib.sha384(open(path, "rb").read()).digest()).decode()


def write_integrity(built, css):
    names = sorted(modules() + stylesheets() + built + ["min/" + name for name in modules()] + css)
    # Dari hasil terser, yang sudah tanpa komentar (contoh import di komentar tidak ikut);
    # modul .js mengimpor nama yang sama tanpa .min.
    imports = {}
    for name in built:
        output = open(os.path.join(LIB, name), encoding="utf-8").read()
        found = list(dict.fromkeys(MIN_RELATIVE.findall(output) + DYNAMIC.get(name[:-7], [])))
        if found:
            imports[name] = [dep + ".min.js" for dep in found]
            imports[name[:-7] + ".js"] = [dep + ".js" for dep in found]
            imports["min/" + name[:-7] + ".js"] = [f"min/{dep}.js" for dep in found]
    data = {"files": {name: sri(os.path.join(LIB, name)) for name in names}, "imports": imports}
    with open(os.path.join(LIB, "integrity.json"), "w", encoding="utf-8") as file:
        json.dump(data, file, indent=1)
        file.write("\n")


def main():
    clash = {name[:-3] for name in modules()} & {name[:-4] for name in stylesheets()}
    if clash:
        sys.exit(f"Nama .css sama dengan modul, min/<nama>.css jadi rancu: {sorted(clash)}")
    shutil.rmtree(MIN, ignore_errors=True)
    os.mkdir(MIN)
    built = []
    with tempfile.TemporaryDirectory() as workdir:
        for name in modules():
            built.append(build(name, workdir, folder=False))
            build(name, workdir, folder=True)
    css = [build_css(name, name[:-4] + ".min.css") for name in stylesheets()]
    css += [build_css(name, "min/" + name) for name in stylesheets()]
    module_css = build_module_css()
    write_integrity(built, css + module_css)
    print(f"{len(built)} modul dan {len(stylesheets())} stylesheet diperkecil ke min/ dan nama .min lama, "
          f"{len(module_css)} CSS modul ke min/, hash di integrity.json")


if __name__ == "__main__":
    main()
