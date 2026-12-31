"""
Joins the files in source/ into one index.html that works offline.

Run:  python analytics/build.py
"""
import base64
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "source"
NAME = "Surge Dispatch"        # what the page calls the project. The sources write APP_NAME instead
MODULES = {                   # each may use the ones before it. app.js comes last
    "engine.js": "Engine", "scenarios.js": "Scenarios", "explain.js": "Explain", "decisions.js": "Decisions", "whatif.js": "WhatIf", "csv.js": "Csv",
    "city.js": "City", "art.js": "Art", "page.js": "Page", "evening.js": "Evening", "pictures.js": "Pictures", "charts.js": "Charts",
    "desk.js": "Desk", "live.js": "Live", "paper.js": "Paper", "dashboard.js": "Dashboard",
}
EMBEDDED = {"WEB_DATA": "web_data.json", "MAP_DATA": "map_data.json", "BENCHMARK": "benchmark.json", "IDEAS": "ideas.json"}


def read(name):
    return (SOURCE / name).read_text(encoding="utf-8")


def wrap_module(file, name):
    """A module that Node can import becomes one object in the page, for example Engine."""
    code = use_modules(read(file))
    names = re.findall(r"^export (?:const|function\*?) ([\w$]+)", code, flags=re.M)
    code = re.sub(r"^export ", "", code, flags=re.M)
    return f"const {name} = (() => {{\n{code}\nreturn {{ {', '.join(names)} }};\n}})();"


def exports_of(file):
    return set(re.findall(r"^export (?:const|function\*?) ([\w$]+)", read(file), flags=re.M))


def use_modules(code):
    """Where a file imports from ./engine.js, the page reads the same names from the object Engine."""
    for names, file in re.findall(r'^import \{([^}]*)\} from "\./([\w.]+)";', code, flags=re.M):
        missing = {n.strip() for n in names.split(",") if n.strip()} - exports_of(file)
        if missing:
            raise SystemExit(f"{file} does not export {', '.join(sorted(missing))}. Write one export for each name")
    for file, name in MODULES.items():
        code = re.sub(r'^import (\{[^}]*\}) from "\./' + re.escape(file) + '";', rf"const \1 = {name};", code, flags=re.M)
    if re.search(r"^import ", code, flags=re.M):
        raise SystemExit("A file imports something that is not in the list of modules")
    return code


def embed_json(name):
    return read(name).replace("</", "<\\/")      # so no text in the data can end the script tag


def main():
    font = base64.b64encode((SOURCE / "font" / "anek-latin.woff2").read_bytes()).decode()
    parts = {
        "STYLES": read("styles.css").replace("FONT_DATA", font),
        **{name: embed_json(file) for name, file in EMBEDDED.items()},
        "MODULES": "\n".join([*(wrap_module(f, n) for f, n in MODULES.items()), use_modules(read("app.js"))]),
    }
    page = read("page.html")
    for name, text in parts.items():
        marker = f"<!--{name}-->"
        if page.count(marker) != 1:
            raise SystemExit(f"page.html must contain {marker} exactly once")
        page = page.replace(marker, text)
    page = page.replace("APP_NAME", NAME)
    outside = re.findall(r'(?:src|href)="(?:https?:)?//[^"]*"|@import|url\((?!data:)', re.sub(r"<script.*?</script>", "", page, flags=re.S))
    if outside:
        raise SystemExit(f"The page must not load anything from outside: {outside}")
    target = ROOT / "index.html"
    target.write_text(page, encoding="utf-8", newline="\n")
    print(f"Wrote index.html ({target.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
