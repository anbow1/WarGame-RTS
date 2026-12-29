extends SceneTree
## Every kind of event of the rules must be seen or heard:
##   godot --headless --path godot --script res://tests/events.gd -- start=pl,ru,42
## The kinds are read from the TypeScript sources, so a new one that is forgotten here fails the test.
var g: Node3D
var bad := 0

func _initialize() -> void: g = (load("res://main.tscn") as PackedScene).instantiate(); root.add_child(g); _run()

func check(what: String, ok: bool) -> void:
	print(("ok    " if ok else "FAIL  ") + what)
	if not ok: bad += 1

func kinds(path: String, from: String, to: String, pattern: String) -> Array:
	var t := FileAccess.get_file_as_string(ProjectSettings.globalize_path("res://").path_join("../" + path)); var a := t.find(from); t = t.substr(a, t.find(to, a) - a)
	return RegEx.create_from_string(pattern).search_all(t).map(func(m: RegExMatch) -> String: return m.get_string(1))

func count(d: Dictionary) -> int: return d.values().reduce(func(a: int, b: int) -> int: return a + b, 0)

func _run() -> void:
	var end := Time.get_ticks_msec() + 30000
	while not (g.battle.ready_to_draw() and g.camera != null) and Time.get_ticks_msec() < end: await process_frame
	for i in 10: await process_frame
	var fx: Effects = g.effects; var snd: Sounds = g.sounds; var marks: Marks = g.traces; var battle: Battle = g.battle
	var id: int = battle.unit_ids().filter(func(q: int) -> bool: return battle.cards[q].cls == "tank")[0]; var man: int = battle.unit_ids().filter(func(q: int) -> bool: return battle.cards[q].cls == "infantry")[0]
	var at := battle.unit_pos(id) + Vector3(40, 0, 0); at.y = g.land.height(at.x, at.z); g.camera.look_at_place(at, 120.0)
	for i in 3: await process_frame
	var base := {"x": at.x, "y": at.y, "z": at.z}; var boom := [["blast", 1.0, 1.0]]
	var all := {
		"tracer": {"tx": at.x + 300, "ty": at.y, "tz": at.z, "delay": 0.0, "side": 1},
		"hit": {"pen": true, "cues": [["clang", 1.0, 1.0]]}, "impact": {"size": 2.0, "water": false, "cues": [["shell", 1.0, 1.0]]}, "bomb": {"cues": [["bomb", 1.0, 1.0]]},
		"smoke": {"big": true, "cues": [["mortar", 0.8, 1.5]]}, "aps": {"unitId": id, "cues": boom}, "incoming": {"size": 3.0}, "death": {"unitId": id, "catastrophic": true, "cues": [["wreck", 1.0, 1.0]]},
		"depotDestroyed": {"depotId": "x", "kind": "fuel", "cues": [["wreck", 1.0, 1.0]]}, "bridgeDamaged": {"index": 0}, "bridgeDestroyed": {"index": 0, "cues": [["collapse", 1.0, 1.0]]},
		"message": {"side": 0, "text": "próba"}, "houseDown": {"index": 0, "height": 8.0, "pieces": [], "cues": [["collapse", 1.0, 1.0]]}, "houseHurt": {"index": 1, "hp": 0.4, "hits": [[0.0, 4.0, 0.0, 1.2]]}, "cloud": {"r": 20.0, "life": 40.0, "bloom": 4.0}, "flare": {"life": 30.0, "height": 300.0, "sink": 3.0},
		"jet": {"cues": [["jet", 1.0, 1.0]]}, "radio": {"text": "Melduję kontakt", "speech": "", "clips": ["us_engaging1"]},
	}
	var told := kinds("src/rts/sim/sim.ts", "export type SimEvent", ";\n\n", "\\{ t: '(\\w+)'") + kinds("src/rts/most/protocol.ts", "ToldEvent", "interface", "\\{ t: '(\\w+)'") + ["houseDown"]
	check("the kinds of events are found (%d)" % told.size(), told.size() >= 18)
	for t: String in told:
		if t == "shot": continue
		# its men stop being drawn as fighters: that is in the state of the unit
		if t == "surrender": continue
		if not all.has(t): check("a sample of " + t, false); continue
		await _try(t, all[t].merged(base).merged({"t": t}), fx, snd)
	for k: String in kinds("src/rts/config.ts", "export type WeaponKind", ";", "'(\\w+)'"):
		await _try("shot of " + k, {"t": "shot", "kind": k, "unitId": man if k == "smallarms" else id, "side": 0, "cues": [["gun", 1.0, 1.0]]}.merged(base), fx, snd)
	var before := marks.craters.next; marks.crater(at, 8.0); check("a crater stays on the ground", marks.craters.next != before)
	await create_timer(4.5).timeout
	check("recordings were really started", snd._coming.is_empty() and snd._pool.any(func(a: AudioStreamPlayer3D) -> bool: return a.stream != null))
	check("the steady sounds are told by the rules", not snd.mix.is_empty()); print("steady: ", snd._loops.keys())
	# the net may be busy with a report just then: ask again
	var said := false
	for i in 4:
		snd._ack_at = -10.0; snd._radio_free = 0.0; g.rules.send({"k": "point", "mode": "attackMove", "ids": [id], "unit": -1, "o": [at.x + 100, 900, at.z], "d": [0, -1, 0], "fast": true}); await create_timer(0.6).timeout
		if snd._ack_at > 0.0: said = true; break
	check("a unit answers an order on the radio", said and int(snd.played.get("radio", 0)) > 0)
	print("ALL GOOD" if bad == 0 else "%d BAD" % bad); g._quit()

func _try(name: String, e: Dictionary, fx: Effects, snd: Sounds) -> void:
	snd._radio_free = 0.0; snd._last.clear()
	var puffs := fx.smoke._next + fx.fire._next; var heard := count(snd.played); var news: int = g.hud._news.get_child_count(); var waiting := fx.screens.size() + fx.flares.size()
	g._events([e]); var seen: bool = fx.smoke._next + fx.fire._next != puffs or fx.screens.size() + fx.flares.size() > waiting or g.hud._news.get_child_count() > news; var sounds := count(snd.played) > heard
	check("%s is %s" % [name, "seen and heard" if seen and sounds else ("seen" if seen else ("heard" if sounds else "neither seen nor heard"))], (seen or sounds) and (sounds or not (e.has("cues") or e.t in ["incoming", "radio"])))
	await process_frame
