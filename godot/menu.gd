class_name Menu extends CanvasLayer
## Setting up a battle.

signal chosen(start: Dictionary)

const KIND := [["Bitwa spotkaniowa", "meeting"], ["Obrona", "defend"], ["Natarcie", "attack"]]
var pick := {}
## what each kind of battle is about, from the rules
var kinds := {}
var _seed: SpinBox
var _bases: CheckBox
var _about: Label
var _box: BoxContainer
var _wait: Label
var _start: Button

func _ready() -> void:
	var back := ColorRect.new(); back.color = Color(0.07, 0.085, 0.075); back.set_anchors_preset(Control.PRESET_FULL_RECT); back.theme = Look.theme(); add_child(back)
	var c := CenterContainer.new(); c.set_anchors_preset(Control.PRESET_FULL_RECT); back.add_child(c); var p := PanelContainer.new(); p.add_theme_stylebox_override("panel", Look.flat(Color(0.07, 0.086, 0.067, 0.95), Look.LINE, 26)); c.add_child(p)
	var all := Look.box(true, 14); p.add_child(all); all.add_child(Look.label("Żelazna Kurtyna", 38)); all.add_child(Look.label("Potyczka, pole walki 8 na 8 km", 15, Look.SOFT)); var two := Look.box(false, 44); all.add_child(two)
	_box = Look.box(true, 9); two.add_child(_box); var right := Look.box(true, 9); two.add_child(right); right.add_child(Look.label("Ustawienia", 15, Look.GOLD)); right.add_child(Settings.rows(func() -> void: pass))
	_choice("kind", "Rodzaj bitwy", KIND); _about = Look.label("", 13, Look.SOFT); _about.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; _about.custom_minimum_size = Vector2(400, 40); _box.add_child(_about)
	_choice("side", "Strona", [["Polska", "pl"], ["NATO", "nato"], ["Rosja", "ru"]]); _choice("west", "Przeciwnik", [["Polska", "pl"], ["NATO", "nato"]]); _choice("difficulty", "Trudność", [["łatwy", 0.75], ["normalny", 1.0], ["trudny", 1.35]], 1)
	_seed = SpinBox.new(); _seed.min_value = 1; _seed.max_value = 99999; _seed.value = randi_range(1, 9999); _row("Numer mapy", _seed); _seed.tooltip_text = "Ten sam numer to zawsze ta sama mapa"
	_bases = CheckBox.new(); _bases.button_pressed = bool(Settings.menu.get("bases", true)); _bases.focus_mode = Control.FOCUS_NONE; _row("Bazy do rozbudowy", _bases)
	_start = Look.button("Zacznij bitwę", go); _start.add_theme_font_size_override("font_size", 18); all.add_child(_start); all.add_child(Look.button("Wyjdź", func() -> void: get_tree().quit())); _wait = Look.label("", 15, Look.GOLD); all.add_child(_wait); _changed()

func tell_kinds(k: Dictionary) -> void: kinds = k; _changed()

func _row(name_: String, what: Control) -> void:
	var r := Look.box(false, 10); var l := Look.label(name_, 15); l.custom_minimum_size.x = 190; r.add_child(l); what.custom_minimum_size.x = 200; r.add_child(what); _box.add_child(r)

func _choice(key: String, name_: String, options: Array, first := 0) -> void:
	var o := OptionButton.new(); o.focus_mode = Control.FOCUS_NONE; pick[key] = o; _row(name_, o)
	for q: Array in options: o.add_item(q[0]); o.set_item_metadata(o.item_count - 1, q[1]); if Settings.menu.get(key) == q[1]: first = o.item_count - 1
	o.select(first); o.item_selected.connect(func(_i: int) -> void: _changed())

func value(key: String) -> Variant: return pick[key].get_selected_metadata()
func _changed() -> void:
	if not _bases: return
	pick.west.get_parent().visible = value("side") == "ru"; _bases.get_parent().visible = value("kind") == "meeting"; _about.text = kinds.get(value("kind"), "")

func go() -> void:
	_start.disabled = true; say("Przygotowuję mapę…"); var side: String = value("side")
	Settings.menu = {"kind": value("kind"), "side": side, "west": value("west"), "difficulty": value("difficulty"), "bases": _bases.button_pressed}; Settings.write()
	chosen.emit({"k": "start", "player": side, "enemy": value("west") if side == "ru" else "ru", "seed": int(_seed.value), "difficulty": value("difficulty"), "bases": _bases.button_pressed, "kind": value("kind")})

func say(text: String) -> void: _wait.text = text
