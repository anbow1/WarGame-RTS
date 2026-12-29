class_name Screens extends RefCounted
## The screens round a battle, built from what the rules say (src/rts/campaign/screens.ts): the campaign,
## the briefing, the refit between missions and the end of a battle. Used by menu.gd and hud.gd.

const STATE := {"done": ["ukończona", Look.GOOD], "current": ["teraz", Look.GOLD], "locked": ["zablokowana", Color("7d8573")], "open": ["dostępna", Look.SOFT]}
const TASK := {"done": ["done", Look.GOOD], "failed": ["failed", Color("ff7a6c")], "active": ["todo", Look.TEXT]}

static func text(s: String, size := 15, col := Look.TEXT) -> Label:
	var l := Look.label(s, size, col); l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; l.size_flags_horizontal = Control.SIZE_EXPAND_FILL; return l

## A column that scrolls when there is too much of it.
static func scroll(what: Control) -> ScrollContainer:
	var s := ScrollContainer.new(); s.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED; s.size_flags_vertical = Control.SIZE_EXPAND_FILL; s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var m := MarginContainer.new(); m.add_theme_constant_override("margin_right", 14); m.size_flags_horizontal = Control.SIZE_EXPAND_FILL; m.add_child(what); s.add_child(m); what.size_flags_horizontal = Control.SIZE_EXPAND_FILL; return s

static func head(v: Control, s: String) -> void: v.add_child(Look.label(s, 15, Look.GOLD))
static func marked(v: Control, picture: String, s: String, size := 15, col := Look.TEXT, tint := Look.SOFT) -> void:
	var r := Look.box(false, 8); var t := TextureRect.new(); t.texture = Look.icon(picture, tint); t.expand_mode = TextureRect.EXPAND_IGNORE_SIZE; t.custom_minimum_size = Vector2.ONE * (size + 1); t.size_flags_vertical = Control.SIZE_SHRINK_BEGIN; t.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED; t.mouse_filter = Control.MOUSE_FILTER_IGNORE; r.mouse_filter = Control.MOUSE_FILTER_IGNORE; r.add_child(t); r.add_child(text(s, size, col)); v.add_child(r)
## The tasks of a mission, each with a mark of how it stands.
static func tasks(v: Control, list: Array, size := 15) -> void:
	for o: Dictionary in list: var k: Array = TASK[o.status]; marked(v, k[0], o.text, size, Color(Look.SOFT) if o.secondary and o.status == "active" else k[1], k[1])
static func points(v: Control, list: Array, col := Look.TEXT) -> void: for s: String in list: marked(v, "dot", s, 15, col)

static func columns(v: Control) -> Array:
	var two := Look.box(false, 36); two.size_flags_vertical = Control.SIZE_EXPAND_FILL; v.add_child(two); var a := Look.box(true, 9); var b := Look.box(true, 9)
	two.add_child(scroll(a)); two.add_child(scroll(b)); return [a, b]
static func foot(v: Control, buttons: Array) -> void:
	var r := Look.box(false, 12); r.alignment = BoxContainer.ALIGNMENT_END; v.add_child(r)
	for q: Array in buttons: var b := Look.button(q[0], q[1]); b.add_theme_font_size_override("font_size", 18); b.custom_minimum_size.x = 170; r.add_child(b)

static func briefing(v: Control, b: Dictionary, back: Callable, go: Callable) -> void:
	v.add_child(Look.label(b.title, 32)); v.add_child(Look.label(b.sides, 15, Look.SOFT)); var c := columns(v)
	for p: String in b.text: c[0].add_child(text(p, 16))
	head(c[1], "Cele główne"); points(c[1], b.primary)
	if not b.secondary.is_empty(): head(c[1], "Cele dodatkowe"); points(c[1], b.secondary, Look.SOFT)
	head(c[1], "Twoje siły")
	if b.note != "": c[1].add_child(text(b.note, 14, Look.GOOD))
	points(c[1], b.forces)
	if b.time != "": c[1].add_child(text(b.time, 15, Look.GOLD))
	foot(v, [["Wróć", back], [b.go, go]])

## `act` gets what to do (repair, refill, rearm, rearmAll, buy) and with what.
static func refit(v: Control, r: Dictionary, act: Callable, back: Callable, next: Callable) -> ScrollContainer:
	var top := Look.box(false, 20); v.add_child(top); top.add_child(Look.label("Uzupełnienia", 32)); var p := Look.label(r.points, 20, Look.GOLD); p.size_flags_vertical = Control.SIZE_SHRINK_CENTER; top.add_child(p)
	v.add_child(Look.label(r.sub, 15, Look.SOFT)); var c := columns(v)
	var h := Look.box(false, 14); head(h, "Oddziały po ostatniej misji"); c[0].add_child(h); if r.rearmAll: h.add_child(Look.button("Uzupełnij całą amunicję", act.bind("rearmAll", "")))
	if r.empty != "": c[0].add_child(text(r.empty, 15, Look.SOFT))
	for u: Dictionary in r.units:
		var card := PanelContainer.new(); card.add_theme_stylebox_override("panel", Look.flat(Color("1b2118"), Color("333b2d"), 8)); c[0].add_child(card); var w := Look.box(true, 5); card.add_child(w)
		var name_ := Look.box(false, 8); w.add_child(name_); name_.add_child(Look.label(u.name, 16))
		if int(u.rank) > 0: var t := TextureRect.new(); t.texture = Look.rank(int(u.rank)); t.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED; t.expand_mode = TextureRect.EXPAND_IGNORE_SIZE; t.custom_minimum_size = Vector2(16, 16); t.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED; name_.add_child(t)
		if u.carried: name_.add_child(Look.label("w pojeździe", 12, Look.SOFT))
		var line := Look.box(false, 16); w.add_child(line)
		for s: Dictionary in u.stats: line.add_child(Look.label(s.text, 13, {"warn": Color("ffb46a"), "good": Look.GOOD}.get(s.tone, Look.SOFT)))
		if not u.acts.is_empty():
			var row := HFlowContainer.new(); w.add_child(row)
			for a: Dictionary in u.acts: var b := Look.button(a.text, act.bind(a.act, u.id)); b.disabled = a.off; b.add_theme_font_size_override("font_size", 13); row.add_child(b)
	head(c[1], "Nowe oddziały")
	for s: Dictionary in r.shop:
		var row := Look.box(false, 10); c[1].add_child(row); row.add_child(text(s.label)); row.add_child(Look.label(s.price, 15, Look.GOLD)); var b := Look.button("Kup", act.bind("buy", s.role)); b.disabled = s.off; row.add_child(b)
	foot(v, [["Menu główne", back], ["Dalej: odprawa", next]]); return c[0].get_parent().get_parent()

## How a battle ended.
static func ending(v: Control, e: Dictionary, buttons: Array) -> void:
	v.add_child(Look.label(e.title, 32, Look.GOLD if e.won else Color("ff9a8a")))
	if e.text != "": v.add_child(text(e.text, 16))
	var c := columns(v)
	if not e.objectives.is_empty(): head(c[0], "Cele"); tasks(c[0], e.objectives)
	head(c[0], "Bitwa"); var g := GridContainer.new(); g.columns = 2; g.add_theme_constant_override("h_separation", 24); c[0].add_child(g)
	for s: Array in e.stats: g.add_child(Look.label(s[0], 15, Look.SOFT)); g.add_child(Look.label(s[1], 15))
	if e.more != "": c[0].add_child(text(e.more, 15))
	if not e.points.is_empty(): head(c[1], "Punkty kampanii"); points(c[1], e.points)
	if e.carry != null: head(c[1], e.carry.title); points(c[1], e.carry.lines, Look.SOFT)
	if e.done != "": c[1].add_child(text(e.done, 17, Look.GOLD))
	if c[1].get_child_count() == 0: c[1].get_parent().get_parent().queue_free()
	foot(v, buttons)
