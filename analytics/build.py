"""
Joins the files in source/ into one index.html that works offline.

Run:  python analytics/build.py
"""
import base64
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "source"
MODULES = {"engine.js": "Engine", "city.js": "City", "art.js": "Art"}     # app.js comes last and uses these


def read(name):
    return (SOURCE / name).read_text(encoding="utf-8")


def wrap_module(file, name):
    """A module that Node can import becomes one object in the page, for example Engine."""
    code = read(file)
    names = re.findall(r"^export (?:const|function) (\w+)", code, flags=re.M)
    code = re.sub(r"^export ", "", code, flags=re.M)
    return f"const {name} = (() => {{\n{code}\nreturn {{ {', '.join(names)} }};\n}})();"


def use_modules(code):
    """app.js imports from ./engine.js and the others. In the page it reads the same names from those objects."""
    for file, name in MODULES.items():
        code, found = re.subn(r'^import (\{[^}]*\}) from "\./' + re.escape(file) + '";', rf"const \1 = {name};", code, flags=re.M)
        if found != 1:
            raise SystemExit(f"app.js must import from ./{file} exactly once")
    return code


def embed_json(name):
    return read(name).replace("</", "<\\/")      # so no text in the data can end the script tag


def main():
    font = base64.b64encode((SOURCE / "font" / "anek-latin.woff2").read_bytes()).decode()
    parts = {
        "STYLES": read("styles.css").replace("FONT_DATA", font),
        "WEB_DATA": embed_json("web_data.json"),
        "MAP_DATA": embed_json("map_data.json"),
        "MODULES": "\n".join([*(wrap_module(f, n) for f, n in MODULES.items()), use_modules(read("app.js"))]),
    }
    page = read("page.html")
    for name, text in parts.items():
        marker = f"<!--{name}-->"
        if page.count(marker) != 1:
            raise SystemExit(f"page.html must contain {marker} exactly once")
        page = page.replace(marker, text)
    outside = re.findall(r'(?:src|href)="(?:https?:)?//[^"]*"|@import|url\((?!data:)', re.sub(r"<script.*?</script>", "", page, flags=re.S))
    if outside:
        raise SystemExit(f"The page must not load anything from outside: {outside}")
    target = ROOT / "index.html"
    target.write_text(page, encoding="utf-8", newline="\n")
    print(f"Wrote index.html ({target.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
