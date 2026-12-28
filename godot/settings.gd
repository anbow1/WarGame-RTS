class_name Settings extends RefCounted
## What the player likes, kept between games in user://ustawienia.cfg.

const FILE := "user://ustawienia.cfg"
static var quality := 2
static var volume := 0.7
## the radio: "voice", "noise" (only the hiss), "text" or "off"
static var radio := "voice"
static var edge := true
static var full := false
## the last choices in the menu
static var menu := {}
## nothing is written down while testing
static var testing := false

static func read() -> void:
	var c := ConfigFile.new()
	if testing or c.load(FILE) != OK: return
	quality = clampi(int(c.get_value("obraz", "jakosc", quality)), 1, 3); full = bool(c.get_value("obraz", "pelny", full)); volume = clampf(float(c.get_value("dzwiek", "glosnosc", volume)), 0, 1)
	radio = String(c.get_value("dzwiek", "radio", radio)); edge = bool(c.get_value("kamera", "krawedz", edge)); var m: Variant = c.get_value("menu", "wybor", {}); menu = m if m is Dictionary else {}

static func write() -> void:
	if testing: return
	var c := ConfigFile.new(); c.set_value("obraz", "jakosc", quality); c.set_value("obraz", "pelny", full); c.set_value("dzwiek", "glosnosc", volume); c.set_value("dzwiek", "radio", radio); c.set_value("kamera", "krawedz", edge); c.set_value("menu", "wybor", menu); c.save(FILE)

static func show_full() -> void:
	if testing or DisplayServer.get_name() == "headless": return
	var want := DisplayServer.WINDOW_MODE_FULLSCREEN if full else DisplayServer.WINDOW_MODE_MAXIMIZED; var now := DisplayServer.window_get_mode()
	if full or now == DisplayServer.WINDOW_MODE_FULLSCREEN: if now != want: DisplayServer.window_set_mode(want)

## The settings as a column of rows; `changed` is called after each change.
static func rows(changed: Callable) -> Control:
	var v := Look.box(true, 8); var done := func() -> void: write(); changed.call()
	var pick := func(name_: String, options: Array, now: Variant, put: Callable) -> void:
		var o := OptionButton.new(); o.focus_mode = Control.FOCUS_NONE
		for q: Array in options: o.add_item(q[0]); o.set_item_metadata(o.item_count - 1, q[1]); if q[1] == now: o.select(o.item_count - 1)
		o.item_selected.connect(func(i: int) -> void: put.call(o.get_item_metadata(i)); done.call()); _row(v, name_, o)
	pick.call("Jakość obrazu", [["niska (F1)", 1], ["średnia (F2)", 2], ["wysoka (F3)", 3]], quality, func(x: int) -> void: quality = x)
	pick.call("Ekran", [["okno", false], ["pełny", true]], full, func(x: bool) -> void: full = x; show_full())
	pick.call("Meldunki przez radio", [["głos", "voice"], ["szum i tekst", "noise"], ["sam tekst", "text"], ["wyłączone", "off"]], radio, func(x: String) -> void: radio = x)
	pick.call("Przesuwanie mapy krawędzią", [["włączone", true], ["wyłączone", false]], edge, func(x: bool) -> void: edge = x)
	var s := HSlider.new(); s.max_value = 1; s.step = 0.05; s.value = volume; s.focus_mode = Control.FOCUS_NONE; s.value_changed.connect(func(x: float) -> void: volume = x; done.call()); _row(v, "Głośność", s); return v

static func _row(v: Control, name_: String, what: Control) -> void:
	var r := Look.box(false, 12); var l := Look.label(name_, 14, Look.SOFT); l.custom_minimum_size.x = 210; r.add_child(l); what.custom_minimum_size.x = 170; what.size_flags_vertical = Control.SIZE_SHRINK_CENTER; r.add_child(what); v.add_child(r)
