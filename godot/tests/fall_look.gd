extends SceneTree
## Houses under fire on flat ground, drawn at several moments:
##   godot --path godot --script res://tests/fall_look.gd -- houses=falls.json out=fall.png names=pl_brick_01+down_07 [what=fall|wound] [moments=0.1+0.6+1.2+3+8] [size=1.6] [spare=1: the last one is left alone]
## falls.json: house, rubble and height of each model as the rules give them, set on a field at the height of 2 m.

class Flat extends Land:
	func height(_x: float, _z: float) -> float: return 2.0
	func road_kind(_x: float, _z: float) -> int: return 0
class Lawn extends Grass:
	func show_trodden(_p: Texture2DArray) -> void: pass

func _initialize() -> void: _go.call_deferred()

func _go() -> void:
	var args := {}
	for a in OS.get_cmdline_user_args(): args[a.get_slice("=", 0)] = a.get_slice("=", 1)
	seed(5)
	var s := DirectionalLight3D.new(); root.add_child(s); s.look_at_from_position(Vector3(-0.52, 0.62, 0.38), Vector3.ZERO); s.light_energy = 2.4; s.light_color = Color(1.0, 0.93, 0.82); s.shadow_enabled = true; s.directional_shadow_max_distance = 200
	var e := WorldEnvironment.new(); var v := Environment.new(); e.environment = v; v.background_mode = Environment.BG_COLOR; v.background_color = Color(0.45, 0.55, 0.7); v.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR; v.ambient_light_color = Color(0.6, 0.7, 0.85); v.ambient_light_energy = 0.7; v.tonemap_mode = Environment.TONE_MAPPER_AGX; v.glow_enabled = true; root.add_child(e)
	var im := Image.create_empty(1025, 1025, false, Image.FORMAT_RF); im.fill(Color(2, 0, 0))
	var all: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(args.houses)); var names := String(args.names).split("+"); var gap := float(args.get("gap", "30"))
	var land := Flat.new(); land.height_picture = ImageTexture.create_from_image(im); land.grass = Lawn.new(); land.info = {"houses": [], "bridges": []}; var ups: Array = []
	for i in names.size():
		var h: Dictionary = all[names[i]].duplicate(true); var dx := (i - (names.size() - 1) * 0.5) * gap; h.house[0] = i; h.house[1] += dx
		for p: Array in h.pieces: p[1] += dx
		land.info.houses.append(h.house); ups.append([h, dx])
	var village := Village.new(); land.village = village; root.add_child(village); village.build(land, PackedFloat32Array(), [])
	var f := MeshInstance3D.new(); f.mesh = PlaneMesh.new(); f.mesh.size = Vector2(3000, 3000); f.position.y = 2; var g := StandardMaterial3D.new(); g.albedo_color = Color(0.5, 0.52, 0.4); g.albedo_texture = load("res://ground/meadow_col.jpg"); g.uv1_scale = Vector3(500, 500, 1); f.mesh.material = g; root.add_child(f)
	var battle := Battle.new(); battle.add_state(PackedFloat32Array([0, 0, -1, 1, 0, 0, 0, 0, 0])); battle.advance(0.01)
	var units := Units.new(); units.battle = battle; var fx := Effects.new(); fx.battle = battle; fx.land = land; fx.units = units; village.damage.effects = fx
	var marks := Marks.new(); marks.land = land; marks.battle = battle; root.add_child(marks); marks.build(); fx.marks = marks; root.add_child(fx)
	var cam := Camera3D.new(); cam.fov = 40; cam.far = 3000; root.add_child(cam); cam.current = true; var far := float(args.get("far", "46")); cam.look_at_from_position(Vector3(far * 0.25, 2 + far * 0.3, far), Vector3(0, 5, 0)); fx.eye = cam.position
	var size := float(args.get("size", "1.6")); var moments: PackedStringArray = String(args.get("moments", "0.1+0.6+1.2+3+8+20")).split("+")
	if args.has("spare"): ups.pop_back()
	for u: Array in ups:
		var h: Dictionary = u[0]; var at := Vector3(u[1], 2, 0); var i: int = h.house[0]
		if args.get("what", "fall") == "fall":
			# the fatal shell comes from the camera's side
			fx.event({"t": "impact", "x": at.x, "y": 4.0, "z": at.z, "size": 3.0, "water": false})
			fx.event({"t": "houseDown", "index": i, "x": at.x, "y": 2.0, "z": at.z, "height": h.height, "pieces": h.pieces, "hit": [at.x + 1.5, 5.0, float(h.d) * 0.5, size]})
		else:
			var hits := [[at.x - 1.5, 4.2, 12.0, size], [at.x + 2.5, 6.0, 12.0, 0.9]]
			for q: Array in hits: fx.event({"t": "impact", "x": q[0], "y": q[1], "z": float(h.d) * 0.5, "size": q[3], "water": false})
			fx.event({"t": "houseHurt", "index": i, "hp": float(args.get("hp", "0.5")), "hits": hits, "x": at.x, "y": 2.0, "z": at.z})
	var sheet: Image = null; var t := 0.0; var n := 0; var wide := 3
	for m in moments:
		var until := float(m)
		while t < until - 0.0001: var step := minf(0.03, until - t); fx.update(step); t += step
		for i in 2: await process_frame
		await RenderingServer.frame_post_draw
		var shot := root.get_texture().get_image(); shot.convert(Image.FORMAT_RGB8)
		if sheet == null: sheet = Image.create_empty(shot.get_width() * mini(wide, moments.size()), shot.get_height() * ceili(moments.size() / float(wide)), false, Image.FORMAT_RGB8)
		sheet.blit_rect(shot, Rect2i(Vector2i.ZERO, shot.get_size()), Vector2i((n % wide) * shot.get_width(), n / wide * shot.get_height())); n += 1
	sheet.save_png(args.out); print("chunks left ", village.damage.falls.size(), " shards ", village.damage._flying); quit()
