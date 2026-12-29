class_name Hud extends CanvasLayer
## The panels of the battle, put together: points and time, messages, small and big map, unit bar, orders,
## shop, and what covers the whole screen: the menu of the game and the end of the battle.

## Leaves the battle; `what` is asked of the rules next ({} for the first screen).
signal to_menu(what: Dictionary)

const KEYS := [
	["Lewy przycisk", "wybierz; dwa razy: wszystkie takie; trzy razy: wszystkie na ekranie"], ["Lewy, przeciągnięcie", "ramka (Alt: bez całych zgrupowań)"], ["Shift / Ctrl + lewy", "dodaj / odejmij"],
	["Prawy przycisk", "rozkaz: ruch, atak, wejście do domu lub pojazdu; dwa razy: biegiem"], ["Prawy, przeciągnięcie", "front i kierunek; bez wyboru: obrót i pochylenie kamery"], ["Shift + prawy", "dołóż rozkaz do kolejki"],
	["Środkowy, przeciągnięcie", "przesuń mapę"], ["Kółko, + i -", "przybliż, oddal"], ["WSAD, strzałki, Q i E", "ruch i obrót kamery"], ["Tab", "duża mapa: wybór i rozkazy też na niej"], ["Spacja, [ i ]", "pauza, wolniej i szybciej"],
	["1-9, Ctrl + 1-9", "wybierz oddział, zapisz oddział; dwa razy: pokaż go"], ["F5-F8, Ctrl + F5-F8", "zapamiętane widoki"], ["Home, Backspace", "pokaż wybrane, pokaż ostatni meldunek"], ["Ctrl + A", "wszystkie jednostki"],
	["H, F, B, O", "stój, atak w ruchu, marsz albo bieg, ogień"], ["U, Shift + U", "wysadź, wysadź tam"], ["G, Shift + G; Z, C, V", "połącz, rozwiąż; kolumna, linia, klin"], ["J, Shift + J, Shift + L", "ostrzał, zasłona dymna, oświetlenie"], ["M, Shift + M", "dym, dym automatyczny"],
	["Y, Shift + Y", "miny, stanowisko z worków"], ["I, L", "dron rozpoznawczy, dron FPV"], ["N, P, K", "lotnictwo, drugi samolot, lot rozpoznawczy"], ["R, Shift + O, T", "uzbrój śmigłowce, zakłócanie, punkt zbiórki"], ["F1-F4", "jakość obrazu"],
	["Enter, Shift + Enter", "za stery czołgu, śmigłowca albo drona, drona FPV; Enter wraca do dowodzenia"], ["Za sterami", "klawisze są wypisane na dole ekranu"],
]

var game: Node3D
var hand: Commander
var signs: Signs
var map: Minimap
var big_map: Minimap
var bar: UnitBar
var orders: OrdersPanel
var shop: Shop
var _root: Control
var _panels: Array[Control] = []
var _score := []
var _bars: Array[ProgressBar] = []
var _clock: Label
var _sub: Label
var _rate: Label
var _speeds := {}
var _pause: Button
var _news: BoxContainer
var _task: PanelContainer
var _task_list: BoxContainer
var _task_text := ""
var _convoy: BoxContainer
var _convoy_buttons := {}
var _folded := false
var _lesson: PanelContainer
var _lesson_parts := {}
## what the lesson is about, lit up
var _lit: Array[Control] = []
var _glow: Control
## in the menu of the game: the saved game and what came of saving
var _saved: Label
var _load: Button
var _squads: BoxContainer
var _squads_text := ""
var _cover: Control
var _was_still := false
var _wait := 0.0
var _was_chosen := 0

func setup(list: Array) -> void:
	_root = Control.new(); _root.set_anchors_preset(Control.PRESET_FULL_RECT); _root.mouse_filter = Control.MOUSE_FILTER_IGNORE; _root.theme = Look.theme(); _root.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS; add_child(_root)
	signs = Signs.new(); signs.game = game; signs.hand = hand; _root.add_child(signs); _top()
	_rate = Look.label("", 11, Color(Look.SOFT, 0.8), true); _rate.position = Vector2(12, 8); _root.add_child(_rate)
	var left := Look.box(true, 8); left.position = Vector2(12, 30); left.mouse_filter = Control.MOUSE_FILTER_IGNORE; _root.add_child(left); _mission(left); _school(left)
	_news = Look.box(true, 3); _news.custom_minimum_size.x = 400; _news.mouse_filter = Control.MOUSE_FILTER_IGNORE; left.add_child(_news)
	shop = Shop.new(); shop.game = game; shop.hand = hand; shop.setup(list); shop.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT); shop.grow_horizontal = Control.GROW_DIRECTION_BEGIN; shop.offset_right = -8; shop.offset_top = 8; _root.add_child(shop); _panels.append(shop)
	var relief := Minimap.picture(game.land); map = _map(false); map.size = Vector2(220, 220); map.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT, Control.PRESET_MODE_KEEP_SIZE, 8)
	var low := Look.box(true, 5); low.set_anchors_preset(Control.PRESET_BOTTOM_WIDE); low.offset_left = 236; low.offset_right = -278; low.offset_bottom = -8; low.offset_top = -8; low.grow_vertical = Control.GROW_DIRECTION_BEGIN; low.mouse_filter = Control.MOUSE_FILTER_IGNORE; _root.add_child(low)
	_squads = Look.box(false, 4); _squads.mouse_filter = Control.MOUSE_FILTER_IGNORE; low.add_child(_squads)
	orders = OrdersPanel.new(); orders.game = game; orders.hand = hand; orders.size_flags_horizontal = Control.SIZE_EXPAND_FILL; low.add_child(orders); _panels.append(orders)
	bar = UnitBar.new(); bar.game = game; bar.hand = hand; low.add_child(bar); _panels.append(bar)
	big_map = _map(true); map.relief = relief; big_map.relief = relief; big_map.visible = false; big_map.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); big_map.offset_left = 236; big_map.offset_right = -278; big_map.offset_top = 74; _root.move_child(big_map, low.get_index()); low.resized.connect(func() -> void: big_map.offset_bottom = -low.size.y - 14)
	_glow = Control.new(); _glow.set_anchors_preset(Control.PRESET_FULL_RECT); _glow.mouse_filter = Control.MOUSE_FILTER_IGNORE; _glow.draw.connect(_light_up); _root.add_child(_glow)

func _map(big: bool) -> Minimap: var m := Minimap.new(); m.game = game; m.hand = hand; m.big = big; _root.add_child(m); _panels.append(m); return m

# The tasks of a mission; a click on its name folds them.
func _mission(to: Control) -> void:
	_task = PanelContainer.new(); _task.custom_minimum_size.x = 330; _task.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN; _task.visible = false; to.add_child(_task); _panels.append(_task); var v := Look.box(true, 6); _task.add_child(v)
	_task_list = Look.box(true, 5); _task_list.mouse_filter = Control.MOUSE_FILTER_PASS; v.add_child(_task_list); _task.gui_input.connect(func(e: InputEvent) -> void: if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT and e.position.y < 34: _folded = not _folded; _task_text = "")
	_convoy = Look.box(true, 4); v.add_child(_convoy); var row := Look.box(false, 4); _convoy.add_child(Look.label("", 13, Look.GOLD)); _convoy.add_child(row)
	for q: Array in [["go", "Jedź", "play"], ["slow", "Wolno", "slow"], ["stop", "Stój", "stop"], ["detour", "Objazd", "detour"]]: var b := Look.button(q[1], func() -> void: game.rules.send({"k": "convoy", "act": q[0]}), q[2]); b.toggle_mode = true; b.add_theme_font_size_override("font_size", 13); row.add_child(b); _convoy_buttons[q[0]] = b

func _show_mission(m: Variant) -> void:
	_task.visible = m != null and not game.start.training
	if m == null: return
	var c: Variant = m.convoy; _convoy.visible = c != null
	if c != null: Look.say(_convoy.get_child(0), "Konwój: %s" % c.text); for k: String in _convoy_buttons: _convoy_buttons[k].set_pressed_no_signal({"go": not c.stopped and not c.slow, "slow": c.slow and not c.stopped, "stop": c.stopped, "detour": c.detour}[k])
	var text := JSON.stringify([m.title, m.objectives, m.notes, _folded])
	if text == _task_text: return
	_task_text = text
	for l in _task_list.get_children(): _task_list.remove_child(l); l.queue_free()
	var name_ := Look.label(m.title, 16, Look.GOLD); name_.tooltip_text = "Klik zwija albo rozwija"; _task_list.add_child(name_)
	if not _folded:
		Screens.tasks(_task_list, m.objectives, 14)
		for n: String in m.notes: _task_list.add_child(Look.label(n, 13, Look.SOFT))


func _school(to: Control) -> void:
	_lesson = PanelContainer.new(); _lesson.custom_minimum_size.x = 400; _lesson.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN; _lesson.visible = false; to.add_child(_lesson); _panels.append(_lesson); var v := Look.box(true, 6); _lesson.add_child(v)
	var step := Look.label("", 13, Look.SOFT); var title := Look.label("", 20, Look.GOLD); var text := Screens.text("", 15); text.custom_minimum_size.x = 370
	var bar_ := ProgressBar.new(); bar_.show_percentage = false; bar_.custom_minimum_size.y = 6; bar_.add_theme_stylebox_override("background", Look.flat(Color("222820"), Color("444444"), 0)); bar_.add_theme_stylebox_override("fill", Look.flat(Look.GOOD, Look.GOOD, 0))
	var skip := Look.button("Pomiń krok", func() -> void: game.rules.send({"k": "skip"})); skip.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	for c: Control in [step, title, text, bar_, skip]: v.add_child(c)
	_lesson_parts = {"step": step, "title": title, "text": text, "bar": bar_, "skip": skip}

## The lesson of the training; null when they are over.
func show_lesson(l: Variant) -> void:
	_lesson.visible = l != null; _lit.clear()
	if l == null: return
	var p := _lesson_parts; p.step.text = "Krok %d z %d" % [int(l.step), int(l.total)]; p.title.text = l.title + ("  (zrobione)" if l.praise else ""); p.title.add_theme_color_override("font_color", Look.GOOD if l.praise else Look.GOLD); p.text.text = l.text
	p.bar.value = 100.0 * (l.step - (0 if l.praise else 1)) / l.total; p.skip.visible = l.skippable and not l.praise
	if l.praise: return
	for id: String in l.hud:
		match id:
			"btn-pause": _lit.append(_pause)
			"clock": _lit.append_array(_speeds.values())
			"ctrl-groups": _lit.append(_squads)
			"shop": _lit.append(shop)
			_: _lit.append(orders.buttons[id.trim_prefix("cmd-")])

func _light_up() -> void:
	var k := 0.5 + 0.5 * sin(Time.get_ticks_msec() * 0.006)
	for c in _lit: if c.is_visible_in_tree() and c.size.x > 0: _glow.draw_rect(c.get_global_rect().grow(3 + 2 * k), Color(1, 0.85, 0.3, 0.55 + 0.45 * k), false, 3.0)

func _top() -> void:
	var top := PanelContainer.new(); top.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP); top.grow_horizontal = Control.GROW_DIRECTION_BOTH; top.offset_top = 6; _root.add_child(top); _panels.append(top)
	var v := Look.box(true, 3); top.add_child(v); var row := Look.box(false, 10); v.add_child(row)
	for i in 2:
		var l := Look.label("", 15, Look.OWN if i == 0 else Look.FOE); var b := ProgressBar.new(); b.show_percentage = false; b.custom_minimum_size = Vector2(130, 9); b.size_flags_vertical = Control.SIZE_SHRINK_CENTER; b.add_theme_stylebox_override("background", Look.flat(Color("222820"), Color("444444"), 0)); b.add_theme_stylebox_override("fill", Look.flat(Color("5ab4ff") if i == 0 else Color("ff5a5a"), Color.TRANSPARENT, 0, 0))
		if i == 1: b.fill_mode = ProgressBar.FILL_END_TO_BEGIN
		_score.append(l); _bars.append(b)
		if i == 0: row.add_child(l); row.add_child(b); _clock = Look.label("", 16); _clock.custom_minimum_size.x = 58; _clock.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER; row.add_child(_clock)
		else: row.add_child(b); row.add_child(l)
	_pause = Look.button("", hand.pause, "pause", "Pauza [Spacja]"); row.add_child(_pause)
	for s: float in Commander.SPEEDS: var b := Look.button("×%s" % str(s).trim_suffix(".0").replace(".", ","), hand.speed.bind(s), "", "Tempo gry"); b.toggle_mode = true; _speeds[s] = b; row.add_child(b)
	row.add_child(Look.button("", func() -> void: show_map(not map_open()), "map", "Duża mapa [Tab]")); row.add_child(Look.button("", ask_menu, "menu", "Menu gry [Esc]"))
	_sub = Look.label("", 13, Look.GOLD); _sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER; v.add_child(_sub)

static func clock(t: float) -> String: return "%d:%02d" % [int(t / 60.0), int(t) % 60]

## The cursor is over a panel, not over the field.
func over_panel() -> bool: return asking() or _panels.any(func(p: Control) -> bool: return p.is_visible_in_tree() and p.get_global_rect().has_point(hand.mouse))
func map_open() -> bool: return big_map.visible
func show_map(on: bool) -> void: big_map.visible = on
## The place on the big map under a point of the screen, null when it is not there.
func map_place(at: Vector2) -> Variant: return big_map.place(at - big_map.global_position) if map_open() and big_map.get_global_rect().has_point(at) else null

# ---------------------------------------------------------------- messages
## A line of news; with a place it can be clicked to look there.
func news(text: String, at := Vector3.INF) -> void:
	var l := Look.label(Look.plain(text), 14, Color("cfe3b0") if at.is_finite() else Look.TEXT, true); l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; l.custom_minimum_size.x = 400; _news.add_child(l)
	if at.is_finite(): l.mouse_filter = Control.MOUSE_FILTER_STOP; l.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND; l.gui_input.connect(func(e: InputEvent) -> void: if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT: game.camera.look_at_place(at))
	if _news.get_child_count() > 8: _news.get_child(0).free()
	l.create_tween().tween_callback(l.queue_free).set_delay(10.0)

func update_panel(p: Dictionary) -> void:
	_show_mission(p.mission)
	if p.mission != null:
		for c: Control in _score + _bars: c.visible = false
		Look.say(_sub, "%d PD" % int(p.points) + ("  (+%d co 10 s)" % int(p.income) if p.income > 0 else "")); shop.update(p); return
	var me: int = game.side; var s: Variant = p.siege
	for i in 2:
		var whose := me if i == 0 else 1 - me; var name_ := "My" if i == 0 else "Wróg"
		if s == null: Look.say(_score[i], "%s %d" % [name_, int(p.victory[whose])]); _bars[i].value = 100.0 * p.victory[whose] / p.victoryGoal
		else: var held: int = int(s.held) if whose == int(s.attacker) else s.defended.size() - int(s.held); Look.say(_score[i], "%s %d/%d" % [name_, held, s.defended.size()]); _bars[i].value = 100.0 * held / s.defended.size()
	var parts := PackedStringArray(["%d PD  (+%d co 10 s)" % [int(p.points), int(p.income)]])
	if s != null:
		var role := "Natarcie" if int(s.attacker) == me else "Obrona"
		parts.append("%s: atak za %s" % [role, clock(s.startsIn)] if s.startsIn > 0 else "%s: zostało %s" % [role, clock(s.left)])
	else: parts.append("do %d punktów" % int(p.victoryGoal))
	if p.weather != "": parts.append(p.weather)
	Look.say(_sub, "   ".join(parts)); shop.update(p)

func update(dt: float) -> void:
	Look.say(_rate, "%d kl/s, obraz: %s" % [Engine.get_frames_per_second(), Settings.LEVEL_NAMES[Settings.quality]]); var b: Battle = game.battle; Look.say(_clock, clock(b.clock)); _pause.icon = Look.icon("play" if b.speed == 0.0 else "pause")
	for v: float in _speeds: _speeds[v].set_pressed_no_signal(is_equal_approx(b.speed, v))
	signs.queue_redraw()
	if game.lesson != null: _glow.queue_redraw()
	if map_open(): big_map.queue_redraw()
	# the rest changes slowly: ten times a second is enough, and at once when another unit is chosen
	_wait -= dt; var now := hand.selected.hash()
	if _wait > 0.0 and now == _was_chosen: return
	_wait = 0.1; _was_chosen = now; orders.update(); _show_squads(); bar.queue_redraw(); map.queue_redraw()

func _show_squads() -> void:
	var have := []
	for n: int in hand.groups.keys(): var k := hand.alive(n).size(); if k == 0: hand.groups.erase(n)
	for n in range(0, 10): if hand.groups.has(n): have.append([n, hand.alive(n).size()])
	var text := str([have, not hand.selected.is_empty()])
	if text == _squads_text: return
	_squads_text = text
	for c in _squads.get_children(): _squads.remove_child(c); _panels.erase(c); c.queue_free()
	for h: Array in have:
		var q := Look.button("%d · %d" % [h[0], h[1]], hand.recall.bind(h[0]), "group", "Oddział %d: klik wybiera, dwa razy pokazuje, prawy przycisk rozwiązuje [%d]" % [h[0], h[0]]); _squads.add_child(q); _panels.append(q)
		q.gui_input.connect(func(e: InputEvent) -> void: if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_RIGHT: hand.groups.erase(h[0]))
	if not hand.selected.is_empty() and have.size() < 9: var q := Look.button("Oddział", hand.store_free, "plus", "Zapisz wybrane jako oddział pod wolną cyfrą [Ctrl + cyfra]"); _squads.add_child(q); _panels.append(q)

# ---------------------------------------------------------------- over the whole screen
func asking() -> bool: return _cover != null

func _ask(title: String, small := "") -> BoxContainer:
	if _cover: _cover.queue_free()
	_saved = null; _load = null
	_cover = ColorRect.new(); _cover.color = Color(0.02, 0.024, 0.02, 0.6); _cover.set_anchors_preset(Control.PRESET_FULL_RECT); _root.add_child(_cover)
	var c := CenterContainer.new(); c.set_anchors_preset(Control.PRESET_FULL_RECT); _cover.add_child(c); var p := PanelContainer.new(); p.add_theme_stylebox_override("panel", Look.flat(Color(0.07, 0.086, 0.067, 0.97), Look.LINE, 24)); c.add_child(p)
	var v := Look.box(true, 9); v.custom_minimum_size.x = 330; p.add_child(v); v.add_child(Look.label(title, 26)); if small != "": v.add_child(Look.label(small, 15, Look.SOFT))
	return v

func close() -> void:
	if _cover: _cover.queue_free(); _cover = null; if not _was_still: game.rules.send({"k": "pause", "on": false})

## The menu of the game; the battle waits.
func ask_menu() -> void:
	if game.over: return
	if not asking(): _was_still = game.battle.speed == 0.0; game.rules.send({"k": "pause", "on": true})
	var v := _ask("Pauza"); v.add_child(Look.button("Wróć do gry", close, "play")); v.add_child(HSeparator.new()); 	_saved = Screens.text("", 12, Look.SOFT); _load = Look.button("Wczytaj grę", func() -> void: to_menu.emit({"k": "load"}), "", "Wraca do zapisanej bitwy"); _load.disabled = true
	v.add_child(Look.button("Zapisz grę", game.save, "save")); v.add_child(_load); v.add_child(_saved); v.add_child(HSeparator.new())
	v.add_child(Look.button("Ustawienia", ask_settings)); v.add_child(Look.button("Mysz i klawisze", ask_keys))
	if game.start.mission != null: v.add_child(Look.button("Zacznij misję od nowa", _again))
	v.add_child(Look.button("Menu główne", func() -> void: to_menu.emit({}))); v.add_child(Look.button("Zapisz i wyjdź z gry", func() -> void: _leaving = true; game.save())); v.add_child(Look.button("Wyjdź z gry bez zapisu", game._quit)); game.rules.send({"k": "home"})

var _leaving := false
func _again() -> void: to_menu.emit(game.start.mission.merged({"k": "mission", "retry": true}))

## What the rules answer to the menu, and the account of the battle at its end.
func show_screen(s: Dictionary) -> void:
	match s.s:
		"home": if _saved: _load.disabled = s.save == ""; _saved.text = "Zapis: " + s.save if s.save != "" else "Nie ma jeszcze zapisanej gry"
		"saved":
			if _leaving and s.ok: game._quit(); return
			_leaving = false
			if _saved: _saved.text = ("Zapisano: " if s.ok else "") + s.text; _load.disabled = _load.disabled and not s.ok
		"end": game.over = true; get_tree().create_timer(0.1 if Settings.testing else 2.5).timeout.connect(_ending.bind(s))

func _ending(s: Dictionary) -> void:
	var list := [["Wyjdź z gry", game._quit], ["Menu główne", func() -> void: to_menu.emit({})]]; var e: Dictionary = s.end
	if e.next == "retry": list.append(["Powtórz misję", _again])
	if e.next == "refit": list.append(["Uzupełnienia", func() -> void: to_menu.emit({"k": "campaign", "id": s.campaign, "act": "go"})])
	var v := _ask(""); v.get_child(0).queue_free(); var wide := s.mission != null; v.custom_minimum_size = Vector2(1040, 620) if wide else Vector2(520, 330); Screens.ending(v, e, list)

## While the smoothness is measured only this line is in the way.
func measuring(text: String) -> void:
	if not _measuring: _cover = Control.new(); _cover.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); add_child(_cover); _measuring = Look.label("", 22, Look.GOLD); _measuring.set_anchors_and_offsets_preset(Control.PRESET_CENTER_TOP); _measuring.position.y = 90; _measuring.grow_horizontal = Control.GROW_DIRECTION_BOTH; _cover.add_child(_measuring)
	_measuring.text = text
var _measuring: Label

func measured(rows: Array, best: int, text: String) -> void:
	var v := _ask("Pomiar płynności"); v.custom_minimum_size.x = 620; v.add_child(Screens.text(RenderingServer.get_video_adapter_name(), 14, Look.SOFT))
	for r: Dictionary in rows: v.add_child(Screens.text(Measure.line(r), 16, Look.GOOD if r.level == best else Look.TEXT))
	v.add_child(Screens.text("Polecana jakość: " + Settings.LEVEL_NAMES[best], 18, Look.GOLD)); v.add_child(HSeparator.new())
	v.add_child(Look.button("Ustaw: " + Settings.LEVEL_NAMES[best], func() -> void: Settings.level(best); Settings.write(); to_menu.emit({})))
	v.add_child(Look.button("Skopiuj wynik", func() -> void: DisplayServer.clipboard_set(text))); v.add_child(Look.button("Zostaw, jak jest", func() -> void: to_menu.emit({})))

## The view from a machine: its sight over the field, and only the panels that serve there.
func seat(crew: Crew) -> void:
	_root.add_child(crew.sight); _root.move_child(crew.sight, signs.get_index() + 1)
	crew.changed.connect(func(on: bool) -> void:
		shop.visible = not on; bar.visible = not on; _squads.visible = not on
		if on: show_map(false))

func counter(on: bool) -> void: _rate.visible = on
func ask_settings() -> void: var v := _ask("Ustawienia"); v.add_child(Settings.rows(game.apply)); v.add_child(HSeparator.new()); v.add_child(Look.button("Wróć", ask_menu))
func ask_keys() -> void:
	var v := _ask("Mysz i klawisze"); var g := GridContainer.new(); g.columns = 4; g.add_theme_constant_override("h_separation", 16); g.add_theme_constant_override("v_separation", 7); v.add_child(g); var half := ceili(KEYS.size() / 2.0)
	for i in half: for j: int in [i, i + half]: if j < KEYS.size(): for k in 2: var l := Look.label(KEYS[j][k], 13, Look.GOLD if k == 0 else Look.TEXT); l.custom_minimum_size.x = 170 if k == 0 else 330; l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART; g.add_child(l)
	v.add_child(Look.button("Wróć", ask_menu))

func _unhandled_key_input(e: InputEvent) -> void: if asking() and not game.over and e.is_pressed() and e.keycode == KEY_ESCAPE: close(); get_viewport().set_input_as_handled()

## The battle cannot go on.
func notice(title: String, text: String) -> void:
	var v := _ask(title); var l := Screens.text(text, 16, Look.SOFT); l.custom_minimum_size.x = 560; v.add_child(l)
	v.add_child(Look.button("Menu główne", func() -> void: to_menu.emit({}))); v.add_child(Look.button("Wyjdź z gry", game._quit))
