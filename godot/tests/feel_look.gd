extends "res://tests/crew_look.gd"
## Pictures of what a crew feels: drops and earth on the glass, a fast turn, and the wind under a low helicopter.
##   godot --path godot --script res://tests/feel_look.gd -- start=pl,ru,42,meeting,rain nobases what=glass|wash out=folder [river=]

func _run() -> void:
	await until(func() -> bool: return g.battle.ready_to_draw() and g.camera != null, 60)
	for i in 5: await process_frame
	RenderingServer.render_loop_enabled = false; var c: Crew = g.crew; g.crew.sight.help = false
	if g._args.what == "heat":
		# the thermal sight: a tank platoon's sight on its own neighbours, then the enemy when there is one
		var from_air: bool = g._args.has("heli"); var kind := "heli" if from_air else "tank"
		if g._args.has("men"): g.rules.send({"k": "unload", "ids": g.battle.unit_ids().filter(g.hand.mine)}); await wait(14.0)
		if from_air: g.rules.send({"k": "unload", "ids": g.battle.unit_ids().filter(g.hand.mine)}); g.rules.send({"k": "buy", "pkg": "p-heli"}); g.rules.send({"k": "speed", "v": 4.0}); await until(func() -> bool: return pair("heli")[0] >= 0, 60); g.rules.send({"k": "speed", "v": 1.0})
		await wait(1.0); var id: int = pair(kind)[0]; g.hand.choose([id]); await wait(0.5); g.hand.order("take"); await until(func() -> bool: return c.on, 5); await wait(1.0)
		var b: Battle = g.battle; var near := -1
		for q: int in b.unit_ids(): if q != id and b.cards.has(q) and b.unit_flag(q, Battle.Flag.ALIVE) and b.is_mine(q, g.side) and (not g._args.has("men") or b.cards[q].cls == "infantry") and (near < 0 or b.unit_pos(q).distance_to(c._place) < b.unit_pos(near).distance_to(c._place)): near = q
		aim(near); press(KEY_T); press(KEY_T, false); await wait(2.0); aim(near); await photo("heat-white" + ("men" if g._args.has("men") else kind))
		if from_air: c.zoom(2); await wait(1.0); aim(near); await photo("heat-near"); press(KEY_T); press(KEY_T); await photo("heat-eye"); g.rules.stop(); quit(); return
		press(KEY_T); press(KEY_T, false); await photo("heat-black"); press(KEY_T); press(KEY_T, false); await photo("heat-none")
	elif g._args.what == "glass":
		await wait(1.0); var id: int = pair("tank")[0]; g.hand.choose([id]); await wait(0.5); g.hand.order("take"); await until(func() -> bool: return c.on, 5)
		await wait(6.0); await photo("glass-behind"); c.zoom(1); await wait(1.0); await photo("glass-sight"); c.zoom(0); await wait(0.3)
		c.feel.struck(4.0, 6.0, true); c.feel.blow = 0.0; await wait(0.2); await photo("glass-earth")
	else:
		g.rules.send({"k": "buy", "pkg": "p-heli"}); g.rules.send({"k": "speed", "v": 4.0})
		await until(func() -> bool: return pair("heli")[0] >= 0, 60); g.rules.send({"k": "speed", "v": 1.0}); g.hand.choose([pair("heli")[0]]); await wait(0.5); g.hand.order("take"); await until(func() -> bool: return c.on, 5)
		await wait(1.0)
		if g._args.has("river"):
			# to the water by the shortest way
			var best := Vector3(1e6, 0, 1e6); var p: Vector3 = c._place
			for k in 381 * 381:
				var x := -3800.0 + 20.0 * (k % 381); var z := -3800.0 + 20.0 * int(k / 381.0); var q := Vector3(x, 0, z)
				if g.land.height(x, z) < g.land.water_level() - 0.5 and q.distance_to(p) < best.distance_to(p): best = q
			# put there by hand in the stopped battle: on the way it would be shot down
			g.rules.send({"k": "pause", "on": true}); await until(func() -> bool: return g.battle.speed == 0.0, 20)
			for i in 3: await process_frame
			g.rules.set_process(false) # no newer news of its place
			for s: Battle.Shot in [g.battle._a, g.battle._b]:
				var n := int(s.units[c.id]); s.data[n + 1] = best.x; s.data[n + 2] = g.land.water_level() + 5.0; s.data[n + 3] = best.z
			for i in 3: await process_frame
		if g._args.has("river"): c.pitch = -0.22
		else: press(KEY_CTRL); await until(func() -> bool: return c._place.y - maxf(g.land.height(c._place.x, c._place.z), g.land.water_level()) < 8.0, 40); await wait(3.0); c.pitch = -0.22; await wait(0.3)
		# without a graphics card there are few frames: three seconds of the wind are worked out here
		var r: Vehicles.Ride = g.units.vehicles.rides[c.id]; r.spin = 1.0; var at := c._place; at.y = maxf(g.land.height(at.x, at.z), g.land.water_level())
		g.rules.send({"k": "pause", "on": true}); await until(func() -> bool: return g.battle.speed == 0.0, 20)
		for i in 3: await process_frame
		for i in 90: r.dust += 0.033; g.effects.downwash(at, Effects.blowing(c._place.y - at.y), r); g.effects.update(0.033)
		var name_ := "wash" + ("-river" if g._args.has("river") else ""); print("height ", c._place.y - at.y, " wash ", g.units.vehicles.wash); await photo(name_); press(KEY_CTRL, false)
		c.leave(); await until(func() -> bool: return not c.on, 10); g.camera.look_at_place(at, 42.0); g.camera.yaw = c.yaw + 2.2; g.camera.tilt = 0.32; await photo(name_ + "-side")
	g.rules.stop(); quit()
