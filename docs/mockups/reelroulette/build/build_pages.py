"""Inlines the shared styles, script, icon font, and logo into each mockup page, writing them one folder up."""
import base64
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
out_dir = os.path.dirname(here)
icons = json.load(open(os.path.join(here, "icons.json")))
css = (open(os.path.join(here, "common.css")).read()
       .replace("@FONT_B64@", icons["woff2"]).replace("@FONT_FILLED_B64@", icons["woff2Filled"]))
js = open(os.path.join(here, "common.js")).read().replace(
    "/*@ICON_CODEPOINTS@*/ {}", json.dumps(icons["codepoints"], sort_keys=True)
)

# The logo files in assets/logo/, as they are, for the header, the page icon, and the recovery page.
logo_dir = os.path.join(here, "..", "..", "..", "..", "assets", "logo")
logos = {
    placeholder: "data:image/svg+xml;base64," + base64.b64encode(open(os.path.join(logo_dir, file), "rb").read()).decode()
    for placeholder, file in (("@LOGO_ICON@", "logo-icon.svg"), ("@LOGO_LOCKUP@", "logo-lockup.svg"), ("@LOGO_LOCKUP_DARK@", "logo-lockup-dark.svg"))
}
page_icon = f'<link rel="icon" type="image/svg+xml" href="{logos["@LOGO_ICON@"]}">'

# Admin, which layout.html opens over the player, keeps its styles, markup, and script in admin.src.html, which goes into
# layout.html at its three placeholders: the styles after the main page's, the markup in the stage after Auto Tag, and the
# script after the main page's.
admin = open(os.path.join(here, "admin.src.html")).read()
admin_parts = {}
for tag, placeholder in (("style", "/*@ADMIN_CSS@*/"), ("script", "/*@ADMIN_JS@*/")):
    start, end = f"<{tag}>\n", f"</{tag}>\n"
    assert admin.count(start) == 1 and admin.count(end) == 1, tag
    before, rest = admin.split(start)
    inner, after = rest.split(end)
    admin_parts[placeholder] = inner.rstrip("\n")
    admin = before + after
admin_parts["<!--@ADMIN_HTML@-->"] = admin.strip("\n")

for name in ("index", "layout", "validation", "recovery"):
    page = open(os.path.join(here, f"{name}.src.html")).read()
    if name == "layout":
        for placeholder, part in admin_parts.items():
            assert page.count(placeholder) == 1, placeholder
            page = page.replace(placeholder, part)
    assert page.count("/*@COMMON_CSS@*/") == 1 and page.count("/*@COMMON_JS@*/") == 1, name
    page = page.replace("/*@COMMON_CSS@*/", css).replace("/*@COMMON_JS@*/", js)
    assert page.count("</title>") == 1, name
    page = page.replace("</title>", "</title>\n" + page_icon)
    for placeholder, uri in logos.items():
        page = page.replace(placeholder, uri)
    assert "@FONT_B64@" not in page and "@FONT_FILLED_B64@" not in page and "@ICON_CODEPOINTS@" not in page and "@LOGO_" not in page, name
    path = os.path.join(out_dir, f"{name}.html")
    open(path, "w").write(page)
    print(f"{path}: {len(page.encode()) // 1024} KB")
