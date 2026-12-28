extends SceneTree
## A firing range: every kind of event next to the others on flat ground, drawn at several moments:
##   godot --path godot --script res://tests/range.gd -- out.png [heavy|shots|marks]

class Flat extends Land:
	func height(_x: float, _z: float) -> float: return 2.0
	func road_kind(_x: float, _z: float) -> int: return 0
class Empty extends Village:
	func blast(_x: float, _z: float, _r: float) -> void: pass
	func collapse(_e: Dictionary) -> void: pass
	func bridge_state(_i: int, _s: String) -> void: pass
class Lawn extends Grass:
	func show_trodden(_p: Texture2DArray) -> void: pass

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var args := OS.get_cmdline_user_args(); var what: String = args[1] if args.size() > 1 else "heavy"
	var s := DirectionalLight3D.new(); root.add_child(s); s.look_at_from_position(Vector3(-0.52, 0.62, 0.38), Vector3.ZERO); s.light_energy = 2.4; s.light_color = Color(1.0, 0.93, 0.82); s.shadow_enabled = true; s.directional_shadow_max_distance = 300
	var e := WorldEnvironment.new(); e.environment = Environment.new(); e.environment.background_mode = Environment.BG_COLOR; e.environment.background_color = Color(0.45, 0.55, 0.7); e.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; e.environment.ambient_light_color = Color(0.7, 0.8, 1.0); e.environment.ambient_light_energy = 0.5; e.environment.tonemap_mode = Environment.TONE_MAPPER_ACES; e.environment.tonemap_exposure = 0.75; e.environment.glow_enabled = true; e.environment.glow_intensity = 0.55; e.environment.glow_bloom = 0.03; e.environment.glow_hdr_threshold = 1.3; root.add_child(e)
	var im := Image.create_empty(1025, 1025, false, Image.FORMAT_RF); im.fill(Color(2, 0, 0))
	var land := Flat.new(); land.height_picture = ImageTexture.create_from_image(im); land.village = Empty.new(); land.grass = Lawn.new()
	var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(3000, 3000); f.position.y = 2; var g := StandardMaterial3D.new(); g.albedo_color = Color(0.16, 0.2, 0.08); g.albedo_texture = load("res://ground/meadow_col.jpg"); g.albedo_color = Color(0.8, 0.8, 0.7); g.uv1_scale = Vector3(500, 500, 1); f.material_override = g; root.add_child(f)
	var battle := Battle.new(); var d := PackedFloat32Array([0, 0, -1, 1, 0, 0, 0, 0, 0]); battle.add_state(d); battle.advance(0.01)
	var units := Units.new(); units.battle = battle; var fx := Effects.new(); fx.battle = battle; fx.land = land; fx.units = units
	var marks := Marks.new(); marks.land = land; marks.battle = battle; root.add_child(marks); marks.build(); fx.marks = marks; root.add_child(fx)
	var cam := Camera3D.new(); cam.fov = 42; cam.far = 5000; root.add_child(cam); cam.current = true; fx.eye = Vector3(0, 60, 100)
	var list: Array = []; var moments := [0.12, 0.7, 3.0, 12.0]
	match what:
		"heavy":
			cam.look_at_from_position(Vector3(0, 45, 120), Vector3(0, 8, 0))
			for i in 5: list.append({"t": "impact", "x": -80.0 + i * 24, "y": 2.0, "z": 20.0, "size": [0.6, 1.0, 1.6, 3.0, 6.0][i], "water": false})
			list.append({"t": "impact", "x": 45.0, "y": 2.0, "z": 25.0, "size": 2.0, "water": true}); list.append({"t": "bomb", "x": 90.0, "y": 2.0, "z": -40.0})
			battle.cards = {1: {"cls": "tank"}, 2: {"cls": "tank"}}
			list.append({"t": "death", "unitId": 1, "x": -70.0, "y": 0, "z": -40.0, "catastrophic": true}); list.append({"t": "death", "unitId": 2, "x": -30.0, "y": 0, "z": -40.0, "catastrophic": false})
			list.append({"t": "cloud", "x": 20.0, "y": 2.0, "z": -50.0, "r": 18.0, "life": 40.0, "bloom": 4.0})
		"shots":
			cam.look_at_from_position(Vector3(0, 14, 34), Vector3(0, 3, 0)); moments = [0.03, 0.12, 0.6, 2.0]
			battle.cards = {1: {"cls": "tank"}, 3: {"cls": "infantry"}}
			for i in 8: list.append({"t": "shot", "kind": ["gun", "howitzer", "mlrs", "mortar", "autocannon", "smallarms", "atgm", "sam"][i], "unitId": 1, "side": 0, "x": -21.0 + i * 6, "y": 4.0, "z": 0.0})
			list.append({"t": "hit", "x": -12.0, "y": 4.0, "z": 12.0, "pen": true}); list.append({"t": "hit", "x": -4.0, "y": 4.0, "z": 12.0, "pen": false}); list.append({"t": "aps", "x": 4.0, "y": 4.0, "z": 12.0, "unitId": 1}); list.append({"t": "smoke", "x": 14.0, "y": 2.0, "z": -14.0, "big": true})
			for i in 6: list.append({"t": "tracer", "x": -20.0, "y": 4.0, "z": 8.0 - i, "tx": 300.0, "ty": 6.0, "tz": -30.0, "delay": i * 0.02, "side": i % 2})
		"marks":
			cam.look_at_from_position(Vector3(0, 9, 22), Vector3(0, 1, 2)); moments = [30.0]
			marks.crater(Vector3(-9, 2, 6), 8.0); marks.crater(Vector3(1, 2, 9), 4.5); marks.crater(Vector3(6, 2, -6), 14.0); marks.scorch(Vector3(-10, 2, -8), 11.0)
			for k in 2:
				for i in 24:
					var a := i * 0.07; var p := Vector2(12 - i * 2.0 * cos(a * 0.4), 14 - i * 2.4 * sin(a * 0.4) - k * 8.0)
					marks.tracks.put(Transform3D(Basis(Vector3.UP, atan2(-2.0, -a * 1.6)) * Basis.from_scale(Vector3(3.6, 1, 2.92)), Vector3(p.x, 0, p.y)), Color(0.17 if k == 0 else 0.12, 1 - k, 0.8, 2.8))
	for q: Dictionary in list: fx.event(q)
	var sheet: Image = null; var t := 0.0; var n := 0
	for m: float in moments:
		while t < m: var step := minf(0.03, m - t); fx.update(step); t += step
		for i in 2: await process_frame
		await RenderingServer.frame_post_draw
		var shot := root.get_texture().get_image(); shot.convert(Image.FORMAT_RGB8)
		if sheet == null: sheet = Image.create_empty(shot.get_width() * mini(2, moments.size()), shot.get_height() * ceili(moments.size() / 2.0), false, Image.FORMAT_RGB8)
		sheet.blit_rect(shot, Rect2i(Vector2i.ZERO, shot.get_size()), Vector2i((n % 2) * shot.get_width(), n / 2 * shot.get_height())); n += 1
	if sheet.get_width() > 2000: sheet.resize(sheet.get_width() / 2, sheet.get_height() / 2, Image.INTERPOLATE_LANCZOS)
	sheet.save_png(args[0]); quit()
