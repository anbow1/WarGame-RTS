extends Node3D
## The battle on any map, with the rules in their own program (docs/PLAN-GODOT.md). Here everything is put
## together; choosing and ordering is in commander.gd, the panels in hud.gd.
## For tests: -- start=pl,ru,42[,kind[,weather]] or mission=m1-lipnik[,pl] or measure or check [nobases] [saves=folder] [speed=3] [after=20] [shot=file.png] [cam=x,z,distance,yaw | cam=fight,distance,yaw] [attack] [unload] [events=file.json] [quality=1] [log]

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
var weather: Weather
var side := 0
## whose battle it is and where to look first (Begin in src/rts/most/protocol.ts)
var start := {}
## the lesson of the training mission now, null outside it
var lesson: Variant = null
var hand: Commander
## the player at the controls of one machine
var crew: Crew
var bases: Bases
## mines and positions the player knows of
var works := {}
## what the rules said of themselves at the start
var hello := {}
var over := false
## asked of the rules after going back to the first screen: the next mission, another try, the saved game
static var next := {}
## the next battle only measures how smooth the game is (measure.gd)
var measure: Measure
var _args := {}

func _ready() -> void:
	for a in OS.get_cmdline_user_args(): var kv := a.split("=", true, 1); _args[kv[0]] = kv[1] if kv.size() > 1 else ""
	get_tree().auto_accept_quit = false
	if _args.has("check") and not get_tree().root.has_node("Check"): var c := Check.new(); c.name = "Check"; c.args = _args; get_tree().root.add_child.call_deferred(c)
	Settings.testing = not _args.is_empty(); Settings.read(); Settings.show_full(); Settings.pace(false)
	if _args.has("quality"): Settings.level(int(_args.quality))
	for o: Array in Settings.OPTIONS: if _args.has(o[0]): Settings.change(o[0], str_to_var(_args[o[0]]))
	menu = Menu.new(); add_child(menu); menu.chosen.connect(_begin); menu.asks.connect(func(c: Dictionary) -> void: rules.send(c))
	add_child(battle); add_child(rules)
	rules.hello.connect(func(info: Dictionary) -> void:
		hello = info; Look.symbols = info.symbols; battle.step = 1.0 / float(info.hz); menu.tell(info)
		if _args.has("measure"): _begin({"k": "measure"})
		elif _args.has("start"): _begin(_asked(_args.start.split(",")))
		elif _args.has("mission"): var m: PackedStringArray = _args.mission.split(","); _begin({"k": "mission", "id": m[0], "faction": m[1] if m.size() > 1 else "pl", "difficulty": "normal"})
		elif next.get("k") in ["mission", "load"]: _begin(next)
		else: rules.send(next if not next.is_empty() else {"k": "home"})
		next = {})
	rules.begin_came.connect(func(b: Dictionary) -> void: start = b; side = int(b.side))
	rules.screen_came.connect(func(s: Dictionary) -> void: (hud if hud else menu).show_screen(s))
	rules.lesson_came.connect(func(l: Variant) -> void: lesson = l; if hud: hud.show_lesson(l))
	rules.map_came.connect(_build)
	rules.cards_came.connect(battle.add_cards); rules.state_came.connect(battle.add_state); rules.panel_came.connect(_panel)
	rules.events_came.connect(_events); rules.failed.connect(_failed)
	rules.mark_came.connect(func(m: Dictionary) -> void: if m.ack != null and sounds: sounds.answer(m.ack.clips))
	rules.mix_came.connect(func(m: Dictionary) -> void: if sounds: sounds.mix = m)
	rules.chosen_came.connect(func(c: Dictionary) -> void: battle.chosen = c)
	rules.works_came.connect(func(w: Dictionary) -> void: works = w; if bases: bases.show_works(w))
	if _args.has("saves"): rules.saves = _args.saves
	if not rules.start(): _failed("Brakuje programu zasad obok gry:\n" + Rules.program_path())

# start=player,enemy,number of the map,kind of battle,weather
func _asked(s: PackedStringArray) -> Dictionary:
	var pl: PackedStringArray = Menu.split_side(s[0])
	var en: PackedStringArray = Menu.split_side(s[1])
	var cmd: Dictionary = {"k": "start", "player": pl[0], "enemy": en[0], "seed": int(s[2]), "difficulty": 1.0, "bases": not _args.has("nobases"), "kind": s[3] if s.size() > 3 else "meeting", "weather": s[4] if s.size() > 4 else "fair"}
	var ally: String = en[1] if pl[0] == "ru" else pl[1]
	if ally != "": cmd["ally"] = ally
	return cmd

func _begin(command: Dictionary) -> void:
	if command.k == "measure": measure = Measure.new(); command = _asked(["pl", "ru", "42", "meeting", "storm"])
	# nothing moves until the map is drawn
	menu.say("Przygotowuję pole walki…"); rules.send(command); rules.send({"k": "pause", "on": true})

func _failed(text: String) -> void:
	push_error(text)
	if hud: over = true; hud.notice("Bitwa przerwana", text)
	else: menu.say(text)
	if _args.has("shot"): _quit()

func _quit() -> void: rules.stop(); get_tree().quit()

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST: _quit()
	# in the background the card may rest
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT and not Settings.testing: Engine.max_fps = 20
	if what == NOTIFICATION_APPLICATION_FOCUS_IN: Settings.pace(hud != null)

func _build(header: Dictionary, data: PackedByteArray) -> void:
	var t0 := Time.get_ticks_msec()
	weather = Weather.new(); add_child(weather); weather.setup(hello.weathers, start.weather); land = Land.new(); add_child(land); land.build(header, data)
	effects = Effects.new(); units = Units.new(); effects.battle = battle; effects.land = land; land.village.battle = battle; land.village.damage.effects = effects; effects.units = units
	traces = Marks.new(); traces.land = land; traces.battle = battle; add_child(traces); traces.build(); effects.marks = traces
	units.battle = battle; units.land = land; units.effects = effects; units.west = start.factions[0]; units.ally = String(start.get("ally", ""))
	add_child(effects); add_child(units); units.build(hello.clips)
	sounds = Sounds.new(); add_child(sounds); sounds.setup(hello.sounds, _args.has("shot")); sounds.rules = rules
	camera = RtsCamera.new(); camera.land = land; if start.area != null: camera.area = Rect2(start.area.x0, start.area.z0, start.area.x1 - start.area.x0, start.area.z1 - start.area.z0); land.show_area(camera.area)
	add_child(camera); camera.current = true
	bases = Bases.new(); bases.battle = battle; bases.land = land; bases.marks = traces; add_child(bases); bases.build(hello)
	if not works.is_empty(): bases.show_works(works)
	hud = Hud.new(); hud.game = self; hand = Commander.new(); hand.setup(self); hud.hand = hand; crew = Crew.new(); crew.setup(self); add_child(hand); add_child(crew); add_child(hud); hud.setup(start.shop); hud.seat(crew)
	hud.to_menu.connect(go_on); hud.shop.bought.connect(func(id: String) -> void: rules.send({"k": "buy", "pkg": id}))
	for line: String in start.news: hud.news(line)
	weather.land = land; weather.effects = effects; weather.camera = camera; weather.sounds = sounds; rules.send({"k": "pause", "on": false}); menu.queue_free(); menu = null; apply()
	if measure: _measure()
	if _args.has("speed"): rules.send({"k": "speed", "v": float(_args.speed)})
	print("map built in %d ms" % (Time.get_ticks_msec() - t0))

func _measure() -> void:
	measure.game = self; add_child(measure); hand.process_mode = Node.PROCESS_MODE_DISABLED; measure.haste = float(_args.get("haste", "1")); hud.measuring("Pomiar płynności")
	measure.done.connect(_measured)
	# until more troops have come
	rules.send({"k": "speed", "v": 4.0})
	while not _placed or battle.clock < 45.0 * measure.haste: await get_tree().process_frame
	rules.send({"k": "speed", "v": 1.0})
	measure.run()

func _measured(rows: Array, best: int) -> void:
	hud.measured(rows, best, measure.text)
	if _args.has("measure"): print(measure.text); _quit()

## Leaves the battle; `what` is asked of the rules next: {} for the first screen.
func go_on(what := {}) -> void: next = what; rules.stop(); get_tree().reload_current_scene()
## The settings have changed.
func apply() -> void: quality(Settings.picture); Settings.pace(true); hud.counter(Settings.counter); sounds.loudness(Settings.volume); camera.edge_scroll = Settings.edge and not _args.has("shot")

func _panel(p: Dictionary) -> void:
	battle.add_panel(p)
	if not hud: return
	hud.update_panel(p); bases.show_bases(p.depots)
	# the account of it comes in a message of its own
	if int(p.winner) >= 0: over = true

func _events(list: Array) -> void:
	if not effects: return
	for e: Dictionary in list:
		if e.t == "message": hud.news(e.text)
		elif e.t == "radio":
			var at := Vector3(e.x, 0, e.z); hand.last_report = at
			if e.text != "" and Settings.radio != "off": hud.news(e.text, at)
			sounds.report(e.clips)
		else: effects.event(e)
		crew.heard(e)
		if e.t == "shot": crew.kicked(int(e.get("unitId", -1)), String(e.get("kind", "")))
		sounds.event(e)

## Puts a picture of Settings.LEVELS to work.
## The best smoothing, reflected light and mirrors are for up to about 2560 x 1440; on a 4K screen, where the dots are half
## as large, they cost more than twice as much and look the same as the good ones.
const FINE := 5.0e6
var _fine := true
var _shown := {}
func _dots(p: Dictionary) -> float: return float(get_window().size.x) * get_window().size.y * float(p.scale) ** 2
func quality(p: Dictionary) -> void:
	_shown = p; _fine = _dots(p) < FINE; var to_sun: Vector3 = weather.look.sun[0]; land.forest.shadow = minf(110.0, 28.0 * Vector2(to_sun.x, to_sun.z).length() / to_sun.y)
	var v := get_viewport(); var sky := weather.sky; var light: int = p.light; weather.quality(light, p.fx, p.air); land.mirror(p.mirror)
	# only wet ground and wet paint mirror anything; water has its own way (water.gdshader)
	var m: int = p.mirror; sky.ssr_enabled = m > 0 and float(weather.look.get("wet", 0.0)) > 0.0; sky.ssr_max_steps = [0, 32, 56, 96][m]; sky.ssr_fade_in = 0.12; sky.ssr_fade_out = 1.6; sky.ssr_depth_tolerance = 0.6; RenderingServer.environment_set_ssr_half_size(m < 3 or not _fine)
	sky.ssao_enabled = light >= 1; sky.ssao_radius = 2.2; sky.ssao_intensity = 2.0; sky.ssil_enabled = light >= 2
	sky.sdfgi_enabled = light >= 3; sky.sdfgi_use_occlusion = true; sky.sdfgi_min_cell_size = 0.8 if light < 4 else 0.5; sky.sdfgi_energy = 1.1
	RenderingServer.gi_set_use_half_resolution(light < 4 or not _fine)
	sky.glow_enabled = light >= 1; sky.glow_intensity = 0.55; sky.glow_bloom = 0.03; sky.glow_hdr_threshold = 1.3
	v.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR if p.scale < 1.0 else Viewport.SCALING_3D_MODE_BILINEAR; v.scaling_3d_scale = p.scale; v.fsr_sharpness = 0.4
	v.screen_space_aa = Viewport.SCREEN_SPACE_AA_SMAA if p.smooth >= 1 else Viewport.SCREEN_SPACE_AA_DISABLED; v.msaa_3d = [Viewport.MSAA_DISABLED, Viewport.MSAA_DISABLED, Viewport.MSAA_2X, Viewport.MSAA_4X if _fine else Viewport.MSAA_2X][p.smooth]
	var s: int = p.shadows; weather.sun.shadow_enabled = s > 0
	if s > 0: RenderingServer.directional_shadow_atlas_set_size([2048, 4096, 8192, 8192][s - 1], s < 3); RenderingServer.directional_soft_shadow_filter_set_quality([RenderingServer.SHADOW_QUALITY_SOFT_VERY_LOW, RenderingServer.SHADOW_QUALITY_SOFT_LOW, RenderingServer.SHADOW_QUALITY_SOFT_MEDIUM, RenderingServer.SHADOW_QUALITY_SOFT_HIGH][s - 1]); weather.sun.directional_shadow_max_distance = [500, 800, 900, 1300][s - 1]
	var far: float = p.far; v.mesh_lod_threshold = 1.0 if far < 0.6 else (0.5 if far < 0.9 else 0.4); v.texture_mipmap_bias = -0.25
	_reach = 1.0; reach(crew.reach() if crew.on else 1.0, true); land.grass.detail(p.grass); units.men.full = 120.0 if far < 0.6 else (200.0 if far < 0.9 else 320.0 * far); effects.amount = [0.5, 1.0, 1.7][p.fx - 1]; land.village.damage.amount = effects.amount

var _reach := 1.0
## Full trees and houses farther off than usual: a sight brings them near.
func reach(k: float, again := false) -> void:
	if k == _reach and not again: return
	_reach = k; var far: float = Settings.picture.far * k; RenderingServer.global_shader_parameter_set("lod_g", far); land.forest.detail(far); land.village.detail(far)

## Where the camera looks, as the rules keep it.
func view() -> Dictionary: return {"x": camera.target.x, "z": camera.target.z, "dist": camera.distance, "yaw": camera.yaw, "tilt": camera.tilt}
func save() -> void: rules.send({"k": "save", "cam": view()})

var _taught := 0.0
# the lessons look at the camera and at what the player does
func _teach(dt: float) -> void:
	_taught -= dt
	if start.training and _taught <= 0.0 and not hud.asking(): _taught = 0.1; rules.send({"k": "look", "cam": view(), "groups": hand.groups.size()})

var _placed := false
func _process(dt: float) -> void:
	if not camera or not battle.ready_to_draw(): return
	battle.advance(dt)
	if (_dots(_shown) < FINE) != _fine: quality(_shown) # the window has changed
	if not _placed:
		_placed = true; _first_look()
		if _args.has("events"): _events(JSON.parse_string(FileAccess.get_file_as_string(_args.events)))
		if _args.has("unload"): rules.send({"k": "unload", "ids": battle.unit_ids().filter(hand.mine)})
		if _args.has("attack"): rules.send({"k": "point", "mode": "attackMove", "ids": battle.unit_ids().filter(hand.mine), "unit": -1, "o": [0, 900, 0], "d": [0, -1, 0], "fast": true})
	if crew.on: crew.update(dt)
	else: camera.update(dt, not hud.asking())
	effects.eye = camera.global_position; land.forest.follow(camera.global_position, camera.global_position.y - land.height(camera.global_position.x, camera.global_position.z), _args.has("shot"))
	units.update(dt, camera); land.village.update(dt); land.grass.follow(camera.global_position); effects.update(dt * battle.speed); traces.update()
	sounds.listen(camera, land, battle.speed == 0.0 or over, dt)
	weather.update(dt, battle.speed); _teach(dt); hand.update(dt); bases.show_cursor(hand.build, hand.aim if hand.mode == "build" else null); bases.show_land(hand.land if hand.mode == "build" and hand.land.get("kind") == hand.build else {})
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
	var v: Dictionary = start.view
	if start.mission != null or start.loaded: camera.look_at_place(Vector3(v.x, 0, v.z), v.dist); camera.yaw = v.yaw; camera.tilt = v.tilt; return
	camera.look_at_place(first_place(), 260.0); camera.yaw = atan2(camera.target.x, camera.target.z)

## The middle of the thickest group of own units.
func first_place() -> Vector3:
	var mine := battle.unit_ids().filter(func(id: int) -> bool: return battle.is_mine(id, side)); var best := Vector3.ZERO; var most := 0
	for a: int in mine:
		var p := battle.unit_pos(a); var near := mine.filter(func(b: int) -> bool: return battle.unit_pos(b).distance_to(p) < 250.0).size()
		if near > most: most = near; best = p
	return best

# cam=x,z,distance,yaw or cam=place,distance,yaw, a place being a town, "wood", "wreck" or the class of an own unit
func _test_look(c: PackedStringArray) -> void:
	var at := Vector3.ZERO
	if c.size() == 4: at = Vector3(float(c[0]), 0, float(c[1]))
	else:
		for s: Dictionary in land.info.settlements: if s.name == c[0]: at = Vector3(s.x, 0, s.z)
		for id: int in battle.unit_ids(): if battle.is_mine(id, side) and battle.cards[id].cls == c[0]: at = battle.unit_pos(id)
		for d: Dictionary in battle.panel.get("depots", []): if d.kind == c[0] and int(d.side) == side: at = Vector3(d.x, 0, d.z)
	if c[0] == "wood": # the edge of a big wood, with open ground to the south
		for i in 40000:
			var x := -3500.0 + (i % 200) * 35.0; var z := -3500.0 + (i / 200) * 35.0
			if land.forest.wood(x, z) > 0.9 and land.forest.wood(x, z - 60) > 0.9 and land.forest.wood(x + 50, z - 40) > 0.9 and land.forest.wood(x, z + 24) == 0.0 and land.forest.wood(x + 15, z + 45) == 0.0: at = Vector3(x, 0, z + 6); break
	if c[0] == "wreck": for id: int in battle.unit_ids(): if not battle.unit_flag(id, Battle.Flag.ALIVE) and battle.cards[id].cls != "infantry": at = battle.unit_pos(id)
	if c[0] == "fight": at = effects.last_shot
	camera.look_at_place(at, float(c[-2])); camera.yaw = float(c[-1])
