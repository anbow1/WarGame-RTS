extends SceneTree
## Every mission of a campaign on the real screens: begun, saved, loaded, lost, tried again, won, then the refit.
##   godot --headless --path godot --script res://tests/missions.gd -- saves=/tmp/empty/folder part=west|east [from=0 to=6]
## The end itself is written into the saved game (the rules' own tests play the missions out).
const KEY := "zelazna-kurtyna-save"
var g: Node3D
var bad := 0
var args := {}

func _initialize() -> void:
	for a in OS.get_cmdline_user_args(): var kv := a.split("=", true, 1); args[kv[0]] = kv[1] if kv.size() > 1 else ""
	Settings.edge = false; change_scene_to_file("res://main.tscn"); _run()

func check(what: String, ok: bool) -> bool:
	if not ok: print("FAIL  ", what); bad += 1
	return ok
func until(f: Callable, seconds := 25.0) -> bool:
	var end := Time.get_ticks_msec() + int(seconds * 1000)
	while Time.get_ticks_msec() < end:
		if f.call(): return true
		await process_frame
	return false
## The next scene, asked for by `what` as by a button of the battle.
func on(what: Dictionary) -> bool:
	var was := g.get_instance_id(); g.go_on(what)
	return await until(func() -> bool: g = current_scene if current_scene != null and current_scene.get_instance_id() != was else null; return g != null and g.get("rules") != null)
func fighting() -> bool: return await until(func() -> bool: return g.hud != null and g.battle.ready_to_draw() and g.battle.panel.get("mission") != null, 40)
func words(n: Node) -> String: return "\n".join(n.find_children("*", "Label", true, false).filter(func(l: Label) -> bool: return l.is_visible_in_tree()).map(func(l: Label) -> String: return l.text))

## Saves, writes the end into the file and goes on from it.
func ending(won: bool, title: String) -> bool:
	g.hud.ask_menu(); g.save(); if not check(title + ": saved", await until(func() -> bool: return is_instance_valid(g.hud._saved) and g.hud._saved.text.begins_with("Zapisano: "))): return false
	var file: String = args.saves + "/" + KEY + ".json"; var text := FileAccess.get_file_as_string(file); var side: int = g.side
	check(title + ": the save knows how it stands", text.contains('"winner":-1') and text.contains('"result":-1'))
	text = text.replace('"winner":-1', '"winner":%d' % (side if won else 1 - side)).replace('"result":-1', '"result":%d' % int(won))
	var time: float = g.battle.newest().time; var units := mine(); var f := FileAccess.open(file, FileAccess.WRITE); f.store_string(text); f.close()
	if not check(title + ": loaded", await on({"k": "load"}) and await fighting()): return false
	check(title + ": the same moment and units", absf(g.battle.newest().time - time) < 1.0 and mine() == units and g.start.loaded)
	return check(title + ": the account", await until(func() -> bool: return g.hud.asking() and words(g.hud).contains("Bitwa"), 15))
func mine() -> Array: var a: Array = g.battle.panel.own.map(func(u: Dictionary) -> int: return int(u.id)); a.sort(); return a

func _run() -> void:
	await until(func() -> bool: g = current_scene; return g != null and g.get("menu") != null and not g.menu.home.is_empty())
	var id: String = args.get("part", "west"); var missions: Array = g.menu.home[id].missions; var last := int(args.get("to", missions.size() - 1))
	for i in range(int(args.get("from", 0)), last + 1):
		var title: String = missions[i].title; var t := Time.get_ticks_msec(); var command := {"k": "mission", "id": missions[i].id, "faction": "pl", "difficulty": "normal", "campaign": false}
		if not check(title + ": begins", await on(command) and await fighting()): break
		var p: Dictionary = g.battle.panel; var m: Dictionary = p.mission
		# a mission in phases shows the name of the phase
		# the first text may count down, so it is read anew each time
		check(title + ": tasks", (m.title == title or m.title.begins_with("Faza 1")) and await until(func() -> bool: return g.hud._task.visible and words(g.hud._task).contains(g.battle.panel.mission.objectives[0].text), 3)); check(title + ": units", p.own.size() > 2 and g.start.weather == "storm" and g.weather.id == "storm")
		check(title + ": the panel is as tall as its text", g.hud._task.size.y < 420)
		check(title + ": the convoy", g.hud._convoy.visible == (m.convoy != null)); check(title + ": the camera is on its ground", await until(func() -> bool: return g.camera.area.grow(151).has_point(Vector2(g.camera.target.x, g.camera.target.z)), 3))
		if not await ending(false, title): break
		check(title + ": lost", words(g.hud).contains("Misja nieudana") and g.hud.find_children("*", "Button", true, false).any(func(b: Button) -> bool: return b.text == "Powtórz misję"))
		if not check(title + ": another try", await on(command.merged({"retry": true})) and await fighting()): break
		if not await ending(true, title): break
		check(title + ": won", not words(g.hud).contains("Misja nieudana")); print("ok    %s (%d s)" % [title, (Time.get_ticks_msec() - t) / 1000])
	print("ALL GOOD" if bad == 0 else "FAILED: %d" % bad); g.rules.stop(); quit(1 if bad else 0)
