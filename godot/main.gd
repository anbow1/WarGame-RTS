extends Node3D
## The battle on any map, with the rules in their own program (docs/PLAN-GODOT.md). Here everything is put
## together; choosing and ordering is in commander.gd, the panels in hud.gd.
## For tests: -- start=pl,ru,42[,kind] [nobases] [speed=3] [after=20] [shot=file.png] [cam=x,z,distance,yaw | cam=fight,distance,yaw] [attack] [unload] [events=file.json] [quality=1] [log]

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
var hand: Commander
var bases: Bases
## mines and positions the player knows of
var works := {}
## what the rules said of themselves at the start
var hello := {}
var over := false
var _args := {}

func _ready() -> void:
	for a in OS.get_cmdline_user_args(): var kv := a.split("=", true, 1); _args[kv[0]] = kv[1] if kv.size() > 1 else ""
	get_tree().auto_accept_quit = false
	Settings.testing = not _args.is_empty(); Settings.read(); Settings.show_full(); if _args.has("quality"): Settings.quality = int(_args.quality)
	menu = Menu.new(); add_child(menu); menu.chosen.connect(_begin)
	add_child(battle); add_child(rules)
	rules.hello.connect(func(info: Dictionary) -> void:
		hello = info; Look.symbols = info.symbols; battle.step = 1.0 / float(info.hz); menu.tell_kinds(info.kinds)
		if _args.has("start"): var s: PackedStringArray = _args.start.split(","); _begin({"k": "start", "player": s[0], "enemy": s[1], "seed": int(s[2]), "difficulty": 1.0, "bases": not _args.has("nobases"), "kind": s[3] if s.size() > 3 else "meeting"}))
	rules.map_came.connect(_build)
	rules.cards_came.connect(battle.add_cards); rules.state_came.connect(battle.add_state); rules.panel_came.connect(_panel)
	rules.events_came.connect(_events); rules.failed.connect(_failed)
	rules.mark_came.connect(func(m: Dictionary) -> void: if m.ack != null and sounds: sounds.answer(m.ack.clips))
	rules.mix_came.connect(func(m: Dictionary) -> void: if sounds: sounds.mix = m)
	rules.chosen_came.connect(func(c: Dictionary) -> void: battle.chosen = c)
	rules.works_came.connect(func(w: Dictionary) -> void: works = w; if bases: bases.show_works(w))
	if not rules.start(): _failed("Brakuje programu zasad obok gry:\n" + Rules.program_path())

func _begin(s: Dictionary) -> void:
	start = s; side = 1 if s.player == "ru" else 0
	# nothing moves until the map is drawn
	menu.say("Przygotowuję mapę…"); rules.send(s); rules.send({"k": "pause", "on": true})

func _failed(text: String) -> void:
	push_error(text)
	if hud: over = true; hud.notice("Bitwa przerwana", [text])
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
	add_child(effects); add_child(units); units.build(hello.clips)
	sounds = Sounds.new(); add_child(sounds); sounds.setup(hello.sounds, _args.has("shot")); sounds.rules = rules
	camera = RtsCamera.new(); camera.land = land; add_child(camera); camera.current = true
	bases = Bases.new(); bases.battle = battle; bases.land = land; bases.marks = traces; add_child(bases); bases.build(hello)
	if not works.is_empty(): bases.show_works(works)
	hud = Hud.new(); hud.game = self; hand = Commander.new(); hand.setup(self); hud.hand = hand; add_child(hand); add_child(hud); hud.setup(hello.shop[start.player])
	hud.to_menu.connect(_menu); hud.shop.bought.connect(func(id: String) -> void: rules.send({"k": "buy", "pkg": id}))
	rules.send({"k": "pause", "on": false}); menu.queue_free(); apply()
	if _args.has("speed"): rules.send({"k": "speed", "v": float(_args.speed)})
	print("map built in %d ms" % (Time.get_ticks_msec() - t0))

func _menu() -> void: rules.stop(); get_tree().reload_current_scene()
## The settings have changed.
func apply() -> void: quality(Settings.quality); sounds.loudness(Settings.volume); camera.edge_scroll = Settings.edge and not _args.has("shot")

func _panel(p: Dictionary) -> void:
	battle.add_panel(p)
	if not hud: return
	hud.update_panel(p); bases.show_bases(p.depots)
	if int(p.winner) >= 0 and not over: over = true; hud.notice("Zwycięstwo" if int(p.winner) == side else "Porażka", _account(p))

## What the battle came to.
func _account(p: Dictionary) -> PackedStringArray:
	var s: Variant = p.siege; var out := PackedStringArray(["Czas bitwy: %s" % Hud.clock(p.time), "Zniszczone jednostki wroga: %d" % int(p.kills), "Straty własne: %d" % int(p.losses)])
	out.append("Punkty zwycięstwa: %d do %d" % [int(p.victory[side]), int(p.victory[1 - side])] if s == null else "Miejscowości w rękach napastnika: %d z %d" % [int(s.held), s.defended.size()]); return out

func _events(list: Array) -> void:
	if not effects: return
	for e: Dictionary in list:
		if e.t == "message": hud.news(e.text)
		elif e.t == "radio":
			var at := Vector3(e.x, 0, e.z); hand.last_report = at
			if e.text != "" and Settings.radio != "off": hud.news(e.text, at)
			sounds.report(e.clips)
		else: effects.event(e)
		sounds.event(e)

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
	var i := clampi(q, 1, 3) - 1; var v := get_viewport()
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
		if _args.has("unload"): rules.send({"k": "unload", "ids": battle.unit_ids().filter(hand.mine)})
		if _args.has("attack"): rules.send({"k": "point", "mode": "attackMove", "ids": battle.unit_ids().filter(hand.mine), "unit": -1, "o": [0, 900, 0], "d": [0, -1, 0], "fast": true})
	camera.update(dt, not hud.asking()); effects.eye = camera.global_position; land.forest.follow(camera.global_position, camera.global_position.y - land.height(camera.global_position.x, camera.global_position.z), _args.has("shot"))
	units.update(dt, camera); land.village.update(dt); land.grass.follow(camera.global_position); effects.update(dt * battle.speed); traces.update()
	sounds.listen(camera, land, battle.speed == 0.0 or over, dt)
	hand.update(dt); bases.show_cursor(hand.build, hand.aim if hand.mode == "build" else null); bases.show_land(hand.land if hand.mode == "build" and hand.land.get("kind") == hand.build else {})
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
		for d: Dictionary in battle.panel.get("depots", []): if d.kind == c[0] and int(d.side) == side: at = Vector3(d.x, 0, d.z)
	if c[0] == "wood": # the edge of a big wood, with open ground to the south
		for i in 40000:
			var x := -3500.0 + (i % 200) * 35.0; var z := -3500.0 + (i / 200) * 35.0
			if land.forest.wood(x, z) > 0.9 and land.forest.wood(x, z - 60) > 0.9 and land.forest.wood(x + 50, z - 40) > 0.9 and land.forest.wood(x, z + 24) == 0.0 and land.forest.wood(x + 15, z + 45) == 0.0: at = Vector3(x, 0, z + 6); break
	if c[0] == "wreck": for id: int in battle.unit_ids(): if not battle.unit_flag(id, Battle.Flag.ALIVE) and battle.cards[id].cls != "infantry": at = battle.unit_pos(id)
	if c[0] == "fight": at = effects.last_shot
	camera.look_at_place(at, float(c[-2])); camera.yaw = float(c[-1])
