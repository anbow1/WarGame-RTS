class_name Menu extends CanvasLayer
## Setting up a meeting battle.

signal chosen(start: Dictionary)
var _pick := {}
var _seed: SpinBox
var _bases: CheckBox
var _box: VBoxContainer
var _wait: Label

func _ready() -> void:
	var back := ColorRect.new(); back.color = Color(0.09, 0.11, 0.1); back.set_anchors_preset(Control.PRESET_FULL_RECT); add_child(back)
	var c := CenterContainer.new(); c.set_anchors_preset(Control.PRESET_FULL_RECT); add_child(c); var p := Hud.panel(34); c.add_child(p)
	_box = VBoxContainer.new(); _box.add_theme_constant_override("separation", 12); p.add_child(_box)
	_box.add_child(Hud.label("Żelazna Kurtyna", 38)); _box.add_child(Hud.label("Bitwa spotkaniowa", 18, Color(0.8, 0.82, 0.75)))
	_choice("side", "Strona", [["Polska", "pl"], ["NATO", "nato"], ["Rosja", "ru"]], 0)
	_choice("west", "Przeciwnik Rosji", [["Polska", "pl"], ["NATO", "nato"]], 0)
	_choice("difficulty", "Trudność", [["łatwy", 0.75], ["normalny", 1.0], ["trudny", 1.35]], 1)
	_pick.side.item_selected.connect(func(_i: int) -> void: _pick.west.get_parent().visible = _value("side") == "ru")
	_pick.west.get_parent().visible = false
	_seed = SpinBox.new(); _seed.min_value = 1; _seed.max_value = 99999; _seed.value = randi_range(1, 9999); _row("Numer mapy", _seed)
	_bases = CheckBox.new(); _bases.button_pressed = true; _row("Bazy", _bases)
	_box.add_child(Hud.button("Zacznij bitwę", _go)); _box.add_child(Hud.button("Wyjdź", func() -> void: get_tree().quit()))
	_wait = Hud.label("", 16, Color(1, 0.9, 0.6)); _box.add_child(_wait)

func _row(name_: String, what: Control) -> void:
	var r := HBoxContainer.new(); var l := Hud.label(name_, 17); l.custom_minimum_size.x = 190; r.add_child(l); what.custom_minimum_size.x = 190; r.add_child(what); _box.add_child(r)

func _choice(key: String, name_: String, options: Array, first: int) -> void:
	var o := OptionButton.new(); _pick[key] = o; _row(name_, o)
	for q: Array in options: o.add_item(q[0]); o.set_item_metadata(o.item_count - 1, q[1])
	o.select(first)

func _value(key: String) -> Variant: return _pick[key].get_selected_metadata()

func _go() -> void:
	say("Przygotowuję mapę…")
	var side: String = _value("side")
	chosen.emit({"k": "start", "player": side, "enemy": _value("west") if side == "ru" else "ru", "seed": int(_seed.value), "difficulty": _value("difficulty"), "bases": _bases.button_pressed})

func say(text: String) -> void: _wait.text = text
