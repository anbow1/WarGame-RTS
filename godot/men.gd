class_name Men extends Node3D
## Soldiers. What each man does comes from the rules' program (src/rts/render/squadMen.ts), here he is only
## drawn: all men of an army in one go, each reading his pose from a picture of all poses.

const FPS := 20.0
const SEEN := 1200.0
const MOST := 1024
const LAST := ["reload", "reload_2", "throw", "hit", "stand_to_crouch", "stand_to_kneel", "kneel_to_stand", "kneel_to_prone", "prone_to_kneel", "prone_to_crouch"]
const PEOPLE := {"inf_ru": "ru", "inf_pl": "pl", "inf_us": "us"}
## what is drawn: three men an army and their weapons, each close by and at some distance, and far away
const LAYERS := ["a", "b", "c", "rifle", "tube", "a1", "b1", "c1", "rifle1", "tube1", "a2", "b2", "c2"]
const KINDS := 3
const RIFLE := 3
const TUBE := 4
const MID := 5
const FAR := 10
## and this near every fold is drawn
const CLOSE := 45.0

class Army:
	var layers: Array[MultiMeshInstance3D] = []
	var numbers: Array[PackedFloat32Array] = []
	var count := PackedInt32Array()
	## per clip: first row, rows, 1 when it repeats
	var clips: Array[Vector3] = []

class Man:
	var clip := -1
	var row := 0.0
	var old := 0.0
	var fade := 0.0
	var size := 1.0
	## which of the army's men he looks like
	var kind := 0
	var tint := Color.WHITE

var battle: Battle
var land: Land
## farther than this men are drawn with a few triangles only
var full := 200.0
var armies: Array[Army] = []
var squads := {}
var _ally := ""

func build(west: String, clips: Array, ally := "") -> void:
	_ally = ally if (ally == "pl" or ally == "nato") and ally != west else ""
	armies = [_army("inf_us" if west == "nato" else "inf_pl", clips), _army("inf_ru", clips)]
	if _ally != "": armies.append(_army("inf_us" if _ally == "nato" else "inf_pl", clips))

func _army(file: String, clips: Array) -> Army:
	var a := Army.new(); var g: Node3D = (load("res://people/%s.glb" % PEOPLE[file]) as PackedScene).instantiate(); add_child(g)
	var sk: Skeleton3D = g.find_children("*", "Skeleton3D", true, false)[0]; var player: AnimationPlayer = g.find_children("*", "AnimationPlayer", true, false)[0]
	var parts := {}
	for q: MeshInstance3D in g.find_children("*", "MeshInstance3D", true, false): parts[String(q.name)] = q
	var skin: Skin = parts.a.skin; var bones := skin.get_bind_count(); var place := {}; var ids := PackedInt32Array()
	for b in bones: var n := _bone(skin, b, sk); place[n] = b; ids.append(sk.find_bone(n))
	# all poses: a row for every moment of every clip
	var rows := 0
	for n: String in clips:
		var once := n in LAST or n.begins_with("die"); var k := maxi(2, roundi(player.get_animation(n).length * FPS) + (1 if once else 0))
		a.clips.append(Vector3(rows, k, 0 if once else 1)); rows += k
	var px := PackedFloat32Array(); px.resize(rows * bones * 12); var o := 0; var to := Transform3D.IDENTITY; var up: Node = sk
	while up != g: to = (up as Node3D).transform * to; up = up.get_parent()
	for c in clips.size():
		player.play(clips[c]); var long := player.get_animation(clips[c]).length
		for f in int(a.clips[c].y):
			player.seek(minf(f / FPS, long), true)
			for b in bones:
				var t := to * sk.get_bone_global_pose(ids[b]) * skin.get_bind_pose(b)
				for r in 3: px[o] = t.basis.x[r]; px[o + 1] = t.basis.y[r]; px[o + 2] = t.basis.z[r]; px[o + 3] = t.origin[r]; o += 4
	var poses := ImageTexture.create_from_image(Image.create_from_data(bones * 3, rows, false, Image.FORMAT_RGBAF, px.to_byte_array()))
	var from: BaseMaterial3D = parts.a.mesh.surface_get_material(0); var m := ShaderMaterial.new(); m.shader = load("res://soldier.gdshader")
	m.set_shader_parameter("picture", from.albedo_texture); m.set_shader_parameter("relief", from.normal_texture); m.set_shader_parameter("poses", poses)
	for l in LAYERS.size():
		var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.use_custom_data = true
		mm.mesh = _plain(parts[LAYERS[l]], sk, place, m); mm.instance_count = MOST; mm.visible_instance_count = 0
		var i := MultiMeshInstance3D.new(); i.multimesh = mm; i.custom_aabb = AABB(Vector3(-5000, -100, -5000), Vector3(10000, 600, 10000)); i.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
		if l >= FAR: i.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(i); a.layers.append(i); a.count.append(0); var room := PackedFloat32Array(); room.resize(MOST * 20); a.numbers.append(room)
	g.queue_free(); return a

func _bone(skin: Skin, b: int, sk: Skeleton3D) -> String:
	var n := String(skin.get_bind_name(b)); return n if n != "" else sk.get_bone_name(skin.get_bind_bone(b))

# The mesh with its bones as plain numbers for the shader, counted as the main mesh counts them.
func _plain(q: MeshInstance3D, sk: Skeleton3D, place: Dictionary, m: Material) -> ArrayMesh:
	var a := q.mesh.surface_get_arrays(0); var bones := PackedFloat32Array(); var out := ArrayMesh.new(); var to := PackedFloat32Array()
	for b in q.skin.get_bind_count(): to.append(place[_bone(q.skin, b, sk)])
	for b: int in a[Mesh.ARRAY_BONES]: bones.append(to[b])
	var weights := PackedFloat32Array()
	for w: float in a[Mesh.ARRAY_WEIGHTS]: weights.append(w)
	a[Mesh.ARRAY_BONES] = null; a[Mesh.ARRAY_WEIGHTS] = null; a[Mesh.ARRAY_CUSTOM0] = bones; a[Mesh.ARRAY_CUSTOM1] = weights
	out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, a, [], {}, (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) | (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT))
	out.surface_set_material(0, m); return out

func _man(id: int, i: int) -> Man:
	var m := Man.new(); var h := fposmod(id * 0.618 + i * 0.382, 1.0); var g := fposmod(id * 0.271 + i * 0.754, 1.0)
	m.size = 0.96 + h * 0.08; m.kind = (id * 2 + i) % KINDS
	# sun, dust and mud have worked on every uniform differently
	var light := 0.84 + g * 0.3; m.tint = Color(light * (0.97 + h * 0.07), light, light * (1.04 - h * 0.12)); return m

func update(dt: float, eye: Camera3D) -> void:
	for a in armies: a.count.fill(0)
	var sides := eye.get_frustum(); var from := eye.global_position
	for id: int in battle.squad_ids():
		if not battle.cards.has(id): continue
		var p := battle.unit_pos(id); var d := from.distance_to(p)
		if d > SEEN: continue
		var inside := true
		for s: Plane in sides: if s.distance_to(p) > 40.0: inside = false; break
		if inside: _squad(id, p, 0 if d < minf(CLOSE, full) else (MID if d < full else FAR), dt * battle.speed)
	for a in armies:
		for l in LAYERS.size():
			var mm := a.layers[l].multimesh; a.layers[l].visible = a.count[l] > 0; mm.visible_instance_count = a.count[l]
			if a.count[l] > 0: mm.buffer = a.numbers[l]
	for id: int in squads.keys(): if not battle.has_unit(id): squads.erase(id)

func _squad(id: int, p: Vector3, level: int, dt: float) -> void:
	var card: Dictionary = battle.cards[id]
	var a: Army = armies[2] if _ally != "" and armies.size() > 2 and int(card.side) == 0 and String(card.get("army", "")) == _ally else armies[int(card.side)]
	var view := battle.squad(id)
	var now: PackedFloat32Array = view[0]; var o: int = view[1]; var was: PackedFloat32Array = view[2]; var w: int = view[3]; var k: float = view[4]
	if not squads.has(id): squads[id] = []
	var men: Array = squads[id]; var ground := land.height(p.x, p.z); var lift := p.y - ground if p.y > ground + 0.8 else 0.0
	for i in int(now[o + 1]):
		if men.size() <= i: men.append(_man(id, i))
		var j := o + 2 + i * Battle.MAN; var clip := int(now[j + 3])
		if clip < 0: continue
		var x := now[j]; var z := now[j + 1]; var yaw := now[j + 2]; var t := now[j + 4]
		if w >= 0:
			var q := w + 2 + i * Battle.MAN
			if was[q + 3] >= 0.0:
				x = lerpf(was[q], x, k); z = lerpf(was[q + 1], z, k); yaw = lerp_angle(was[q + 2], yaw, k)
				if int(was[q + 3]) == clip and was[q + 4] <= t: t = lerpf(was[q + 4], t, k)
		var m: Man = men[i]; var c := a.clips[clip]; var f := t * FPS; var next: float
		if clip != m.clip:
			if m.clip >= 0: m.old = roundf(m.row); m.fade = 1.0
			m.clip = clip
		if c.z > 0.5: f = fmod(f, c.y); next = c.x + fmod(floorf(f) + 1.0, c.y)
		else: f = minf(f, c.y - 1.0); next = c.x + minf(floorf(f) + 1.0, c.y - 1.0)
		m.row = c.x + f; m.fade = maxf(0.0, m.fade - dt * 5.0)
		x += p.x; z += p.z
		var cs := cos(yaw) * m.size; var sn := sin(yaw) * m.size; var y := land.height(x, z) + lift
		# the man, and close by what he carries
		for l: int in ([level + m.kind] if level == FAR else [level + m.kind, level + (TUBE if i == 1 and card.launcher else RIFLE)]):
			var n: int = a.count[l]
			if n >= MOST: continue
			a.count[l] = n + 1; var b := n * 20; var out := a.numbers[l]; a.numbers[l] = PackedFloat32Array() # else writing would copy it all
			out[b] = cs; out[b + 1] = 0.0; out[b + 2] = sn; out[b + 3] = x
			out[b + 4] = 0.0; out[b + 5] = m.size; out[b + 6] = 0.0; out[b + 7] = y
			out[b + 8] = -sn; out[b + 9] = 0.0; out[b + 10] = cs; out[b + 11] = z
			out[b + 12] = m.tint.r; out[b + 13] = m.tint.g; out[b + 14] = m.tint.b; out[b + 15] = 1.0
			out[b + 16] = m.row; out[b + 17] = next; out[b + 18] = m.old; out[b + 19] = m.fade
			a.numbers[l] = out
