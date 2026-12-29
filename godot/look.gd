class_name Look extends RefCounted
## How panels look: colours, buttons, map symbols and small drawn icons.

const OWN := Color("80c8ff")
const FOE := Color("ff8080")
const FREE := Color("e8e4d0")
const TEXT := Color("e8ecdf")
const SOFT := Color("b8c4a4")
const GOLD := Color("ffe38a")
const GOOD := Color("9ae89a")
const LINE := Color("4a5640")

## what stands inside a 24 by 24 picture; K is the colour
const DRAWN := {
	"deselect": '<path d="M6 6L18 18M18 6L6 18"/>',
	"stop": '<rect x="6" y="6" width="12" height="12" fill="K"/>',
	"pace": '<path d="M5 6L11 12L5 18M12 6L18 12L12 18"/>',
	"attack": '<path d="M4 20L18 6M13 5H19V11"/><path d="M6 13L11 18"/>',
	"unload": '<rect x="4" y="5" width="16" height="7"/><path d="M12 13V21M8 17L12 21L16 17"/>',
	"unload-at": '<path d="M3 8H15M11 4L15 8L11 12"/><circle cx="17" cy="17" r="4"/>',
	"exit": '<path d="M4 20V10L10 5L15 9M12 16H21M17 12L21 16L17 20"/>',
	"group": '<circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><circle cx="12" cy="16" r="3"/><path d="M8 8L12 16L16 8Z"/>',
	"disband": '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="12" cy="18" r="3"/>',
	"column": '<path d="M12 3V21" stroke-dasharray="4 3" stroke-width="5"/>',
	"line": '<path d="M3 12H21" stroke-dasharray="4 3" stroke-width="5"/>',
	"wedge": '<path d="M4 19L12 5L20 19" stroke-dasharray="4 3" stroke-width="4"/>',
	"hold": '<circle cx="12" cy="12" r="8"/><path d="M6.5 6.5L17.5 17.5"/>',
	"free": '<circle cx="12" cy="12" r="6"/><path d="M12 2V8M12 16V22M2 12H8M16 12H22"/>',
	"rearm": '<path d="M9 20V9L12 4L15 9V20Z"/><path d="M4 9V20M20 9V20"/>',
	"smoke": '<path d="M5 18A4 4 0 0 1 6 10A5 5 0 0 1 15 8A5 5 0 0 1 18 18Z"/>',
	"smoke-auto": '<path d="M5 15A4 4 0 0 1 6 8A5 5 0 0 1 15 6A5 5 0 0 1 18 15Z"/><path d="M6 20H18M15 18L18 20L15 22"/>',
	"fire": '<path d="M4 19Q12 -4 20 15M20 9V16H13"/>',
	"fire-smoke": '<path d="M4 14Q9 0 14 9"/><path d="M9 20A3 3 0 0 1 10 14A4 4 0 0 1 18 14A3 3 0 0 1 19 20Z"/>',
	"fire-light": '<circle cx="12" cy="8" r="3.4" fill="K"/><path d="M12 14V21M5 11L2 13M19 11L22 13M6 17L4 20M18 17L20 20"/>',
	"mine": '<ellipse cx="12" cy="15" rx="8" ry="4"/><path d="M12 11V7M9 7H15"/>',
	"dig": '<path d="M4 18H20M5 14H11V18M13 14H19V18M9 10H15V14H9Z"/>',
	"jam": '<path d="M12 21V11"/><circle cx="12" cy="9" r="1.6" fill="K"/><path d="M7 14A7 7 0 0 1 7 4M17 14A7 7 0 0 0 17 4"/>',
	"drone-recon": '<path d="M6 6L18 18M18 6L6 18"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
	"drone-fpv": '<path d="M7 5L17 15M17 5L7 15"/><circle cx="7" cy="5" r="2.4"/><circle cx="17" cy="5" r="2.4"/><path d="M12 11V21M9 18L12 21L15 18"/>',
	"take": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2" fill="K"/><path d="M4 12H10M14 12H20M12 14V20"/>',
	"take-recon": '<path d="M5 5L15 15M15 5L5 15"/><circle cx="5" cy="5" r="2.4"/><circle cx="15" cy="5" r="2.4"/><circle cx="5" cy="15" r="2.4"/><circle cx="18" cy="18" r="4"/>',
	"take-fpv": '<path d="M5 4L13 12M13 4L5 12"/><circle cx="5" cy="4" r="2"/><circle cx="13" cy="4" r="2"/><circle cx="17" cy="17" r="4.6"/><path d="M17 10V24M10 17H24"/>',
	"air": '<path d="M12 2L14 10L22 15V17L14 15L13.5 20L16 22H8L10.5 20L10 15L2 17V15L10 10Z" fill="K" stroke="none"/>',
	"recon": '<path d="M2 12Q12 3 22 12Q12 21 2 12Z"/><circle cx="12" cy="12" r="3" fill="K"/>',
	"rally": '<path d="M7 22V3L18 7L7 11"/>',
	"hq": '<path d="M3 12L12 4L21 12M6 11V20H18V11"/>',
	"supply": '<rect x="5" y="4" width="14" height="7"/><rect x="3" y="13" width="8" height="7"/><rect x="13" y="13" width="8" height="7"/>',
	"barracks": '<path d="M3 19L12 5L21 19ZM12 11V19"/>',
	"outpost": '<path d="M6 3H18V9H6ZM8 9L6 21M16 9L18 21M7 15H17"/>',
	"nest": '<path d="M3 17A9 9 0 0 1 21 17M3 17H8M16 17H21M7 12L10 14M17 12L14 14"/>',
	"pause": '<path d="M8 5V19M16 5V19" stroke-width="4"/>',
	"play": '<path d="M7 4L20 12L7 20Z" fill="K"/>',
	"menu": '<path d="M4 6H20M4 12H20M4 18H20"/>',
	"map": '<path d="M3 6L9 4L15 6L21 4V18L15 20L9 18L3 20ZM9 4V18M15 6V20"/>',
	"plus": '<path d="M12 5V19M5 12H19"/>',
	"house": '<path d="M3 12L12 4L21 12M6 11V20H18V11"/>',
	"empty": '<circle cx="12" cy="12" r="7"/><path d="M5 19L19 5"/>',
	"shooting": '<path d="M12 2V22M2 12H22M5 5L19 19M19 5L5 19"/>',
	"going": '<path d="M7 4L20 12L7 20Z" fill="K"/>',
	"broken": '<circle cx="12" cy="12" r="4"/><path d="M12 3V7M12 17V21M3 12H7M17 12H21M6 6L8.5 8.5M15.5 15.5L18 18M18 6L15.5 8.5M8.5 15.5L6 18"/>',
	"fuel": '<path d="M5 21V4H14V21ZM14 9L19 12V18"/>',
	"down": '<path d="M12 4V19M6 13L12 19L18 13"/>',
	"done": '<rect x="3" y="3" width="18" height="18"/><path d="M7 12L11 16L17 8" stroke-width="2.6"/>',
	"failed": '<rect x="3" y="3" width="18" height="18"/><path d="M8 8L16 16M16 8L8 16" stroke-width="2.6"/>',
	"todo": '<rect x="3" y="3" width="18" height="18"/>',
	"dot": '<circle cx="12" cy="12" r="3.4" fill="K"/>',
	"save": '<path d="M4 4H17L20 7V20H4ZM8 4V9H15V4M8 20V14H16V20"/>',
	"slow": '<path d="M6 12H18M14 8L18 12L14 16"/>',
	"detour": '<path d="M4 18V12A6 6 0 0 1 16 12V15M12 12L16 16L20 12"/>',
}
## signs in the words of the rules that a letter picture may lack, and what is drawn for them
const GLYPH := {"⌂": "house", "∅": "empty", "✸": "shooting", "▶": "going", "⏸": "hold", "⚙": "broken", "⛽": "fuel", "↓": "down"}

static var symbols := {}
static var _made := {}
static var _theme: Theme

static func side(whose: int, mine: int) -> Color: return FREE if whose < 0 else (OWN if whose == mine else FOE)
static func strength(k: float) -> Color: return Color("7ee07e") if k > 0.6 else (Color("e8c84a") if k > 0.3 else Color("e85a4a"))
static func plain(text: String) -> String: return text.replace("⇧", "Shift+")

static func _svg(id: String, text: String) -> Texture2D:
	if not _made.has(id):
		var im := Image.new(); im.load_svg_from_string(text, 3.0); im.generate_mipmaps(); _made[id] = ImageTexture.create_from_image(im)
	return _made[id]

static func icon(name_: String, col := TEXT) -> Texture2D:
	var k := "#" + col.to_html(false)
	return _svg("%s %s" % [name_, k], '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke="%s" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">%s</g></svg>' % [k, String(DRAWN[name_]).replace("K", k)])

## The map symbol of a kind of unit: a blue box for ours, a red diamond for theirs. Both are 34 by 34, the box in the middle.
static func symbol(cls: String, own: bool) -> Texture2D:
	var ink := "#0c2a44" if own else "#4a0b0b"; var frame := '<rect x="4.8" y="8.8" width="24.4" height="16.4"/>' if own else '<path d="M17 2.5L32 17L17 31.5L2 17Z"/>'
	return _svg("%s %s" % [cls, own], '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34"><g fill="%s" fill-opacity="0.88" stroke="%s" stroke-width="1.4">%s</g><g fill="none" stroke="%s" stroke-width="1.3" transform="translate(4 8)">%s</g></svg>' % ["#80c8ff" if own else "#ff8080", ink, frame, ink, String(symbols.get(cls, "")).replace("#0c2a44", ink)])

static func rank(n: int) -> Texture2D:
	var lines := ""
	for i in n: lines += "M2 %dL7 %dL12 %d" % [6 + i * 5, 2 + i * 5, 6 + i * 5]
	return _svg("rank %d" % n, '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><g fill="none"><path d="%s" stroke="#1d1a12" stroke-width="3.6"/><path d="%s" stroke="#ffd24a" stroke-width="2"/></g></svg>' % [lines, lines])

## Writes the small marks of the rules, drawing those a letter picture may lack; returns where it ended.
static func marks(on: CanvasItem, at: Vector2, text: String, size: int, col: Color) -> float:
	var font := ThemeDB.fallback_font; var x := at.x
	for c in text:
		if GLYPH.has(c): on.draw_texture_rect(icon(GLYPH[c], col), Rect2(x, at.y - size * 0.85, size, size), false); x += size + 1
		else: on.draw_string_outline(font, Vector2(x, at.y), c, HORIZONTAL_ALIGNMENT_LEFT, -1, size, 3, Color(0, 0, 0, 0.8)); on.draw_string(font, Vector2(x, at.y), c, HORIZONTAL_ALIGNMENT_LEFT, -1, size, col); x += font.get_string_size(c, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
	return x

static func centred(on: CanvasItem, at: Vector2, text: String, size: int, col: Color) -> void:
	var font := ThemeDB.fallback_font; var p := at - Vector2(font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x / 2, 0)
	on.draw_string_outline(font, p, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size, 4, Color(0, 0, 0, 0.7 * col.a)); on.draw_string(font, p, text, HORIZONTAL_ALIGNMENT_LEFT, -1, size, col)

static func flat(bg: Color, edge: Color, margin := 6.0, width := 1) -> StyleBoxFlat:
	var s := StyleBoxFlat.new(); s.bg_color = bg; s.border_color = edge; s.set_border_width_all(width); s.set_corner_radius_all(4); s.set_content_margin_all(margin); s.content_margin_left = margin * 1.4; s.content_margin_right = margin * 1.4; return s

static func theme() -> Theme:
	if _theme: return _theme
	var t := Theme.new(); _theme = t; t.default_font_size = 14; var dark := Color("20261c")
	for kind in ["Button", "OptionButton"]:
		t.set_stylebox("normal", kind, flat(Color("2a3126"), LINE, 4)); t.set_stylebox("hover", kind, flat(Color("384230"), Color("6a7a5a"), 4)); t.set_stylebox("disabled", kind, flat(Color("20261c", 0.8), Color("333b2d"), 4))
		t.set_stylebox("pressed", kind, flat(Color("6b4a1e"), Color("c88a3a"), 4)); t.set_stylebox("hover_pressed", kind, flat(Color("7a5626"), Color("c88a3a"), 4)); t.set_stylebox("focus", kind, StyleBoxEmpty.new())
		for c in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color"]: t.set_color(c, kind, TEXT)
		t.set_color("font_disabled_color", kind, Color("7d8573")); t.set_color("icon_disabled_color", kind, Color(1, 1, 1, 0.4)); t.set_constant("icon_max_width", kind, 17); t.set_constant("h_separation", kind, 6)
	for k in ["normal", "hover", "pressed", "hover_pressed", "disabled", "focus"]: t.set_stylebox(k, "CheckBox", StyleBoxEmpty.new())
	t.set_stylebox("panel", "PanelContainer", flat(Color(0.063, 0.078, 0.059, 0.88), Color("3c4636"), 8))
	t.set_stylebox("panel", "TooltipPanel", flat(Color("12160f"), LINE, 6)); t.set_color("font_color", "TooltipLabel", TEXT); t.set_font_size("font_size", "TooltipLabel", 13)
	t.set_stylebox("normal", "LineEdit", flat(dark, LINE, 4)); t.set_stylebox("panel", "PopupMenu", flat(dark, LINE, 6)); t.set_color("font_color", "Label", TEXT)
	return t

static func label(text: String, size := 14, col := TEXT, outline := false) -> Label:
	var l := Label.new(); l.text = text; l.add_theme_font_size_override("font_size", size); l.add_theme_color_override("font_color", col); l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if outline: l.add_theme_constant_override("outline_size", 4); l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.8))
	return l

static func button(text: String, call: Callable, picture := "", tip := "") -> Button:
	var b := Button.new(); b.text = text; b.focus_mode = Control.FOCUS_NONE; b.tooltip_text = tip; b.pressed.connect(call)
	if picture != "": b.icon = icon(picture)
	return b

static func box(tall: bool, gap := 6) -> BoxContainer:
	var b := BoxContainer.new(); b.vertical = tall; b.add_theme_constant_override("separation", gap); return b

## Changes a button's text without laying out the panel again when it is the same.
static func say(b: Control, text: String) -> void: if b.text != text: b.text = text
