class_name Menu extends CanvasLayer
## The first screen: both campaigns, a skirmish, the training, the saved game. What the campaigns say comes
## from the rules (SCREEN in src/rts/most/protocol.ts); this only shows it and asks for the next screen.

## Begins a battle: a command for the rules.
signal chosen(start: Dictionary)
## Asks the rules for another screen.
signal asks(command: Dictionary)

const KIND := [["Bitwa spotkaniowa", "meeting"], ["Obrona", "defend"], ["Natarcie", "attack"]]
const WEST := [["Polska", "pl"], ["NATO", "nato"]]
const WEST_SKIRMISH := [["Polska", "pl"], ["NATO", "nato"], ["Polska i NATO", "pl+nato"]]
const PAGES := [["west", "Kampania zachodnia"], ["east", "Kampania rosyjska"], ["skirmish", "Potyczka"], ["settings", "Ustawienia"]]
var pick := {}
## what each kind of battle is about, and the weathers, from the rules
var kinds := {}
var with_bases := {}
var weathers := []
## the last first screen the rules told of
var home := {}
var page := "west"
var _seed: SpinBox
var _bases: CheckBox
var _about: Label
var _sky: Label
var _root: Control
var _wait: Label
var _place: Control
var _tabs := {}
var _load: Button
var _load_note: Label
var _train_note: Label
var _new: Button
var _busy: Control

func _ready() -> void:
	_root = TextureRect.new(); _root.texture = load("res://menu.webp") if ResourceLoader.exists("res://menu.webp") else null; _root.expand_mode = TextureRect.EXPAND_IGNORE_SIZE; _root.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	var back := ColorRect.new(); back.color = Color(0.07, 0.085, 0.075); back.set_anchors_preset(Control.PRESET_FULL_RECT); add_child(back)
	_root.set_anchors_preset(Control.PRESET_FULL_RECT); _root.theme = Look.theme(); _root.mouse_filter = Control.MOUSE_FILTER_STOP; add_child(_root); say("")
	if Settings.menu.get("page", "") in PAGES.map(func(q: Array) -> String: return q[0]): page = Settings.menu.page

func tell(hello: Dictionary) -> void: kinds = hello.kinds; with_bases = hello.basesInfo; weathers = hello.weathers

## What the rules answer.
func show_screen(s: Dictionary) -> void:
	match s.s:
		"home": home = s; _home()
		"brief": _paper(func(v: Control) -> void: Screens.briefing(v, s.brief, func() -> void: asks.emit({"k": "home"} if s.back == "home" else {"k": "campaign", "id": _campaign(), "act": "refit"}), func() -> void: begin(s.brief.start.merged({"k": "mission"}))))
		"refit":
			var was := 0
			if _place and _place.has_meta("list"): was = _place.get_meta("list").scroll_vertical
			page = s.campaign
			_paper(func(v: Control) -> void: v.set_meta("list", Screens.refit(v, s.refit, func(act: String, what: String) -> void: asks.emit({"k": "refit", "id": s.campaign, "act": act, "what": what}), func() -> void: asks.emit({"k": "home"}), func() -> void: asks.emit({"k": "campaign", "id": s.campaign, "act": "brief"})))); await get_tree().process_frame
			if _place and _place.has_meta("list"): _place.get_meta("list").scroll_vertical = was
		"saved": say(s.text); asks.emit({"k": "home"})

func _campaign() -> String: return page if page == "east" else "west"

# One big sheet in the middle of the screen.
func _paper(fill: Callable) -> void:
	_clear(); var m := MarginContainer.new(); m.set_anchors_preset(Control.PRESET_FULL_RECT); var side := maxf(24, (_root.get_viewport_rect().size.x - 1240) / 2)
	for k: String in ["margin_left", "margin_right"]: m.add_theme_constant_override(k, int(side))
	for k: String in ["margin_top", "margin_bottom"]: m.add_theme_constant_override(k, 44)
	_root.add_child(m); _busy = m; var p := _sheet(); m.add_child(p); _place = Look.box(true, 10); p.add_child(_place); fill.call(_place)

func _sheet() -> PanelContainer: var p := PanelContainer.new(); p.add_theme_stylebox_override("panel", Look.flat(Color(0.055, 0.068, 0.053, 0.93), Look.LINE, 26)); return p
func _clear() -> void:
	if _busy: _busy.queue_free(); _root.remove_child(_busy)
	_busy = null; _place = null; _bases = null; pick = {}; _tabs = {}

func _home() -> void:
	_clear(); var c := CenterContainer.new(); c.set_anchors_preset(Control.PRESET_FULL_RECT); _root.add_child(c); _busy = c; var p := _sheet(); c.add_child(p); var two := Look.box(false, 34); p.add_child(two)
	var left := Look.box(true, 9); left.custom_minimum_size.x = 260; two.add_child(left); left.add_child(Look.label("Żelazna Kurtyna", 34)); left.add_child(HSeparator.new())
	for q: Array in PAGES.slice(0, 3): _tab(left, q)
	var t := _big(left, "Szkolenie", func() -> void: asks.emit({"k": "brief", "id": home.training, "west": "pl", "difficulty": "normal"})); t.tooltip_text = "Krok po kroku: kamera, rozkazy, piechota, dron, moździerz"
	_train_note = Look.label("Ukończone, można powtórzyć" if home.trained else "Najlepsze na początek", 12, Look.GOOD if home.trained else Look.SOFT); left.add_child(_train_note); left.add_child(HSeparator.new())
	_load = _big(left, "Wczytaj grę", func() -> void: begin({"k": "load"})); _load.disabled = home.save == ""; _load_note = Screens.text(home.save if home.save != "" else "Nie ma jeszcze zapisanej gry", 12, Look.SOFT); left.add_child(_load_note)
	_tab(left, PAGES[3]); _big(left, "Wyjdź", func() -> void: get_tree().root.propagate_notification(NOTIFICATION_WM_CLOSE_REQUEST))
	_place = Look.box(true, 9); _place.custom_minimum_size = Vector2(560, 540); two.add_child(_place); show_page(page)

func _big(v: Control, name_: String, call: Callable) -> Button: var b := Look.button(name_, call); b.add_theme_font_size_override("font_size", 17); b.alignment = HORIZONTAL_ALIGNMENT_LEFT; v.add_child(b); return b
func _tab(v: Control, q: Array) -> void: var b := _big(v, q[1], show_page.bind(q[0])); b.toggle_mode = true; _tabs[q[0]] = b

func show_page(name_: String) -> void:
	page = name_; Settings.menu.page = page; Settings.write(); pick = {}; _bases = null
	for k: String in _tabs: _tabs[k].set_pressed_no_signal(k == page)
	for c in _place.get_children(): _place.remove_child(c); c.queue_free()
	match page:
		"west", "east": _campaign_page(home[page])
		"skirmish": _skirmish_page()
		"settings": Screens.head(_place, "Ustawienia"); _place.add_child(Settings.rows(func() -> void: Settings.pace(false))); var b := _big(_place, "Zmierz płynność i dobierz jakość (ok. 45 s)", func() -> void: chosen.emit({"k": "measure"})); b.tooltip_text = "Krótka bitwa z komputerem i cztery widoki na każdej jakości. Wynik zostaje w pliku pomiar.txt"

func _campaign_page(m: Dictionary) -> void:
	_place.add_child(Look.label("Kampania rosyjska" if page == "east" else "Kampania zachodnia", 24)); _place.add_child(Screens.text(m.progress, 15, Look.SOFT))
	if m.go != null: var b := _big(_place, m.go.text, func() -> void: asks.emit({"k": "campaign", "id": page, "act": "go"})); b.disabled = m.go.off
	_place.add_child(HSeparator.new()); _choice("west", "Przeciwnik" if page == "east" else "Strona", WEST); _choice("level", "Trudność", [["normalny", "normal"], ["trudny", "hard"]])
	_new = _big(_place, "Nowa kampania", _fresh); _place.add_child(HSeparator.new()); Screens.head(_place, "Misje")
	var at := 0
	for t: Dictionary in m.track:
		var r := Look.box(false, 10); _place.add_child(r); var n := Look.label(t.title, 15, Look.TEXT if t.state != "locked" else Color("8d957f")); n.size_flags_horizontal = Control.SIZE_EXPAND_FILL; r.add_child(n)
		var s: Array = Screens.STATE[t.state]; r.add_child(Look.label(s[0], 13, s[1])); var mission: Dictionary = m.missions[at] if at < m.missions.size() else {}; at += 1
		if not mission.is_empty(): var b := Look.button("Zagraj osobno", func() -> void: asks.emit({"k": "brief", "id": mission.id, "west": value("west"), "difficulty": value("level")})); b.tooltip_text = "Jedna misja, bez wpływu na kampanię"; b.add_theme_font_size_override("font_size", 13); r.add_child(b)

# A campaign under way is not wiped out by one click.
func _fresh() -> void:
	if home[page].go != null and not _new.has_meta("sure"): _new.set_meta("sure", true); _new.text = "Na pewno? Dotychczasowy postęp przepadnie"; return
	asks.emit({"k": "campaign", "id": page, "act": "new", "west": value("west"), "difficulty": value("level")})

func _skirmish_page() -> void:
	_place.add_child(Look.label("Potyczka", 24)); _place.add_child(Look.label("Pole walki 8 na 8 km, za każdym razem inne", 15, Look.SOFT))
	_choice("kind", "Rodzaj bitwy", KIND); _about = Screens.text("", 13, Look.SOFT); _about.custom_minimum_size = Vector2(400, 40); _place.add_child(_about)
	_choice("side", "Strona", [["Polska", "pl"], ["NATO", "nato"], ["Polska i NATO", "pl+nato"], ["Rosja", "ru"]]); _choice("enemy", "Przeciwnik", WEST_SKIRMISH); _choice("difficulty", "Trudność", [["łatwy", 0.75], ["normalny", 1.0], ["trudny", 1.35]], 1)
	_choice("weather", "Pogoda", weathers.map(func(w: Dictionary) -> Array: return [w.name, w.id]), 1); _sky = Screens.text("", 13, Look.SOFT); _place.add_child(_sky)
	_seed = SpinBox.new(); _seed.min_value = 1; _seed.max_value = 99999; _seed.value = randi_range(1, 9999); _row("Numer mapy", _seed); _seed.tooltip_text = "Ten sam numer to zawsze ta sama mapa"
	_bases = CheckBox.new(); _bases.button_pressed = bool(Settings.menu.get("bases", true)); _bases.focus_mode = Control.FOCUS_NONE; _row("Bazy do rozbudowy", _bases); _bases.toggled.connect(func(_on: bool) -> void: _changed()); var b := _big(_place, "Zacznij bitwę", go); b.alignment = HORIZONTAL_ALIGNMENT_CENTER; _changed()

func _row(name_: String, what: Control) -> void:
	var r := Look.box(false, 10); var l := Look.label(name_, 15); l.custom_minimum_size.x = 190; r.add_child(l); what.custom_minimum_size.x = 200; r.add_child(what); _place.add_child(r)

func _choice(key: String, name_: String, options: Array, first := 0) -> void:
	var o := OptionButton.new(); o.focus_mode = Control.FOCUS_NONE; pick[key] = o; _row(name_, o)
	for q: Array in options: o.add_item(q[0]); o.set_item_metadata(o.item_count - 1, q[1]); if Settings.menu.get(key) == q[1]: first = o.item_count - 1
	o.select(first); o.item_selected.connect(func(_i: int) -> void: _changed())

func value(key: String) -> Variant: return pick[key].get_selected_metadata()
func choose(key: String, what: Variant) -> void:
	for i in pick[key].item_count: if pick[key].get_item_metadata(i) == what: pick[key].select(i)
	_changed()
func _changed() -> void:
	for k: String in pick: Settings.menu[k] = value(k)
	if not _bases: Settings.write(); return
	pick.enemy.get_parent().visible = value("side") == "ru"; Look.say(_about, String(kinds.get(value("kind"), "")) + (String(with_bases.get(value("kind"), "")) if _bases.button_pressed else ""))
	for w: Dictionary in weathers: if w.id == value("weather"): Look.say(_sky, w.hint); _sky.visible = w.hint != ""
	Settings.menu.bases = _bases.button_pressed; Settings.write()

## Splits a skirmish choice like "pl+nato" into [main, ally]; ally is empty without a coalition.
static func split_side(choice: String) -> PackedStringArray:
	var p: PackedStringArray = choice.split("+", false, 1)
	return PackedStringArray([p[0] if not p.is_empty() else choice, p[1] if p.size() > 1 else ""])

func go() -> void:
	_changed()
	var pl: PackedStringArray = split_side(String(value("side")))
	var en: PackedStringArray = split_side(String(value("enemy"))) if pl[0] == "ru" else PackedStringArray(["ru", ""])
	var cmd: Dictionary = {"k": "start", "player": pl[0], "enemy": en[0], "seed": int(_seed.value), "difficulty": value("difficulty"), "bases": _bases.button_pressed, "kind": value("kind"), "weather": value("weather")}
	var ally: String = en[1] if pl[0] == "ru" else pl[1]
	if ally != "": cmd["ally"] = ally
	begin(cmd)

## The map is on its way: nothing more can be pressed.
func begin(command: Dictionary) -> void: _clear(); say("Przygotowuję pole walki…"); chosen.emit(command)

func say(what: String) -> void:
	if not _wait: _wait = Look.label("", 18, Look.GOLD, true); _wait.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM); _wait.grow_horizontal = Control.GROW_DIRECTION_BOTH; _wait.offset_top = -40; _root.add_child(_wait)
	_wait.text = what
