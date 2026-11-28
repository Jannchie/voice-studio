"""生成前端用的图标 sprite：src/tts_service/static/icons.svg。

图标来自 Jannchie Icons（https://icons.jannchie.com，npm 包 @jannchie/icons-svg）。
前端没有构建步骤，跨域的 <use> 又不能用，所以这里按清单把用到的图标从 jsDelivr 上
固定版本的地址取下来，拼成一个同源的 sprite 并提交进仓库。页面运行时不会访问 jsDelivr。

    uv run python scripts/build_icons.py            # 按 icons.json 重新生成
    uv run python scripts/build_icons.py --check    # 只核对清单和界面代码是否一致，不联网

要加图标：把名字写进 src/tts_service/static/icons.json 的 "icons"（名字以包里的 names.json 为准），
再运行本脚本。升级图标库：改 icons.json 里的 "version"。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from html import escape
from pathlib import Path
from xml.etree import ElementTree as ET

STATIC = Path(__file__).resolve().parent.parent / "src" / "tts_service" / "static"
MANIFEST = STATIC / "icons.json"
OUTPUT = STATIC / "icons.svg"

SVG_NS = "http://www.w3.org/2000/svg"
NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")

# 下载回来的内容只当数据看：只接受这些元素和属性，其余一律拒绝
SHAPES = {"path", "circle", "ellipse", "rect", "line", "polyline", "polygon"}
ALLOWED_TAGS = SHAPES | {"g"}
ALLOWED_ATTRS = {
    "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points",
    "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray",
    "stroke-dashoffset", "stroke-miterlimit", "fill-rule", "clip-rule", "opacity", "fill-opacity",
    "stroke-opacity", "transform",
}
# <svg> 根上的这些属性由页面里引用图标的那个 <svg> 提供（见 ui.js 的 icon()），值不一样时才带进 sprite
ROOT_DEFAULTS = {
    "fill": "none", "stroke": "currentColor", "stroke-width": "1.5",
    "stroke-linecap": "round", "stroke-linejoin": "round",
}
SAFE_VALUE = re.compile(r"^[\w\s.,#%()+\-]*$")


class IconError(Exception):
    pass


def load_manifest() -> dict:
    manifest = json.loads(MANIFEST.read_text("utf-8"))
    version = manifest.get("version", "")
    if not VERSION_RE.match(version):
        raise IconError(f'icons.json 的 version 必须是确切版本号（如 0.21.1），现在是 {version!r}')
    if manifest.get("style") not in {"svg", "svg-bold", "svg-sharp"}:
        raise IconError("icons.json 的 style 只能是 svg / svg-bold / svg-sharp")
    names = manifest.get("icons", [])
    bad = [n for n in names if not isinstance(n, str) or not NAME_RE.match(n)]
    if bad:
        raise IconError(f"图标名不合法：{bad}")
    if len(set(names)) != len(names):
        raise IconError("icons.json 里有重复的图标名")
    return manifest


def used_in_ui() -> set[str]:
    """界面代码里明确写出来的图标名：icon("x")、icon: "x"、leading: "x"、icons.svg#x。"""
    found: set[str] = set()
    patterns = [
        re.compile(r'\bicon\(\s*"([a-z0-9-]+)"'),
        re.compile(r'\b(?:icon|leading):\s*"([a-z0-9-]+)"'),
        re.compile(r'icons\.svg#([a-z0-9-]+)'),
        re.compile(r'\?\s*"([a-z0-9-]+)"\s*:\s*"([a-z0-9-]+)"\)'),  # icon(cond ? "a" : "b")
    ]
    for path in [*STATIC.glob("*.js"), STATIC / "index.html"]:
        text = path.read_text("utf-8")
        for pattern in patterns[:3]:
            found.update(pattern.findall(text))
        for line in text.splitlines():
            if "icon(" in line:
                for pair in patterns[3].findall(line):
                    found.update(pair)
    return found


def check_usage(names: list[str]) -> bool:
    used = used_in_ui()
    listed = set(names)
    missing = sorted(used - listed)
    unused = sorted(listed - used)
    if missing:
        print(f"used by the UI but missing from icons.json: {', '.join(missing)}", file=sys.stderr)
    if unused:
        print(f"listed in icons.json but not used by the UI (can be removed): {', '.join(unused)}")
    return not missing


def fetch(url: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "icon-sprite-builder"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            data = response.read(200_000)
    except urllib.error.HTTPError as exc:
        raise IconError(f"{url} → HTTP {exc.code}") from exc
    except urllib.error.URLError as exc:
        raise IconError(f"{url} → {exc.reason}") from exc
    return data.decode("utf-8")


def local(tag: str) -> str:
    return tag.split("}", 1)[1] if tag.startswith("{") else tag


def render(element: ET.Element, name: str) -> str:
    tag = local(element.tag)
    if tag not in ALLOWED_TAGS or (element.tag.startswith("{") and not element.tag.startswith(f"{{{SVG_NS}}}")):
        raise IconError(f"{name}: 不认识的元素 <{tag}>")
    attrs = []
    for key, value in element.attrib.items():
        if key not in ALLOWED_ATTRS:
            raise IconError(f"{name}: <{tag}> 上有不认识的属性 {key}")
        if not SAFE_VALUE.match(value):
            raise IconError(f"{name}: 属性 {key} 的值不像图形数据：{value[:40]!r}")
        attrs.append(f' {key}="{escape(value, quote=True)}"')
    if (element.text or "").strip():
        raise IconError(f"{name}: <{tag}> 里有文字内容")
    children = "".join(render(child, name) for child in element)
    return f"<{tag}{''.join(attrs)}>{children}</{tag}>" if children else f"<{tag}{''.join(attrs)}/>"


def to_symbol(name: str, source: str) -> str:
    if "<!DOCTYPE" in source or "<!ENTITY" in source:
        raise IconError(f"{name}: 不接受带 DOCTYPE 的文件")
    try:
        root = ET.fromstring(source)
    except ET.ParseError as exc:
        raise IconError(f"{name}: 不是合法的 XML（{exc}）") from exc
    if root.tag != f"{{{SVG_NS}}}svg":
        raise IconError(f"{name}: 根元素不是 <svg>")
    if root.get("viewBox") != "0 0 24 24":
        raise IconError(f"{name}: viewBox 不是 0 0 24 24")
    body = "".join(render(child, name) for child in root)
    if not any(local(el.tag) in SHAPES for el in root.iter()):
        raise IconError(f"{name}: 里面没有任何图形")
    # 根上的表现属性和约定的默认值不同的话，包一层 <g> 带过去
    extra = {k: root.get(k) for k in ROOT_DEFAULTS if root.get(k) not in (None, ROOT_DEFAULTS[k])}
    if extra:
        for key, value in extra.items():
            if not SAFE_VALUE.match(value):
                raise IconError(f"{name}: 根属性 {key} 的值不像图形数据")
        attrs = "".join(f' {k}="{escape(v, quote=True)}"' for k, v in extra.items())
        body = f"<g{attrs}>{body}</g>"
    return f'<symbol id="{name}" viewBox="0 0 24 24">{body}</symbol>'


def main() -> int:
    # Windows 控制台的编码不一定是 UTF-8，输出里有中文时别因此崩掉
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="只核对清单和界面代码，不下载、不写文件")
    args = parser.parse_args()

    try:
        manifest = load_manifest()
        names = sorted(manifest["icons"])
        consistent = check_usage(names)
        if args.check:
            return 0 if consistent else 1

        base = f"https://cdn.jsdelivr.net/npm/{manifest['package']}@{manifest['version']}/{manifest['style']}"
        symbols = []
        for name in names:
            symbols.append(to_symbol(name, fetch(f"{base}/{name}.svg")))
            print(f"  {name}")
    except IconError as exc:
        print(f"failed: {exc}", file=sys.stderr)
        return 1

    header = (
        f"<!-- 由 scripts/build_icons.py 生成，不要手改。"
        f"图标来自 Jannchie Icons（{manifest['package']}@{manifest['version']}，MIT），清单见 icons.json。 -->"
    )
    OUTPUT.write_text(
        f'{header}\n<svg xmlns="{SVG_NS}">\n' + "\n".join(symbols) + "\n</svg>\n",
        encoding="utf-8", newline="\n",
    )
    print(f"wrote {OUTPUT.relative_to(STATIC.parent.parent.parent)}: {len(symbols)} icons, {OUTPUT.stat().st_size} bytes")
    return 0 if consistent else 1


if __name__ == "__main__":
    sys.exit(main())
