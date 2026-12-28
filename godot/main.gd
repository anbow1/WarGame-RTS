extends Node3D
## Stage J1 of docs/PLAN-GODOT.md: a meeting battle on any map, with the rules in their own program.
## Left: choose (box, Shift adds, double click takes all alike). Right: order (Shift queues, double click runs).
## Right drag or Q/E turns, middle drag or WSAD moves, wheel zooms, Space pauses, F1-F3 picture quality.
## For tests: -- start=pl,ru,42 [speed=3] [after=20] [shot=file.png] [cam=x,z,distance,yaw | cam=fight,distance,yaw] [attack] [unload] [events=file.json] [quality=1] [log]

const NEAR_PX := 18.0

var rules := Rules.new()
var battle := Battle.new()
var land: Land
var units: Units
var effects: Effects
var traces: Marks
var sounds: Sounds
var camera: RtsCamera
var hud: Hud
var menu: Menu
var sun: DirectionalLight3D
var sky: Environment
var side := 0
var start := {}
var selected := {}
var groups := {}
var mode := ""
var marks: Array = []
var sign_at := {}
## the box being drawn, in screen points
var box := Rect2()
var _shop := {}
var _clips := []
var _heard := {}
var _args := {}
var _left := Vector2.INF
var _right := Vector2.INF
var _turning := false
var _last_click := [0, Vector2.ZERO]
var _last_order := [0, Vector2.ZERO]
var _last_digit := [0, -1]
var _over := false
var _quality := 2

func _ready() -> void:
	for a in OS.get_cmdline_user_args(): var kv := a.split("=", true, 1); _args[kv[0]] = kv[1] if kv.size() > 1 else ""
	get_tree().auto_accept_quit = false
	menu = Menu.new(); add_child(menu); menu.chosen.connect(_begin)
	add_child(battle); add_child(rules)
	rules.hello.connect(func(info: Dictionary) -> void:
		_shop = info.shop; _clips = info.clips; _heard = info.sounds; battle.step = 1.0 / float(info.hz)
		if _args.has("start"): var s: PackedStringArray = _args.start.split(","); _begin({"k": "start", "player": s[0], "enemy": s[1], "seed": int(s[2]), "difficulty": 1.0, "bases": true}))
	rules.map_came.connect(_build)
	rules.cards_came.connect(battle.add_cards); rules.state_came.connect(battle.add_state); rules.panel_came.connect(_panel)
	rules.events_came.connect(_events); rules.failed.connect(_failed)
	rules.mark_came.connect(func(m: Dictionary) -> void: m["left"] = 1.5; marks.append(m); if m.ack != null and sounds: sounds.answer(m.ack.clips))
	rules.mix_came.connect(func(m: Dictionary) -> void: if sounds: sounds.mix = m)
	if not rules.start(): _failed("Brakuje programu zasad obok gry:\n" + Rules.program_path())

func _begin(s: Dictionary) -> void:
	start = s; side = 1 if s.player == "ru" else 0
	# nothing moves until the map is drawn
	menu.say("Przygotowuję mapę…"); rules.send(s); rules.send({"k": "pause", "on": true})

func _failed(text: String) -> void:
	push_error(text)
	if hud: hud.notice("Bitwa przerwana", text); _over = true
	else: menu.say(text)
	if _args.has("shot"): _quit()

func _quit() -> void: rules.stop(); get_tree().quit()

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST: _quit()

func _build(header: Dictionary, data: PackedByteArray) -> void:
	var t0 := Time.get_ticks_msec()
	_light(); land = Land.new(); add_child(land); land.build(header, data)
	effects = Effects.new(); units = Units.new(); effects.battle = battle; effects.land = land; land.village.battle = battle; effects.units = units
	traces = Marks.new(); traces.land = land; traces.battle = battle; add_child(traces); traces.build(); effects.marks = traces
	units.battle = battle; units.land = land; units.effects = effects; units.west = start.player if side == 0 else start.enemy
	add_child(effects); add_child(units); units.build(_clips)
	sounds = Sounds.new(); add_child(sounds); sounds.setup(_heard, _args.has("shot")); sounds.rules = rules
	camera = RtsCamera.new(); camera.land = land; camera.edge_scroll = not _args.has("shot"); add_child(camera); camera.current = true
	hud = Hud.new(); hud.game = self; add_child(hud); hud.setup(_shop[start.player], land.ground_picture)
	hud.ordered.connect(_order); hud.to_menu.connect(_menu); hud.paused.connect(_pause)
	hud.bought.connect(func(id: String) -> void: rules.send({"k": "buy", "pkg": id})); hud.speed_asked.connect(func(v: float) -> void: rules.send({"k": "pause", "on": false}); rules.send({"k": "speed", "v": v}))
	hud.look.connect(func(x: float, z: float) -> void: camera.look_at_place(Vector3(x, 0, z)))
	rules.send({"k": "pause", "on": false}); menu.queue_free(); quality(int(_args.get("quality", "2")))
	if _args.has("speed"): rules.send({"k": "speed", "v": float(_args.speed)})
	print("map built in %d ms" % (Time.get_ticks_msec() - t0))

func _menu() -> void: rules.stop(); get_tree().reload_current_scene()
func _pause() -> void: rules.send({"k": "pause", "on": battle.speed > 0})

func _panel(p: Dictionary) -> void:
	battle.panel = p
	if not hud: return
	hud.update_panel(p); units.show_bases(p.depots)
	if int(p.winner) >= 0 and not _over: _over = true; hud.notice("Zwycięstwo" if int(p.winner) == side else "Porażka", "Czas bitwy %s" % Hud.clock(p.time))

func _events(list: Array) -> void:
	if not effects: return
	for e: Dictionary in list:
		if e.t == "message": hud.news(e.text)
		elif e.t == "radio":
			if e.text != "": hud.news(e.text)
			sounds.report(e.clips)
		else: effects.event(e)
		sounds.event(e)

func ammo(id: int) -> float:
	for u: Dictionary in battle.panel.get("own", []): if int(u.id) == id: return u.ammo
	return 1.0

func _light() -> void:
	sun = DirectionalLight3D.new(); add_child(sun); sun.look_at_from_position(Vector3(-0.52, 0.62, 0.38), Vector3.ZERO)
	sun.light_color = Color(1.0, 0.93, 0.82); sun.light_energy = 2.4; sun.shadow_enabled = true; sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS; sun.directional_shadow_max_distance = 900
	sun.directional_shadow_split_1 = 0.06; sun.directional_shadow_split_2 = 0.18; sun.directional_shadow_split_3 = 0.45; sun.directional_shadow_blend_splits = true; sun.light_angular_distance = 0.5; sun.shadow_normal_bias = 1.4
	sky = Environment.new(); var we := WorldEnvironment.new(); we.environment = sky; add_child(we)
	var m := ShaderMaterial.new(); m.shader = load("res://sky.gdshader"); var s := Sky.new(); s.sky_material = m; s.radiance_size = Sky.RADIANCE_SIZE_256
	sky.background_mode = Environment.BG_SKY; sky.sky = s; sky.ambient_light_source = Environment.AMBIENT_SOURCE_SKY; sky.tonemap_mode = Environment.TONE_MAPPER_ACES
	sky.fog_enabled = true; sky.fog_density = 0.00005; sky.fog_light_color = Color(0.62, 0.7, 0.8); sky.fog_aerial_perspective = 0.3; sky.fog_sun_scatter = 0.15; sky.fog_sky_affect = 0.0
	sky.adjustment_enabled = true; sky.adjustment_contrast = 1.05; sky.adjustment_saturation = 1.08

func quality(q: int) -> void:
	_quality = clampi(q, 1, 3); var i := _quality - 1; var v := get_viewport()
	sky.tonemap_exposure = [0.72, 0.75, 0.62][i]; sky.ambient_light_energy = [1.2, 1.2, 1.15][i]
	sky.ssao_enabled = i >= 1; sky.ssao_radius = 2.2; sky.ssao_intensity = 2.0; sky.ssil_enabled = i >= 2
	sky.sdfgi_enabled = i >= 2; sky.sdfgi_use_occlusion = true; sky.sdfgi_min_cell_size = 0.8; sky.sdfgi_energy = 1.1
	sky.glow_enabled = i >= 1; sky.glow_intensity = 0.55; sky.glow_bloom = 0.03; sky.glow_hdr_threshold = 1.3
	v.scaling_3d_scale = [0.67, 1.0, 1.0][i]; v.msaa_3d = [Viewport.MSAA_DISABLED, Viewport.MSAA_2X, Viewport.MSAA_4X][i]; v.mesh_lod_threshold = [1.0, 0.5, 0.1][i]; v.texture_mipmap_bias = -0.25
	var far: float = [0.5, 0.8, 1.0][i]; RenderingServer.global_shader_parameter_set("lod_g", far); land.forest.detail(far); land.village.detail(far); land.grass.detail(q); units.men.full = [120.0, 200.0, 320.0][i]; effects.amount = [0.5, 1.0, 1.7][i]

var _placed := false
func _process(dt: float) -> void:
	if not camera or not battle.ready_to_draw(): return
	battle.advance(dt)
	if not _placed:
		_placed = true; _first_look()
		if _args.has("events"): _events(JSON.parse_string(FileAccess.get_file_as_string(_args.events)))
		if _args.has("unload"): rules.send({"k": "unload", "ids": battle.unit_ids().filter(_mine)})
		if _args.has("attack"): rules.send({"k": "assault", "ids": battle.unit_ids().filter(_mine), "x": 0, "z": 0, "fast": true})
	camera.update(dt, true); effects.eye = camera.global_position; land.forest.follow(camera.global_position, camera.global_position.y - land.height(camera.global_position.x, camera.global_position.z), _args.has("shot"))
	units.update(dt, camera); land.village.update(dt); land.grass.follow(camera.global_position); effects.update(dt * battle.speed); traces.update()
	sounds.listen(camera, land, battle.speed == 0.0 or _over, dt)
	for id: int in selected.keys():
		if not battle.has_unit(id) or not battle.unit_flag(id, Battle.Flag.ALIVE): selected.erase(id)
	for m: Dictionary in marks: m.left -= dt
	marks = marks.filter(func(m: Dictionary) -> bool: return m.left > 0)
	hud.update(dt)
	if _args.has("shot") and battle.clock >= float(_args.get("after", "5")): _args.erase("shot"); _photo()

func _photo() -> void:
	# everything stands still, or it would walk out of the picture
	rules.send({"k": "pause", "on": true})
	for i in 40: if battle.speed > 0: await get_tree().process_frame
	await get_tree().process_frame
	if _args.has("cam"): _test_look(_args.cam.split(","))
	for i in 3: await get_tree().process_frame
	await RenderingServer.frame_post_draw
	print("drawn: %d calls, %.1f million triangles, %d MB of pictures" % [Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME) / 1e6, Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED) / 1e6])
	get_viewport().get_texture().get_image().save_png(OS.get_cmdline_user_args()[Array(OS.get_cmdline_user_args()).find_custom(func(a: String) -> bool: return a.begins_with("shot="))].trim_prefix("shot="))
	_quit()

# over the player's own units, looking at the enemy
func _first_look() -> void:
	if _args.has("cam"): _test_look(_args.cam.split(",")); return
	# the thickest group of them
	var mine := battle.unit_ids().filter(func(id: int) -> bool: return battle.is_mine(id, side)); var best := Vector3.ZERO; var most := 0
	for a: int in mine:
		var p := battle.unit_pos(a); var near := mine.filter(func(b: int) -> bool: return battle.unit_pos(b).distance_to(p) < 250.0).size()
		if near > most: most = near; best = p
	camera.look_at_place(best, 260.0); camera.yaw = atan2(best.x, best.z)

# cam=x,z,distance,yaw or cam=place,distance,yaw, a place being a town, "wood", "wreck" or the class of an own unit
func _test_look(c: PackedStringArray) -> void:
	var at := Vector3.ZERO
	if c.size() == 4: at = Vector3(float(c[0]), 0, float(c[1]))
	else:
		for s: Dictionary in land.info.settlements: if s.name == c[0]: at = Vector3(s.x, 0, s.z)
		for id: int in battle.unit_ids(): if battle.is_mine(id, side) and battle.cards[id].cls == c[0]: at = battle.unit_pos(id)
	if c[0] == "wood": # the edge of a big wood, with open ground to the south
		for i in 40000:
			var x := -3500.0 + (i % 200) * 35.0; var z := -3500.0 + (i / 200) * 35.0
			if land.forest.wood(x, z) > 0.9 and land.forest.wood(x, z - 60) > 0.9 and land.forest.wood(x + 50, z - 40) > 0.9 and land.forest.wood(x, z + 24) == 0.0 and land.forest.wood(x + 15, z + 45) == 0.0: at = Vector3(x, 0, z + 6); break
	if c[0] == "wreck": for id: int in battle.unit_ids(): if not battle.unit_flag(id, Battle.Flag.ALIVE) and battle.cards[id].cls != "infantry": at = battle.unit_pos(id)
	if c[0] == "fight": at = effects.last_shot
	camera.look_at_place(at, float(c[-2])); camera.yaw = float(c[-1])

# ---------------------------------------------------------------- choosing and ordering
## The unit under a point of the screen: its sign, or the nearest within NEAR_PX; -1 for none.
func unit_at(at: Vector2) -> int:
	var best := -1; var d := NEAR_PX
	for id: int in sign_at:
		if (sign_at[id] as Rect2).grow(2).has_point(at): return id
		var p := battle.unit_pos(id) + Vector3(0, 1.2, 0); var q := camera.unproject_position(p)
		# close up a vehicle covers more than a few points
		var reach := maxf(NEAR_PX, camera.unproject_position(p + camera.global_basis.x * float(battle.cards[id].size[0]) * 0.4).distance_to(q)); var k := q.distance_to(at) / reach * NEAR_PX
		if k < d: d = k; best = id
	return best

func _mine(id: int) -> bool: return id >= 0 and battle.is_mine(id, side)

func _choose(at: Vector2, add: bool, all_alike: bool) -> void:
	var id := unit_at(at)
	if not add: selected.clear()
	if not _mine(id): return
	if all_alike:
		for k: int in sign_at: if _mine(k) and battle.cards[k].key == battle.cards[id].key: selected[k] = true
	elif add and selected.has(id): selected.erase(id)
	else: selected[id] = true

func _choose_box(r: Rect2, add: bool) -> void:
	if not add: selected.clear()
	for id: int in sign_at: if _mine(id) and (r.has_point(camera.unproject_position(battle.unit_pos(id))) or r.intersects(sign_at[id])): selected[id] = true

func _click_order(at: Vector2, queue: bool, fast: bool) -> void:
	if selected.is_empty(): return
	var o := camera.project_ray_origin(at); var d := camera.project_ray_normal(at)
	if mode == "assault":
		var g: Variant = camera.ground_under(at); mode = ""
		if g != null: rules.send({"k": "assault", "ids": selected.keys(), "x": g.x, "z": g.z, "fast": fast})
	else: rules.send({"k": "click", "ids": selected.keys(), "unit": unit_at(at), "o": [o.x, o.y, o.z], "d": [d.x, d.y, d.z], "queue": queue, "fast": fast})

func _order(what: String) -> void:
	if selected.is_empty(): return
	match what:
		"assault": mode = "" if mode == "assault" else "assault"
		"holdFire":
			var all := selected.keys().all(func(id: int) -> bool: return battle.unit_flag(id, Battle.Flag.HOLD_FIRE)); rules.send({"k": "holdFire", "ids": selected.keys(), "on": not all})
		_: rules.send({"k": what, "ids": selected.keys()})

func _twice(last: Array, at: Vector2) -> bool:
	var now := Time.get_ticks_msec(); var yes: bool = now - last[0] < 350 and at.distance_to(last[1]) < 8; last[0] = 0 if yes else now; last[1] = at; return yes

func _unhandled_input(e: InputEvent) -> void:
	if not camera or _over: return
	if e is InputEventMouseButton: _button(e)
	elif e is InputEventMouseMotion:
		if _left.is_finite() and (box.size != Vector2.ZERO or e.position.distance_to(_left) > 6): box = Rect2(_left, e.position - _left)
		if _right.is_finite() and (_turning or e.position.distance_to(_right) > 8): _turning = true; camera.turn(-e.relative.x * 0.005)
		if e.button_mask & MOUSE_BUTTON_MASK_MIDDLE: camera.drag(e.position - e.relative, e.position)
	elif e is InputEventKey and e.pressed and not e.echo: _key(e)

func _button(e: InputEventMouseButton) -> void:
	var at := e.position
	match e.button_index:
		MOUSE_BUTTON_WHEEL_UP: if e.pressed: camera.zoom(0.84, at)
		MOUSE_BUTTON_WHEEL_DOWN: if e.pressed: camera.zoom(1.0 / 0.84, at)
		MOUSE_BUTTON_LEFT:
			if e.pressed:
				if mode != "": _click_order(at, false, e.ctrl_pressed)
				else: _left = at
			elif _left.is_finite():
				if box.size != Vector2.ZERO: _choose_box(box.abs(), e.shift_pressed)
				else: _choose(at, e.shift_pressed, e.ctrl_pressed or _twice(_last_click, at))
				_left = Vector2.INF; box = Rect2()
		MOUSE_BUTTON_RIGHT:
			if e.pressed: _right = at; _turning = false
			elif _right.is_finite():
				if not _turning: _click_order(at, e.shift_pressed, e.ctrl_pressed or _twice(_last_order, at))
				_right = Vector2.INF; _turning = false

func _key(e: InputEventKey) -> void:
	var k := e.physical_keycode
	if k >= KEY_0 and k <= KEY_9: _group(k - KEY_0, e.ctrl_pressed); return
	match k:
		KEY_SPACE: _pause()
		KEY_F: _order("assault")
		KEY_H, KEY_X: _order("stop")
		KEY_O: _order("holdFire")
		KEY_U: _order("unload"); _order("leave")
		KEY_M: _order("smoke")
		KEY_F1, KEY_F2, KEY_F3: quality(k - KEY_F1 + 1)
		KEY_ESCAPE:
			if mode != "": mode = ""
			else: selected.clear()
		KEY_A:
			if e.ctrl_pressed: for id: int in battle.unit_ids(): if _mine(id) and battle.unit_flag(id, Battle.Flag.ALIVE): selected[id] = true

func _group(n: int, store: bool) -> void:
	if store: groups[n] = selected.keys(); return
	if not groups.has(n): return
	selected.clear(); var mid := Vector3.ZERO
	for id: int in groups[n]: if battle.has_unit(id) and battle.unit_flag(id, Battle.Flag.ALIVE): selected[id] = true; mid += battle.unit_pos(id)
	var now := Time.get_ticks_msec()
	if not selected.is_empty() and _last_digit[1] == n and now - _last_digit[0] < 400: camera.look_at_place(mid / selected.size())
	_last_digit = [now, n]
