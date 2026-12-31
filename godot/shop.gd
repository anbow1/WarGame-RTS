class_name Shop extends PanelContainer
## Reinforcements, the base, and support from outside the field.

signal bought(pkg: String)

const ARMY_NAME := {"pl": "Polska", "nato": "NATO"}

var game: Node3D
var hand: Commander
var build_buttons := {}
var stage_button: Button
var air_buttons: Array[Button] = []
var recon_button: Button
var rally_button: Button
var tabs := {}
var _army: BoxContainer
var _scroll: ScrollContainer
var _base: BoxContainer
var _stage: Label
var _queue: Label
var _now := "army"

func setup(list: Array) -> void:
	custom_minimum_size.x = 268; var v := Look.box(true, 6); add_child(v); var top := Look.box(false, 4); v.add_child(top)
	for t: Array in [["army", "Wojsko"], ["base", "Baza"]]: var b := Look.button(t[1], show_tab.bind(t[0])); b.toggle_mode = true; b.size_flags_horizontal = Control.SIZE_EXPAND_FILL; top.add_child(b); tabs[t[0]] = b
	var grouped: bool = list.any(func(p: Dictionary) -> bool: return p.has("army"))
	_army = Look.box(true, 3)
	if grouped:
		_scroll = ScrollContainer.new(); _scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED; _scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
		# the wheel at either end of the list must not go on to the map
		_scroll.mouse_force_pass_scroll_events = false
		_army.size_flags_horizontal = Control.SIZE_EXPAND_FILL; _scroll.add_child(_army); v.add_child(_scroll)
	else: v.add_child(_army)
	_base = Look.box(true, 3); v.add_child(_base)
	var last_army := ""
	for p: Dictionary in list:
		if grouped:
			var army: String = String(p.get("army", ""))
			if army != "" and army != last_army: last_army = army; _army.add_child(Look.label(String(ARMY_NAME.get(army, army)), 12, Look.SOFT))
		var b := _row(_army, p.label, "", func() -> void: bought.emit(p.id)); b.set_meta("cost", p.cost); b.get_meta("price").text = "%d" % int(p.cost)
	_stage = Look.label("", 12, Look.GOLD); _base.add_child(_stage); stage_button = _row(_base, "", "", func() -> void: hand.rules.send({"k": "stage"}))
	for kind: String in game.hello.tips:
		var b := _row(_base, "", "", hand.build_mode.bind(kind)); b.icon = Look.icon(kind); b.toggle_mode = true; b.tooltip_text = game.hello.tips[kind]; b.gui_input.connect(_drag.bind(kind, b)); build_buttons[kind] = b
	_queue = Look.label("", 12, Look.SOFT); v.add_child(_queue); v.add_child(Look.label("Wsparcie", 12, Look.SOFT))
	for i in 2: var b := Look.button("", hand.order.bind(["airstrike", "airstrike2"][i]), "air", "Wskaż cel na mapie [%s]" % ["N", "P"][i]); b.alignment = HORIZONTAL_ALIGNMENT_LEFT; b.toggle_mode = true; air_buttons.append(b); v.add_child(b)
	recon_button = Look.button("", hand.order.bind("reconMission"), "recon", "Dron z zewnątrz krąży nad wskazanym miejscem [K]"); recon_button.alignment = HORIZONTAL_ALIGNMENT_LEFT; recon_button.toggle_mode = true; v.add_child(recon_button)
	rally_button = Look.button("Punkt zbiórki  T", hand.order.bind("rally"), "rally", "Dokąd jadą posiłki po przyjeździe [T]"); rally_button.alignment = HORIZONTAL_ALIGNMENT_LEFT; rally_button.toggle_mode = true; v.add_child(rally_button); show_tab("army")

# A button with a price at its right end and a second, smaller line.
func _row(to: Control, title: String, note: String, call: Callable) -> Button:
	var b := Look.button(title, call); b.alignment = HORIZONTAL_ALIGNMENT_LEFT; b.clip_text = true; b.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS; to.add_child(b)
	for k: String in ["normal", "hover", "pressed", "hover_pressed", "disabled"]: var room: StyleBox = Look.theme().get_stylebox(k, "Button").duplicate(); room.content_margin_right = 42; b.add_theme_stylebox_override(k, room)
	var p := Look.label("", 14, Look.GOLD); p.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT); p.grow_horizontal = Control.GROW_DIRECTION_BEGIN; p.offset_right = -7; p.offset_top = 4; b.add_child(p); b.set_meta("price", p)
	var n := Look.label(note, 11, Look.SOFT); to.add_child(n); n.visible = note != ""; n.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; b.set_meta("note", n); return b

func show_tab(name_: String) -> void:
	_now = name_; _army.visible = name_ == "army"; _base.visible = name_ == "base"
	if _scroll: _scroll.visible = name_ == "army"
	for t: String in tabs: tabs[t].set_pressed_no_signal(t == name_)

## A building may also be dragged from the panel onto the ground.
func _drag(e: InputEvent, kind: String, b: Button) -> void:
	var out: bool = e is InputEventMouse and not Rect2(Vector2.ZERO, b.size).has_point(e.position)
	if e is InputEventMouseMotion and e.button_mask & MOUSE_BUTTON_MASK_LEFT and out and not (hand.mode == "build" and hand.build == kind): hand.build_mode(kind)
	elif e is InputEventMouseButton and e.button_index == MOUSE_BUTTON_LEFT and not e.pressed and out and hand.mode == "build" and not game.hud.over_panel(): hand.point(hand.mouse)

func _fill(b: Button, title: String, note: String, cost: Variant, off: bool) -> void:
	Look.say(b, title); Look.say(b.get_meta("price"), "" if cost == null else "%d" % int(cost)); Look.say(b.get_meta("note"), note); b.get_meta("note").visible = note != ""; b.modulate.a = 0.55 if off else 1.0

func update(p: Dictionary) -> void:
	for b in _army.get_children(): if b is Button: b.disabled = float(b.get_meta("cost")) > p.points
	var base: Variant = p.base; tabs.army.get_parent().visible = base != null
	if base == null and _now == "base": show_tab("army")
	if base != null:
		Look.say(_stage, "Baza: %s" % base.stage); _fill(stage_button, base.up.title, base.up.note, base.up.cost, base.up.off); stage_button.disabled = base.up.off
		for i: Dictionary in base.list: _fill(build_buttons[i.kind], i.title, i.note, i.cost, i.off); build_buttons[i.kind].set_pressed_no_signal(hand.mode == "build" and hand.build == i.kind)
	var q := PackedStringArray()
	for e: Dictionary in p.queue: q.append("%s za %d s" % [e.label, ceili(e.eta)])
	Look.say(_queue, "\n".join(q)); _queue.visible = not q.is_empty()
	for i in 2:
		var b := air_buttons[i]; b.visible = i < p.air.size()
		if b.visible: Look.say(b, Look.plain(p.air[i].text)); b.disabled = p.air[i].off; b.set_pressed_no_signal(hand.mode == ["airstrike", "airstrike2"][i])
	if _scroll and _scroll.visible:
		var list_h: float = _army.get_combined_minimum_size().y
		var other_h: float = get_combined_minimum_size().y - _scroll.get_combined_minimum_size().y
		var want: float = minf(list_h, maxf(160.0, get_viewport_rect().size.y - other_h - 24.0))
		if absf(_scroll.custom_minimum_size.y - want) > 1.0: _scroll.custom_minimum_size.y = want
	if size.y != get_combined_minimum_size().y: reset_size()
	Look.say(recon_button, "Dron rozpoznawczy (%d)  K" % int(p.recon)); recon_button.disabled = p.recon <= 0; recon_button.set_pressed_no_signal(hand.mode == "reconMission"); rally_button.set_pressed_no_signal(hand.mode == "rally")
