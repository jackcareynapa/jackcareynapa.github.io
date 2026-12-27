#!/usr/bin/env python3
"""Build the Listening Station as plain static files.

Reads content/*.json and writes:
  assets/content.js                  all content, for the app
  index.html                         the room: the tapes in their cases, the deck empty
  <tape>/index.html                  that tape playing, track 1 on the display
  <tape>/<chapter>/index.html        that tape playing at that track
  text/index.html                    the whole site as one accessible plain document
  404.html                           unknown paths fall back to the station

Every generated page carries its own title, description, canonical URL, social
tags and a <noscript> copy of its content, so direct links work on any static
host (GitHub Pages, Cloudflare Pages, Netlify) and stay readable without JS.
Run:  python3 tools/build.py
"""
import hashlib
import html
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
TAPE_FILES = ["about", "projects", "resume", "coursework", "contact"]
BLOCK_TYPES = {"kicker", "h", "p", "list", "steps", "meta", "diagram", "plate", "actions", "entries",
               "courses", "placeholder", "email", "links", "note", "credit", "lies", "log"}
SAFE_HREF = re.compile(r"^(https://|mailto:|@pdf|@text)")


def load():
    site = json.loads((CONTENT / "site.json").read_text())
    tapes = json.loads((CONTENT / "tapes.json").read_text())
    sections = {t: json.loads((CONTENT / f"{t}.json").read_text()) for t in TAPE_FILES}
    validate(site, tapes, sections)
    return site, tapes, sections


def descriptions(site, sections):
    """What search engines and shared links show for each page, by path. Written for that page alone, under
    "_description" in the content files (the "_" keeps it out of the bundle the app downloads)."""
    out = {"": site["description"], "text/": site.get("_textDescription", "")}
    for tid, sec in sections.items():
        out[f"{tid}/"] = sec.get("_description", "")
        for c in sec["chapters"]:
            out[f"{tid}/{c['slug']}/"] = c.get("_description", "")
    return out


def webp_size(path):
    """width and height of a WebP picture, read from its header; None if it is something else"""
    d = path.read_bytes()[:40]
    if d[:4] != b"RIFF" or d[8:12] != b"WEBP":
        return None
    if d[12:16] == b"VP8 ":
        return int.from_bytes(d[26:28], "little") & 0x3FFF, int.from_bytes(d[28:30], "little") & 0x3FFF
    if d[12:16] == b"VP8L":
        n = int.from_bytes(d[21:25], "little")
        return (n & 0x3FFF) + 1, (n >> 14 & 0x3FFF) + 1
    return int.from_bytes(d[24:27], "little") + 1, int.from_bytes(d[27:30], "little") + 1


def validate(site, tapes, sections):
    errors = []
    about = descriptions(site, sections)
    for path, d in about.items():
        if not 50 <= len(d) <= 160:
            errors.append(f"/{path}: its _description must be 50 to 160 characters, got {len(d)}")
        if d and list(about.values()).count(d) > 1:
            errors.append(f"/{path}: shares its _description with another page")
    ids = [t["id"] for t in tapes]
    if ids != TAPE_FILES:
        errors.append(f"tapes.json order/ids must be {TAPE_FILES}, got {ids}")
    for link in site["links"]:
        if not link["url"].startswith("https://"):
            errors.append(f"site link must be https: {link['url']}")
    for tid, sec in sections.items():
        slugs = [c["slug"] for c in sec["chapters"]]
        if len(slugs) != len(set(slugs)):
            errors.append(f"{tid}: duplicate chapter slugs")
        for c in sec["chapters"] + sec.get("textEdition", []):
            if not re.fullmatch(r"[a-z0-9-]+", c["slug"]):
                errors.append(f"{tid}/{c['slug']}: bad slug")
            if not c.get("pages"):
                errors.append(f"{tid}/{c['slug']}: no pages")
            for p in c.get("pages", []):
                for b in p["blocks"]:
                    here, t, items = f"{tid}/{c['slug']}", b.get("t"), b.get("items", [])
                    if t not in BLOCK_TYPES:
                        errors.append(f"{here}: unknown block {t}")
                    for a in items if t == "actions" else []:
                        if not SAFE_HREF.match(a.get("href", "")):
                            errors.append(f"{here}: a button needs an address that starts with https://, mailto:, @pdf or @text: {a}")
                    if t == "plate":
                        f = ROOT / b.get("src", "")
                        size = webp_size(f) if f.is_file() else None
                        if not size or len(b.get("alt", "")) < 40:
                            errors.append(f"{here}: a picture needs a WebP file (src) and a description (alt) that says what is in it: {b.get('src')}")
                        else:
                            b["w"], b["h"] = size
                    for a in items if t == "courses" else []:
                        if not a.get("url", "").startswith("https://") or not all(a.get(k) for k in ("code", "name", "where", "text")):
                            errors.append(f"{here}: a course needs a code, name, place (where), text and an https address (url): {a}")
    if errors:
        sys.exit("Content errors:\n  " + "\n  ".join(errors))


def e(s):
    return html.escape(str(s), quote=True)


def resolve(href, site):
    base = site["base"]
    if href == "@pdf":
        return base + site["resumePdf"]
    if href.startswith("@text"):
        return base + "text/" + href[len("@text"):]
    return href


def ext(href):
    return ' target="_blank" rel="noopener"' if href.startswith("https://") else ""


def render_block(b, site, level=3):
    t = b["t"]
    if t == "kicker":
        return f'<p class="kicker">{e(b["text"])}</p>'
    if t == "h":
        return f"<h{level}>{e(b['text'])}</h{level}>"
    if t in ("p", "note", "credit"):
        return f'<p class="{t}">{e(b["text"])}</p>'
    if t == "placeholder":
        return f'<p class="placeholder">[Placeholder] {e(b["text"])}</p>'
    if t == "list":
        return "<ul>" + "".join(f"<li>{e(i)}</li>" for i in b["items"]) + "</ul>"
    if t == "steps":
        return "<ol>" + "".join(f"<li><strong>{e(i['title'])}.</strong> {e(i['text'])}</li>" for i in b["items"]) + "</ol>"
    if t == "lies":
        return "<ol>" + "".join(f"<li><del>{e(i['text'])}</del> {e(i['fix'])}</li>" for i in b["items"]) + "</ol>"
    if t == "meta":
        return "<dl>" + "".join(f"<dt>{e(k)}</dt><dd>{e(v)}</dd>" for k, v in b["rows"]) + "</dl>"
    if t == "diagram":
        return "<ol class=\"flow\">" + "".join(f"<li>{e(n['label'])}: {e(n['sub'])}</li>" for n in b["nodes"]) + f"</ol><p>{e(b.get('caption', ''))}</p>"
    if t == "plate":
        return f'<figure><img src="{e(site["base"] + b["src"])}" alt="{e(b["alt"])}" width="{b["w"]}" height="{b["h"]}" loading="lazy"></figure>'
    if t == "actions":
        return "<p>" + " · ".join(f'<a href="{e(resolve(a["href"], site))}"{ext(resolve(a["href"], site))}>{e(a["label"])}</a>' for a in b["items"]) + "</p>"
    if t == "entries":
        out = ""
        for i in b["items"]:
            out += f"<h{level + 1}>{e(i['title'])}, {e(i['org'])}</h{level + 1}><p>{e(i['where'])} · {e(i['when'])}</p><ul>" + "".join(f"<li>{e(x)}</li>" for x in i["bullets"]) + "</ul>"
        return out
    if t == "courses":
        return "<ul>" + "".join(f'<li><a href="{e(c["url"])}" target="_blank" rel="noopener">{e(c["name"])}</a> ({e(c["code"])}, {e(c["where"])}): {e(c["text"])}</li>' for c in b["items"]) + "</ul>"
    if t == "log":
        return "<ul>" + "".join(f'<li><a href="{e(site["base"] + i["track"] + "/")}">{e(i["title"])}</a>: {e(i["text"])}</li>' for i in b["items"]) + "</ul>"
    if t == "email":
        m = site["email"]
        return f'<p><a href="mailto:{e(m)}">{e(m)}</a></p>'
    if t == "links":
        return "<ul>" + "".join(f'<li><a href="{e(l["url"])}" target="_blank" rel="noopener">{e(l["label"])}: {e(l["handle"])}</a></li>' for l in site["links"]) + "</ul>"
    return ""


def render_chapter(ch, site, level=3):
    body = "".join(render_block(b, site, level + 1) for p in ch["pages"] for b in p["blocks"])
    return f"<h{level}>{e(ch['title'])}</h{level}>{body}"


SHELL = (ROOT / "tools" / "shell.html").read_text()
# loaded beside the page, not ahead of it: a font server that does not answer must not leave the page blank
FONTS = "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;600&family=Caveat:wght@700&family=Jost:wght@500;600&family=Pinyon+Script&family=Barlow+Semi+Condensed:wght@400;500;600&family=Fraunces:ital,opsz,wght@0,9..144,600;1,9..144,500&family=IBM+Plex+Mono:wght@400;500;600&family=Michroma&display=swap"


def fresh(name):
    """The address of a file, with a stamp that changes when the file does. Browsers keep files for ten minutes, and a new page must
    not run on an old file."""
    return f"{name}?v={hashlib.sha256((ROOT / name).read_bytes()).hexdigest()[:8]}"


def page(site, *, path, title, description, noscript, route_note=""):
    url = site["siteUrl"].rstrip("/") + site["base"] + path
    out = re.sub(r"\{\{FRESH:(.+?)\}\}", lambda m: fresh(m[1]), SHELL)
    for k, v in {
        "TITLE": e(title), "DESCRIPTION": e(description), "CANONICAL": e(url), "BASE": e(site["base"]),
        "OG_IMAGE": e(site["siteUrl"].rstrip("/") + site["base"] + "assets/og.jpg"),
        "NOSCRIPT": noscript, "OWNER": e(site["owner"]), "ROUTE_NOTE": route_note, "FONTS": FONTS,
    }.items():
        out = out.replace("{{" + k + "}}", v)
    return out


def write(rel, text):
    p = ROOT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)


def text_document(site, tapes, sections):
    parts = []
    for t in tapes:
        sec = sections[t["id"]]
        chs = "".join(f'<section id="{t["id"]}-{c["slug"]}">{render_chapter(c, site, 3)}</section>' for c in sec.get("textEdition", sec["chapters"]))
        parts.append(f'<section id="{t["id"]}"><h2>{e(t["title"])}</h2>{chs}</section>')
    nav = "".join(f'<li><a href="#{t["id"]}">{e(t["title"])}</a></li>' for t in tapes)
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(site['owner'])}: plain text</title><meta name="description" content="{e(descriptions(site, sections)['text/'])}">
<link rel="canonical" href="{e(site['siteUrl'].rstrip('/') + site['base'] + 'text/')}"><link rel="icon" href="{e(site['base'])}assets/favicon.svg" type="image/svg+xml">
<style>:root{{color-scheme:light dark;--bg:#f3ede1;--ink:#231e1a;--soft:#5d5044;--link:#8f3a22}}
@media (prefers-color-scheme:dark){{:root{{--bg:#1d1814;--ink:#efe6d6;--soft:#bfae98;--link:#f0a77f}}}}
body{{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 Georgia,'Times New Roman',serif}}main{{max-width:46rem;margin:0 auto;padding:2rem 1rem 4rem}}
a{{color:var(--link)}}h1{{font-size:2rem;margin:0 0 .25rem}}h2{{margin-top:3rem;border-top:1px solid var(--soft);padding-top:1rem}}.kicker,.note,.credit{{color:var(--soft);font-size:.9rem}}
.placeholder{{font-style:italic;color:var(--soft)}}dt{{font-weight:700}}dd{{margin:0 0 .5rem}}figure{{margin:1rem 0}}img{{max-width:100%;height:auto}}</style></head>
<body><main><h1>{e(site['owner'])}</h1><p>The plain-text edition of the <a href="{e(site['base'])}">listening station</a>. <a href="{e(site['base'] + site['resumePdf'])}">Download the résumé (PDF)</a>.</p>
<nav aria-label="Sections"><ul>{nav}</ul></nav>{''.join(parts)}</main></body></html>"""


def strip_notes(v):
    """Drop editorial keys (those starting with "_", such as _review) from what ships to visitors."""
    if isinstance(v, dict):
        return {k: strip_notes(x) for k, x in v.items() if not k.startswith("_")}
    if isinstance(v, list):
        return [strip_notes(x) for x in v]
    return v


def main():
    site, tapes, sections = load()
    bundle = strip_notes({"site": site, "tapes": tapes, "sections": sections})
    write("assets/content.js", "/* Generated by tools/build.py from content/*.json. Do not edit. */\nwindow.STATION = " + json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + ";\n")

    def nos(inner):
        return f'<div class="noscript-doc">{inner}<p><a href="{e(site["base"])}text/">Read the whole site as plain text</a></p></div>'

    # Remove previously generated tape folders so cut chapters never linger as stale pages.
    for t in tapes:
        shutil.rmtree(ROOT / t["id"], ignore_errors=True)
    count = 0
    about = descriptions(site, sections)
    write("index.html", page(site, path="", title=site["title"], description=site["description"],
                             noscript=nos(f"<h2>{e(site['owner'])}</h2><p>{e(site['description'])}</p>")))
    count += 1
    for t in tapes:
        chs = sections[t["id"]]["chapters"]
        first = chs[0]
        write(f"{t['id']}/index.html", page(site, path=f"{t['id']}/", title=f"{t['title']} · {site['owner']}",
                                            description=about[f"{t['id']}/"],
                                            noscript=nos(f"<h2>{e(t['title'])}</h2>" + render_chapter(first, site, 3))))
        count += 1
        for c in chs:
            write(f"{t['id']}/{c['slug']}/index.html", page(site, path=f"{t['id']}/{c['slug']}/",
                                                             title=f"{c['title']} · {t['title']} · {site['owner']}",
                                                             description=about[f"{t['id']}/{c['slug']}/"],
                                                             noscript=nos(f"<h2>{e(t['title'])}</h2>" + render_chapter(c, site, 3))))
            count += 1
    write("404.html", page(site, path="404.html", title=f"Not on any tape · {site['owner']}", description=site["description"],
                           noscript=nos("<h2>That page is not on any tape.</h2>"), route_note='<meta name="robots" content="noindex">'))
    write("text/index.html", text_document(site, tapes, sections))
    if not (ROOT / site["resumePdf"]).exists():
        sys.exit(f"missing {site['resumePdf']} at the site root")
    print(f"built {count} station pages + text/ + 404.html")


if __name__ == "__main__":
    main()
