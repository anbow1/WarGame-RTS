class_name Commander extends Node
## Choosing units and ordering them: mouse and keys, as in the browser version (src/rts/ui/controls.ts).
## What an order does and whether it is possible is known to the rules; here it is only asked for.

const NEAR_PX := 18.0
## order -> [name, key, waits for a place in this mode, tip]
const ORDERS := {
	"deselect": ["Odznacz", "Esc", "", "Odznacz wszystko"],
	"stop": ["Stój", "H", "", "Zatrzymaj i zapomnij rozkazy (też X)"],
	"pace": ["Marsz", "B", "", "Tempo rozkazów: marsz (wolniej, trudniej wykryć) albo bieg (pełna prędkość). Dwa prawe kliknięcia to też bieg"],
	"attack": ["Atak w ruchu", "F", "attackMove", "Jednostki zatrzymują się, by walczyć"],
	"unload": ["Wysadź", "U", "", "Wysadź desant teraz"],
	"unload-at": ["Wysadź tam", "Shift+U", "unloadAt", "Dojedź i wysadź desant"],
	"exit": ["Opuść budynek", "U", "", "Wyjdź z domu"],
	"group": ["Połącz", "G", "", "Połącz zaznaczone w zgrupowanie"],
	"disband": ["Rozwiąż", "Shift+G", "", "Rozwiąż zgrupowanie"],
	"column": ["Kolumna", "Z", "", "Szyk: kolumna"],
	"line": ["Linia", "C", "", "Szyk: linia"],
	"wedge": ["Klin", "V", "", "Szyk: klin"],
	"hold": ["Wstrzymaj ogień", "O", "", "Wstrzymaj albo wznów ogień"],
	"rearm": ["Uzbrój", "R", "", "Śmigłowce: powrót po amunicję"],
	"smoke": ["Dym", "M", "", "Granaty dymne zaznaczonych pojazdów"],
	"smoke-auto": ["Dym auto", "Shift+M", "", "Dym automatyczny: włącz albo wyłącz"],
	"fire": ["Ostrzał", "J", "fireMission", "Moździerze i artyleria: ostrzał wskazanego punktu"],
	"fire-smoke": ["Dym art.", "Shift+J", "fireSmoke", "Moździerze i haubice: zasłona dymna w punkcie"],
	"fire-light": ["Oświetl", "Shift+L", "fireLight", "Moździerze i haubice: pocisk oświetlający nad punktem"],
	"mine": ["Miny", "Y", "layMines", "Saperzy: pole minowe przeciw pojazdom. Shift: kilka pod rząd"],
	"dig": ["Okop", "Shift+Y", "digIn", "Saperzy: stanowisko z worków dla piechoty"],
	"jam": ["Zakłócanie", "Shift+O", "", "Wóz zakłóceń: włącz albo wyłącz"],
	"drone-recon": ["Dron rozp.", "I", "droneRecon", "Drużyna piechoty: dron rozpoznawczy, do 3 km"],
	"drone-fpv": ["Dron FPV", "L", "droneFpv", "Drużyna piechoty: dron uderzeniowy, do 5 km"],
	"take": ["Przejmij", "Enter", "", "Siądź za sterami tego czołgu albo śmigłowca. Reszta wojska wykonuje ostatnie rozkazy"],
	"take-recon": ["Steruj dronem", "Enter", "", "Prowadź ręcznie drona rozpoznawczego: obserwacja, oznaczanie celów, ogień artylerii"],
	"take-fpv": ["Steruj FPV", "Shift+Enter", "", "Prowadź ręcznie drona uderzeniowego aż do celu"],
}
## what the cursor says in each mode
const SAYS := {
	"attackMove": "ATAK W RUCHU", "unloadAt": "WYSADŹ TUTAJ", "airstrike": "WSPARCIE LOTNICZE", "airstrike2": "WSPARCIE LOTNICZE", "reconMission": "ROZPOZNANIE DRONEM", "fireMission": "OSTRZAŁ", "fireSmoke": "ZASŁONA DYMNA",
	"fireLight": "OŚWIETLENIE", "layMines": "POLE MINOWE", "digIn": "STANOWISKO Z WORKÓW", "droneRecon": "DRON ROZPOZNAWCZY", "droneFpv": "DRON FPV", "rally": "PUNKT ZBIÓRKI", "build": "",
}
const SPEEDS := [0.5, 1.0, 2.0, 3.0]
const RINGS_S := 5.0

var game: Node3D
var battle: Battle
var rules: Rules
var camera: RtsCamera
var selected := {}
## an enemy looked at
var looked := -1
var mode := ""
## the building of the mode "build"
var build := ""
## pace of new orders: false the march, true at full speed
var run := false
var marks: Array = []
## the box being drawn, in points of the screen
var box := Rect2()
## the front being dragged: two places on the ground
var front: Array = []
## the rules' answer about the place under the cursor, and the land open for the building
var aim: Variant = null
var land := {}
var groups := {}
var mouse := Vector2.ZERO
## where the last report came from
var last_report := Vector3.INF
var ranges_until := 0
var _asked := {}
## what was just placed: mode, building, and whether to place another
var _placed: Array = []
var _q := 0
var _ask_at := 0
var _told: Array = []
var _left := Vector2.INF
var _right := Vector2.INF
var _right_ground: Variant = null
var _dragging := false
var _clicks := [0, Vector2.ZERO, 0]
var _last_order := [0, Vector2.ZERO]
var _last_digit := [0, -1]
var _views := {}

func setup(g: Node3D) -> void:
	game = g; battle = g.battle; rules = g.rules; camera = g.camera
	rules.mark_came.connect(_marked)
	rules.aim_came.connect(_aimed)

func _marked(m: Dictionary) -> void:
	m["left"] = 1.5; marks.append(m)
	if not _placed.is_empty() and _placed[0] == mode and _placed[1] == build and not _placed[2]: leave()
	_placed = []

func mine(id: int) -> bool: return id >= 0 and battle.cards.has(id) and battle.is_mine(id, game.side)
func ids() -> Array: return selected.keys()

## What the rules last said of the chosen units; empty while the answer is on its way.
func chosen() -> Dictionary:
	var c := battle.chosen
	if c.is_empty(): return {}
	if selected.is_empty(): return c if looked >= 0 and c.detail != null and c.ids.is_empty() else {}
	return c if c.ids.size() == selected.size() and c.ids.all(func(id: float) -> bool: return selected.has(int(id))) else {}

func can(order: String) -> bool: return order in chosen().get("orders", [])

func update(dt: float) -> void:
	for id: int in selected.keys(): if not battle.has_unit(id) or not battle.unit_flag(id, Battle.Flag.ALIVE): if not _carried(id): selected.erase(id)
	if looked >= 0 and not battle.has_unit(looked): looked = -1
	for m: Dictionary in marks: m.left -= dt
	marks = marks.filter(func(m: Dictionary) -> bool: return m.left > 0)
	var now: Array = ids() if not selected.is_empty() else ([looked] if looked >= 0 else [])
	if now != _told: _told = now; rules.send({"k": "select", "ids": now})
	# a mode whose order is gone is over
	var known := chosen()
	if mode != "" and not known.is_empty(): for o: String in ORDERS: if ORDERS[o][2] == mode and o not in known.orders: leave()
	if mode == "build": for b: Dictionary in _base().get("list", []): if b.kind == build and b.off: leave()
	if mode in ["attackMove", "unloadAt", "fireMission", "fireSmoke", "fireLight", "layMines", "digIn", "droneRecon", "droneFpv"] and selected.is_empty(): leave()
	_ask()

func _carried(id: int) -> bool: return battle.own(id).get("on", true) == false

# Asks what would happen under the cursor: a place for mines or a building, or room in a house.
func _ask() -> void:
	var now := Time.get_ticks_msec(); var placing := mode in ["layMines", "digIn", "build"]
	var hover: bool = mode == "" and not _dragging and not _left.is_finite() and not selected.is_empty() and ids().any(func(id: int) -> bool: return battle.cards[id].cls == "infantry")
	if game.hud.over_panel(): hover = false; placing = placing and game.hud.map_open()
	if not placing and not hover: aim = null; return
	if now - _ask_at < 90: return
	_ask_at = now; _q += 1; _asked[_q] = [mode, build]
	if hover and unit_at(mouse) >= 0: aim = null; return
	rules.send({"k": "aim", "q": _q, "mode": mode, "build": build, "ids": ids()}.merged(_ray(mouse)))

func _aimed(a: Dictionary) -> void:
	var about: Array = _asked.get(int(a.q), []); _asked.erase(int(a.q))
	if about.is_empty(): return
	if a.has("land"): land = a.land; land["kind"] = about[1]
	aim = a if about[0] == mode and about[1] == build and (mode != "" or a.text != "") else null

# What lies under a point of the screen, for the rules: a unit and the ray through it. On the big map: straight down.
func _ray(at: Vector2) -> Dictionary:
	var m: Variant = game.hud.map_place(at)
	if m != null: return _above(m)
	var o := camera.project_ray_origin(at); var d := camera.project_ray_normal(at); return {"unit": unit_at(at), "o": [o.x, o.y, o.z], "d": [d.x, d.y, d.z]}
func _above(p: Vector2) -> Dictionary: return {"unit": -1, "o": [p.x, 900.0, p.y], "d": [0, -1, 0]}

# ---------------------------------------------------------------- orders
## Does what a button or a key asks for.
func order(what: String) -> void:
	if what == "deselect": clear(); return
	if what == "rally": enter("rally"); return
	if what == "reconMission":
		if int(battle.panel.get("recon", 0)) > 0: enter(what)
		else: game.hud.news("Brak misji rozpoznania dronem")
		return
	if what in ["airstrike", "airstrike2"]:
		var air: Array = battle.panel.get("air", []); var i := 1 if what == "airstrike2" else 0
		if i >= air.size(): return
		if air[i].off: game.hud.news(air[i].text)
		else: enter(what)
		return
	if selected.is_empty(): return
	var known := chosen()
	if not known.is_empty() and what not in known.orders: _refuse(what); return
	if ORDERS[what][2] != "": enter(ORDERS[what][2]); return
	match what:
		"pace": run = not run; _tell("pace", {"run": run})
		"hold": ranges_until = Time.get_ticks_msec() + int(RINGS_S * 1000); _tell("holdFire", {"on": not ids().all(func(id: int) -> bool: return battle.unit_flag(id, Battle.Flag.HOLD_FIRE))})
		"column", "line", "wedge": _tell("shape", {"shape": what})
		"exit": _tell("leave")
		"smoke-auto": _tell("autoSmoke")
		"take", "take-recon", "take-fpv": game.crew.take(what)
		_: _tell(what)

func _refuse(what: String) -> void:
	var why: String = {"fire": "Zaznacz moździerze lub artylerię", "fire-smoke": "Zaznacz moździerze lub haubice", "drone-recon": "Zaznacz drużynę piechoty z dronem rozpoznawczym", "drone-fpv": "Zaznacz drużynę piechoty z dronem FPV", "mine": "Zaznacz saperów z minami", "dig": "Zaznacz saperów z workami"}.get(what, "")
	if why != "": game.hud.news(why)

func _tell(k: String, more := {}) -> void: rules.send({"k": k, "ids": ids()}.merged(more))

func enter(m: String) -> void:
	aim = null
	if mode == m: leave()
	else: mode = m; build = ""
func leave() -> void: mode = ""; build = ""; aim = null

## A building chosen in the panel; again: no more of it.
func build_mode(kind: String) -> void:
	for b: Dictionary in _base().get("list", []):
		if b.kind == kind and b.off: game.hud.news("%s: %s" % [b.title, b.note]); return
	aim = null
	if mode == "build" and build == kind: leave()
	else: mode = "build"; build = kind
func _base() -> Dictionary: var b: Variant = battle.panel.get("base"); return b if b is Dictionary else {}

## Carries out the order that waits for a place; `keep` lets it wait for another one.
func point(at: Vector2, keep := false, fast := false) -> void: _point(_ray(at), keep, fast)
func _point(ray: Dictionary, keep: bool, fast: bool) -> void:
	rules.send({"k": "point", "mode": mode, "build": build, "ids": ids(), "queue": keep, "fast": fast or run}.merged(ray))
	# where it cannot stand the rules refuse, without a mark, and it waits for a better place
	if mode in ["layMines", "digIn", "build"]: _placed = [mode, build, keep]
	else: leave()

## An order given on a map: straight above the place.
func order_on_map(p: Vector2, queue: bool, fast: bool) -> void:
	if not selected.is_empty(): rules.send({"k": "click", "ids": ids(), "queue": queue, "fast": fast or run}.merged(_above(p)))
func point_on_map(p: Vector2, keep: bool) -> void: _point(_above(p), keep, false)

func clear() -> void: selected.clear(); looked = -1
func choose(list: Array, add := false) -> void:
	if not add: clear()
	for id: int in list: selected[id] = true

func centre() -> void:
	var mid := Vector3.ZERO; var n := 0
	for id: int in selected: if battle.has_unit(id): mid += battle.unit_pos(id); n += 1
	if n > 0: camera.look_at_place(mid / n)

func report_place() -> void: if last_report.is_finite(): camera.look_at_place(last_report)

func speed_step(by: int) -> void:
	var i := SPEEDS.find_custom(func(v: float) -> bool: return is_equal_approx(v, battle.speed)); speed(SPEEDS[clampi((1 if i < 0 else i) + by, 0, SPEEDS.size() - 1)])
func speed(v: float) -> void: rules.send({"k": "pause", "on": false}); rules.send({"k": "speed", "v": v})
func pause() -> void: rules.send({"k": "pause", "on": battle.speed > 0})

# ---------------------------------------------------------------- squads under digits
func store(n: int) -> void:
	if selected.is_empty(): groups.erase(n)
	else: groups[n] = ids()
## The chosen units under the first free digit.
func store_free() -> void:
	for n in range(1, 10): if not groups.has(n): store(n); return
func alive(n: int) -> Array: return groups.get(n, []).filter(func(id: int) -> bool: return (battle.has_unit(id) and battle.unit_flag(id, Battle.Flag.ALIVE)) or _carried(id))
func recall(n: int) -> void:
	if not groups.has(n): return
	choose(alive(n)); var now := Time.get_ticks_msec()
	if _last_digit[1] == n and now - _last_digit[0] < 400: centre()
	_last_digit = [now, n]

# ---------------------------------------------------------------- choosing
## The unit under a point of the screen: its sign, or the nearest within NEAR_PX; -1 for none.
func unit_at(at: Vector2) -> int:
	var best := -1; var d := NEAR_PX; var signs: Dictionary = game.hud.signs.at
	for id: int in signs:
		if not battle.has_unit(id): continue
		if (signs[id] as Rect2).grow(2).has_point(at): return id
		var p := battle.unit_pos(id) + Vector3(0, 1.2, 0); var q := camera.unproject_position(p)
		# close up a vehicle covers more than a few points
		var reach := maxf(NEAR_PX, camera.unproject_position(p + camera.global_basis.x * float(battle.cards[id].size[0]) * 0.4).distance_to(q)); var k := q.distance_to(at) / reach * NEAR_PX
		if k < d: d = k; best = id
	return best

func _choose(at: Vector2, add: bool, remove: bool, times: int) -> void:
	var id := unit_at(at)
	if remove: selected.erase(id); return
	if id < 0:
		if not add: clear()
		return
	if not mine(id): clear(); looked = id; return
	looked = -1; var on_screen: Array = game.hud.signs.at.keys().filter(mine)
	if times >= 3: choose(on_screen, add)
	elif times == 2: choose(on_screen.filter(func(k: int) -> bool: return battle.cards[k].key == battle.cards[id].key), add)
	elif not add: choose([id])
	elif selected.has(id): selected.erase(id)
	else: selected[id] = true

func _choose_box(r: Rect2, add: bool, remove: bool, single: bool) -> void:
	if not add and not remove: clear()
	for id: int in game.hud.signs.at:
		if not mine(id) or not battle.has_unit(id) or not (r.has_point(camera.unproject_position(battle.unit_pos(id))) or r.has_point((game.hud.signs.at[id] as Rect2).get_center())): continue
		if remove: selected.erase(id); continue
		selected[id] = true; var g := int(battle.own(id).get("group", -1))
		if g >= 0 and not single: for u: Dictionary in battle.panel.own: if int(u.group) == g and u.on: selected[int(u.id)] = true

# ---------------------------------------------------------------- mouse and keys
func _twice(last: Array, at: Vector2) -> bool:
	var now := Time.get_ticks_msec(); var yes: bool = now - last[0] < 400 and at.distance_to(last[1]) < 12; last[0] = 0 if yes else now; last[1] = at; return yes

func _ready() -> void: process_mode = Node.PROCESS_MODE_ALWAYS

func _input(e: InputEvent) -> void:
	if e is InputEventMouse: mouse = e.position
	# a drag begun on the field ends wherever the button is let go, over a panel too
	if (_left.is_finite() or _right.is_finite()) and (e is InputEventMouseMotion or (e is InputEventMouseButton and not e.pressed)): _unhandled_input(e); get_viewport().set_input_as_handled()

func _unhandled_input(e: InputEvent) -> void:
	if not camera or game.over or game.hud.asking() or game.crew.on: return
	if e is InputEventMouseButton: _button(e)
	elif e is InputEventMouseMotion: _move(e)
	elif e is InputEventKey and e.pressed and not e.echo: _key(e)

func _move(e: InputEventMouseMotion) -> void:
	if _left.is_finite() and (box.size != Vector2.ZERO or e.position.distance_to(_left) > 6): box = Rect2(_left, e.position - _left)
	if _right.is_finite() and (_dragging or e.position.distance_to(_right) > 9):
		_dragging = true
		if selected.is_empty() or _right_ground == null: camera.turn(-e.relative.x * 0.005); camera.lean(e.relative.y * 0.003)
		else:
			var g: Variant = camera.ground_under(e.position)
			if g != null: front = [_right_ground, g] if (g as Vector3).distance_to(_right_ground) >= 5.0 else []
	if e.button_mask & MOUSE_BUTTON_MASK_MIDDLE: camera.drag(e.position - e.relative, e.position)

func _button(e: InputEventMouseButton) -> void:
	var at := e.position; mouse = at
	match e.button_index:
		MOUSE_BUTTON_WHEEL_UP: if e.pressed: camera.zoom(0.84, at)
		MOUSE_BUTTON_WHEEL_DOWN: if e.pressed: camera.zoom(1.0 / 0.84, at)
		MOUSE_BUTTON_LEFT:
			if e.pressed:
				if mode != "": point(at, e.shift_pressed, e.ctrl_pressed)
				else: _left = at
			elif _left.is_finite():
				if box.size != Vector2.ZERO: _choose_box(box.abs(), e.shift_pressed, e.ctrl_pressed, e.alt_pressed)
				else:
					var now := Time.get_ticks_msec(); _clicks = [now, at, int(_clicks[2]) + 1 if now - _clicks[0] < 400 and at.distance_to(_clicks[1]) < 8 else 1]; _choose(at, e.shift_pressed, e.ctrl_pressed, _clicks[2])
				_left = Vector2.INF; box = Rect2()
		MOUSE_BUTTON_RIGHT:
			if e.pressed:
				if mode != "": leave()
				else: _right = at; _dragging = false; front = []; _right_ground = camera.ground_under(at)
			elif _right.is_finite():
				if not front.is_empty(): _tell("front", {"a": [front[0].x, front[0].z], "b": [front[1].x, front[1].z], "queue": e.shift_pressed, "fast": run})
				elif not _dragging and not selected.is_empty(): rules.send({"k": "click", "ids": ids(), "queue": e.shift_pressed, "fast": run or _twice(_last_order, at)}.merged(_ray(at)))
				_right = Vector2.INF; _dragging = false; front = []

func _key(e: InputEventKey) -> void:
	var k := e.physical_keycode if e.physical_keycode else e.keycode; var up := e.shift_pressed
	if k >= KEY_0 and k <= KEY_9:
		if e.ctrl_pressed: store(k - KEY_0)
		else: recall(k - KEY_0)
		return
	if k >= KEY_F5 and k <= KEY_F8:
		if e.ctrl_pressed: _views[k] = [camera.target, camera.distance, camera.yaw, camera.tilt]
		elif _views.has(k): var v: Array = _views[k]; camera.look_at_place(v[0], v[1]); camera.yaw = v[2]; camera.tilt = v[3]
		return
	if e.ctrl_pressed:
		if k == KEY_A: choose(battle.unit_ids().filter(func(id: int) -> bool: return mine(id) and battle.unit_flag(id, Battle.Flag.ALIVE)))
		return
	match k:
		KEY_SPACE: pause()
		KEY_H, KEY_X: order("stop")
		KEY_O: order("jam" if up else "hold")
		KEY_Y: order("dig" if up else "mine")
		KEY_B: order("pace")
		KEY_N: order("airstrike")
		KEY_P: order("airstrike2")
		KEY_K: order("reconMission")
		KEY_I: order("drone-recon")
		KEY_L: order("fire-light" if up else "drone-fpv")
		KEY_J: order("fire-smoke" if up else "fire")
		KEY_M: order("smoke-auto" if up else "smoke")
		KEY_F: order("attack")
		KEY_U:
			if up: order("unload-at")
			else: order("exit" if can("exit") and not can("unload") else "unload")
		KEY_G: order("disband" if up else "group")
		KEY_Z: order("column")
		KEY_C: order("line")
		KEY_V: order("wedge")
		KEY_R: order("rearm")
		KEY_T: order("rally")
		KEY_ENTER, KEY_KP_ENTER: order("take-fpv" if up or not (can("take") or can("take-recon")) else ("take" if can("take") else "take-recon"))
		KEY_HOME: centre()
		KEY_BACKSPACE: report_place()
		KEY_TAB: game.hud.show_map(not game.hud.map_open())
		KEY_EQUAL, KEY_KP_ADD: camera.zoom(0.84, get_viewport().get_visible_rect().size / 2)
		KEY_MINUS, KEY_KP_SUBTRACT: camera.zoom(1.0 / 0.84, get_viewport().get_visible_rect().size / 2)
		KEY_BRACKETLEFT, KEY_COMMA: speed_step(-1)
		KEY_BRACKETRIGHT, KEY_PERIOD: speed_step(1)
		KEY_F1, KEY_F2, KEY_F3, KEY_F4: Settings.level(k - KEY_F1 + 1); Settings.write(); game.apply(); game.hud.news("Jakość obrazu: " + Settings.LEVEL_NAMES[Settings.quality])
		KEY_ESCAPE:
			if mode != "": leave()
			elif game.hud.map_open(): game.hud.show_map(false)
			elif not selected.is_empty() or looked >= 0: clear()
			else: game.hud.ask_menu()
