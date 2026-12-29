class_name Settings extends RefCounted
## What the player likes, kept between games in user://ustawienia.cfg.

const FILE := "user://ustawienia.cfg"
## the ready levels of the picture: low, medium, high, ultra. What each number means is said in OPTIONS;
## main.gd quality() puts it to work.
const LEVELS := [
	{"scale": 0.67, "smooth": 1, "shadows": 1, "light": 0, "air": 0, "mirror": 0, "far": 0.5, "grass": 1, "fx": 1, "lens": 0},
	{"scale": 1.0, "smooth": 2, "shadows": 2, "light": 1, "air": 1, "mirror": 1, "far": 0.8, "grass": 2, "fx": 2, "lens": 1},
	{"scale": 1.0, "smooth": 3, "shadows": 3, "light": 3, "air": 2, "mirror": 2, "far": 1.0, "grass": 3, "fx": 3, "lens": 2},
	{"scale": 1.0, "smooth": 3, "shadows": 4, "light": 4, "air": 3, "mirror": 3, "far": 1.5, "grass": 4, "fx": 3, "lens": 3},
]
const LEVEL_NAMES := ["własna", "niska", "średnia", "wysoka", "ultra"]
const OPTIONS := [
	["scale", "Rozdzielczość obrazu", [["50%", 0.5], ["67%", 0.67], ["80%", 0.8], ["100%", 1.0]]],
	["smooth", "Wygładzanie krawędzi", [["wyłączone", 0], ["szybkie", 1], ["dobre", 2], ["najlepsze", 3]]],
	["shadows", "Cienie", [["wyłączone", 0], ["niskie", 1], ["średnie", 2], ["wysokie", 3], ["ultra", 4]]],
	["light", "Światło odbite", [["wyłączone", 0], ["zacienienia", 1], ["zacienienia i odblask", 2], ["pełne", 3], ["pełne, dokładne", 4]]],
	["air", "Chmury i mgła", [["proste", 0], ["chmury z głębią", 1], ["chmury i mgła z głębią", 2], ["najlepsze", 3]]],
	["mirror", "Odbicia w wodzie i kałużach", [["wyłączone", 0], ["szybkie", 1], ["dobre", 2], ["najlepsze", 3]]],
	["far", "Zasięg szczegółów", [["bliski", 0.5], ["średni", 0.8], ["daleki", 1.0], ["bardzo daleki", 1.5]]],
	["grass", "Trawa", [["wyłączona", 0], ["rzadka", 1], ["średnia", 2], ["gęsta", 3], ["bardzo gęsta", 4]]],
	["fx", "Dym i wybuchy", [["mniej", 1], ["średnio", 2], ["pełne", 3]]],
	["lens", "Za sterami: szyba", [["czysta", 0], ["krople i ziemia", 1], ["krople, ziemia i rozmycie", 2], ["najlepsze", 3]]],
]
## 1..4 a ready level, 0 the player's own mixture
static var quality := 2
static var picture: Dictionary = LEVELS[1].duplicate()
## waits for the screen: no torn picture, no more frames than the screen shows
static var sync := true
## the most frames in a second, 0 for no limit
static var limit := 0
## the number of frames in the corner
static var counter := true
static var volume := 0.7
## the radio: "voice", "noise" (only the hiss), "text" or "off"
static var radio := "voice"
static var edge := true
static var full := false
## how fast the mouse turns the view at the controls of a machine, and whether up is down there
static var mouse := 1.0
static var flip := false
## how much the view shakes there, 0 to 1
static var shake := 1.0
## the last choices in the menu
static var menu := {}
## nothing is written down while testing
static var testing := false

static func level(q: int) -> void: quality = clampi(q, 1, LEVELS.size()); picture = LEVELS[quality - 1].duplicate()
## Changes one thing; the level is then the one that happens to be the same, or none.
static func change(what: String, to: Variant) -> void:
	picture[what] = to; quality = 0
	for i in LEVELS.size(): if LEVELS[i] == picture: quality = i + 1

static func read() -> void:
	if testing: return
	var c := ConfigFile.new()
	if c.load(FILE) != OK:
		# the first start: a card built into the processor gets the low level
		level(1 if RenderingServer.get_video_adapter_type() in [RenderingDevice.DEVICE_TYPE_INTEGRATED_GPU, RenderingDevice.DEVICE_TYPE_CPU] else 2); return
	level(clampi(int(c.get_value("obraz", "jakosc", quality)), 1, 4)); var own: Variant = c.get_value("obraz", "wlasna", {})
	if own is Dictionary and not own.is_empty(): for o: Array in OPTIONS: if o[2].any(func(q: Array) -> bool: return typeof(q[1]) == typeof(own.get(o[0])) and q[1] == own[o[0]]): change(o[0], own[o[0]])
	sync = bool(c.get_value("obraz", "synchronizacja", sync)); limit = maxi(0, int(c.get_value("obraz", "limit", limit))); counter = bool(c.get_value("obraz", "licznik", counter))
	full = bool(c.get_value("obraz", "pelny", full)); volume = clampf(float(c.get_value("dzwiek", "glosnosc", volume)), 0, 1)
	radio = String(c.get_value("dzwiek", "radio", radio)); edge = bool(c.get_value("kamera", "krawedz", edge)); mouse = clampf(float(c.get_value("stery", "mysz", mouse)), 0.2, 3.0); flip = bool(c.get_value("stery", "odwrotnie", flip)); shake = clampf(float(c.get_value("stery", "wstrzasy", shake)), 0.0, 1.0); var m: Variant = c.get_value("menu", "wybor", {}); menu = m if m is Dictionary else {}

static func write() -> void:
	if testing: return
	var c := ConfigFile.new(); c.set_value("obraz", "jakosc", maxi(1, quality)); c.set_value("obraz", "synchronizacja", sync); c.set_value("obraz", "limit", limit); c.set_value("obraz", "licznik", counter); c.set_value("obraz", "pelny", full)
	if quality == 0: c.set_value("obraz", "wlasna", picture)
	c.set_value("dzwiek", "glosnosc", volume); c.set_value("dzwiek", "radio", radio); c.set_value("kamera", "krawedz", edge); c.set_value("stery", "mysz", mouse); c.set_value("stery", "odwrotnie", flip); c.set_value("stery", "wstrzasy", shake); c.set_value("menu", "wybor", menu); c.save(FILE)

## How often the picture is drawn; on the first screens 60 a second is plenty.
static func pace(fighting: bool) -> void:
	if DisplayServer.get_name() == "headless" or testing: return
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED if sync else DisplayServer.VSYNC_DISABLED); Engine.max_fps = limit if fighting else 60

static func show_full() -> void:
	if testing or DisplayServer.get_name() == "headless": return
	var want := DisplayServer.WINDOW_MODE_FULLSCREEN if full else DisplayServer.WINDOW_MODE_MAXIMIZED; var now := DisplayServer.window_get_mode()
	if full or now == DisplayServer.WINDOW_MODE_FULLSCREEN: if now != want: DisplayServer.window_set_mode(want)

## The settings as rows; `changed` is called after each change.
static func rows(changed: Callable) -> Control:
	var v := Look.box(true, 6); var all := {}
	var done := func() -> void: write(); changed.call()
	# after a level the single things show what it brought, and the other way round
	var show := func() -> void:
		for k: String in all: var o: OptionButton = all[k]; for i in o.item_count: if o.get_item_metadata(i) == (quality if k == "" else picture[k]): o.select(i)
	var pick := func(name_: String, options: Array, now: Variant, put: Callable) -> OptionButton:
		var o := OptionButton.new(); o.focus_mode = Control.FOCUS_NONE; o.fit_to_longest_item = false
		for q: Array in options:
			o.add_item(q[0]); o.set_item_metadata(o.item_count - 1, q[1])
			if q[1] == now: o.select(o.item_count - 1)
		o.item_selected.connect(func(i: int) -> void: put.call(o.get_item_metadata(i)); show.call(); done.call()); _row(v, name_, o); return o
	all[""] = pick.call("Jakość obrazu", [["niska (F1)", 1], ["średnia (F2)", 2], ["wysoka (F3)", 3], ["ultra (F4)", 4], ["własna", 0]], quality, func(x: int) -> void: if x > 0: level(x))
	for o: Array in OPTIONS: all[o[0]] = pick.call("    " + o[1], o[2], picture[o[0]], func(x: Variant) -> void: change(o[0], x))
	pick.call("Ekran", [["okno", false], ["pełny", true]], full, func(x: bool) -> void: full = x; show_full())
	pick.call("Synchronizacja z ekranem", [["włączona", true], ["wyłączona", false]], sync, func(x: bool) -> void: sync = x)
	pick.call("Najwięcej klatek na sekundę", [["bez limitu", 0], ["30", 30], ["60", 60], ["120", 120], ["165", 165]], limit, func(x: int) -> void: limit = x)
	pick.call("Licznik klatek", [["widoczny", true], ["ukryty", false]], counter, func(x: bool) -> void: counter = x)
	pick.call("Meldunki przez radio", [["głos", "voice"], ["szum i tekst", "noise"], ["sam tekst", "text"], ["wyłączone", "off"]], radio, func(x: String) -> void: radio = x)
	pick.call("Przesuwanie mapy krawędzią", [["włączone", true], ["wyłączone", false]], edge, func(x: bool) -> void: edge = x)
	pick.call("Za sterami: góra i dół myszy", [["zwykłe", false], ["odwrócone", true]], flip, func(x: bool) -> void: flip = x)
	pick.call("Za sterami: wstrząsy", [["pełne", 1.0], ["słabe", 0.4], ["wyłączone", 0.0]], shake, func(x: float) -> void: shake = x)
	var m := HSlider.new(); m.min_value = 0.2; m.max_value = 3.0; m.step = 0.1; m.value = mouse; m.focus_mode = Control.FOCUS_NONE; m.value_changed.connect(func(x: float) -> void: mouse = x; done.call()); _row(v, "Za sterami: czułość myszy", m)
	var s := HSlider.new(); s.max_value = 1; s.step = 0.05; s.value = volume; s.focus_mode = Control.FOCUS_NONE; s.value_changed.connect(func(x: float) -> void: volume = x; done.call()); _row(v, "Głośność", s); return v

static func _row(v: Control, name_: String, what: Control) -> void:
	var r := Look.box(false, 12); var l := Look.label(name_, 14, Look.SOFT); l.custom_minimum_size.x = 240; r.add_child(l); what.custom_minimum_size.x = 200; what.size_flags_vertical = Control.SIZE_SHRINK_CENTER; r.add_child(what); v.add_child(r)
