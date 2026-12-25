#!/usr/bin/env python3
"""Bundle GBC Art Studio source files into a single offline gbc-art-studio.html."""
from pathlib import Path

root = Path(__file__).resolve().parent
html = (root / "index.html").read_text(encoding="utf-8")
css = (root / "styles.css").read_text(encoding="utf-8")
presets = (root / "presets.js").read_text(encoding="utf-8")
style_seed = (root / "style_seed.js").read_text(encoding="utf-8")
engine = (root / "engine.js").read_text(encoding="utf-8")
app = (root / "app.js").read_text(encoding="utf-8")
inspiration = (root / "inspiration.js").read_text(encoding="utf-8")
studio_engines = (root / "studio_engines.js").read_text(encoding="utf-8")

bundled = (
    html.replace('<link rel="stylesheet" href="styles.css" />', f"<style>\n{css}\n</style>")
    .replace('<script src="style_seed.js"></script>', f"<script>\n{style_seed}\n</script>")
    .replace('<script src="presets.js"></script>', f"<script>\n{presets}\n</script>")
    .replace('<script src="engine.js"></script>', f"<script>\n{engine}\n</script>")
    .replace('<script src="app.js"></script>', f"<script>\n{app}\n</script>")
    .replace('<script src="inspiration.js"></script>', f"<script>\n{inspiration}\n</script>")
    .replace('<script src="studio_engines.js"></script>', f"<script>\n{studio_engines}\n</script>")
)

out_path = root / "gbc-art-studio.html"
out_path.write_text(bundled, encoding="utf-8")
print(f"Bundled {out_path} ({len(bundled):,} bytes)")
