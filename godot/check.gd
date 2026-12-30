class_name Check extends Node
## The finished program tries itself: ZelaznaKurtyna -- check saves=folder [out=result.txt] [picture=picture.png]
## Starts a mission, orders a unit, saves, goes back, loads, and quits with 0 when all of it worked.
## Stays while the scenes change. Used on GitHub on both systems (.github/workflows/godot.yml).

var args := {}
var _bad := 0
var _said := PackedStringArray()

func _ready() -> void: _run()

func _say(what: String, ok: bool) -> bool:
	_said.append(("ok    " if ok else "FAIL  ") + what); print(_said[-1])
	if not ok: _bad += 1
	return ok
func _until(f: Callable, seconds: float) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await get_tree().process_frame
	return false
func _game() -> Node: var g := get_tree().current_scene; return g if g != null and g.get("rules") != null else null
func _fighting() -> bool:
	return await _until(func() -> bool: var g := _game(); return g != null and g.hud != null and g.battle.ready_to_draw() and not g.battle.panel.is_empty(), 180)

func _run() -> void:
	_said.append("%s, %s, %s" % [OS.get_name(), RenderingServer.get_video_adapter_name(), ProjectSettings.globalize_path("user://")])
	await _try()
	_said.append("ALL GOOD" if _bad == 0 else "FAILED: %d" % _bad); print(_said[-1])
	if args.has("out"): var f := FileAccess.open(args.out, FileAccess.WRITE); f.store_string("\n".join(_said) + "\n"); f.close()
	var g := _game()
	if g: g.rules.stop()
	get_tree().quit(1 if _bad else 0)

func _try() -> void:
	if not _say("the rules program answers", await _until(func() -> bool: var g := _game(); return g != null and g.menu != null and not g.menu.home.is_empty(), 60)): return
	var g := _game(); g.menu.chosen.emit({"k": "mission", "id": "m1-lipnik", "faction": "pl", "difficulty": "normal", "campaign": false})
	if not _say("a mission begins", await _fighting()): return
	g = _game(); var id := -1
	for u: Dictionary in g.battle.panel.own: if u.on and g.battle.cards[int(u.id)].cls == "tank": id = int(u.id)
	if not _say("there is a tank", id >= 0): return
	var from: Vector3 = g.battle.unit_pos(id); g.rules.send({"k": "speed", "v": 4.0}); g.rules.send({"k": "point", "mode": "attackMove", "ids": [id], "unit": -1, "o": [from.x + 150, 900, from.z + 150], "d": [0, -1, 0], "fast": true})
	_say("it goes where it is told", await _until(func() -> bool: return g.battle.unit_pos(id).distance_to(from) > 40, 60))
	if args.has("picture"):
		g.camera.look_at_place(g.battle.unit_pos(id), 60.0); g.camera.tilt = -0.3
		for i in 4: await get_tree().process_frame
		await RenderingServer.frame_post_draw; _say("a picture", get_viewport().get_texture().get_image().save_png(args.picture) == OK)
	g.hud.ask_menu(); g.save(); if not _say("it is saved", await _until(func() -> bool: return is_instance_valid(g.hud._saved) and g.hud._saved.text.begins_with("Zapisano"), 20)): return
	var time: float = g.battle.newest().time; var was := g.get_instance_id(); var asked := Time.get_ticks_msec(); g.go_on({"k": "load"})
	await _until(func() -> bool: return _game() != null and _game().get_instance_id() != was, 30)
	if not _say("and loaded", await _fighting()): return
	# a slow computer has played on for some seconds before it is looked at
	g = _game(); var later: float = g.battle.newest().time - time; _say("at the same moment", later > -2.0 and later < 2.0 + (Time.get_ticks_msec() - asked) * 0.004 and g.start.loaded)
