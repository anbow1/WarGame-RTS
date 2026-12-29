class_name RtsCamera extends Camera3D
## Looks at a point on the ground: WSAD, arrows or the screen edge move it, the wheel zooms towards
## the cursor, Q/E and dragging with the right button (nothing selected) turn and tilt it, the middle button drags the map.

const NEAR := 14.0
const FAR := 6500.0
const EDGE := 6.0

var land: Land
var target := Vector3.ZERO
var distance := 900.0
var yaw := 0.0
## how much lower (-) or higher (+) it looks than usual (rad)
var tilt := 0.0
var edge_scroll := true
## the ground of a mission: the view stays within 150 m of it; empty on the whole map
var area := Rect2()
var _goal := 900.0
## the ground point that stays under the cursor while zooming
var _hold := Vector3.INF
var _mouse := Vector2.ZERO

func _ready() -> void:
	fov = 42.0; near = 0.6; far = 14000.0

func look_at_place(p: Vector3, d := -1.0) -> void:
	target = p
	if d > 0: distance = d; _goal = d
	_hold = Vector3.INF

func zoom(factor: float, at: Vector2) -> void:
	_goal = clampf(_goal * factor, NEAR, FAR)
	var p: Variant = ground_under(at)
	_hold = p if p != null else Vector3.INF
	_mouse = at

func turn(by: float) -> void: yaw += by
func lean(by: float) -> void: tilt = clampf(tilt + by, -0.5, 0.5)

## Moves the map so that what was under `from` lies under `to`.
func drag(from: Vector2, to: Vector2) -> void:
	var a: Variant = ground_under(from); var b: Variant = ground_under(to)
	if a != null and b != null: target += (a as Vector3 - b as Vector3).limit_length(distance)

## Ground under a point of the screen, or null for the sky.
func ground_under(at: Vector2) -> Variant: return land.ray(project_ray_origin(at), project_ray_normal(at))

func update(dt: float, keys: bool) -> void:
	var move := Vector2.ZERO
	if keys:
		move.x = float(Input.is_physical_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT)) - float(Input.is_physical_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT))
		move.y = float(Input.is_physical_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN)) - float(Input.is_physical_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP))
		yaw += (float(Input.is_physical_key_pressed(KEY_E)) - float(Input.is_physical_key_pressed(KEY_Q))) * dt * 1.5
		if edge_scroll and get_window().has_focus():
			var m := get_viewport().get_mouse_position(); var s := get_viewport().get_visible_rect().size
			if Rect2(Vector2.ZERO, s).has_point(m):
				move.x += float(m.x > s.x - EDGE) - float(m.x < EDGE)
				move.y += float(m.y > s.y - EDGE) - float(m.y < EDGE)
	if move != Vector2.ZERO:
		target += Basis(Vector3.UP, yaw) * Vector3(move.x, 0, move.y).limit_length(1.0) * dt * distance * 0.95
		_hold = Vector3.INF
	var before := distance
	distance = lerpf(distance, _goal, 1.0 - exp(-dt * 12.0))
	_place()
	if _hold.is_finite() and absf(distance - before) > before * 0.0004:
		var now: Variant = ground_under(_mouse)
		if now != null: target += (_hold - now as Vector3) * Vector3(1, 0, 1); _place()
	else: _hold = Vector3.INF

func _place() -> void:
	var lim := land.half - 60.0
	var free := Rect2(-lim, -lim, lim * 2, lim * 2)
	if area.has_area(): free = free.intersection(area.grow(150))
	target.x = clampf(target.x, free.position.x, free.end.x); target.z = clampf(target.z, free.position.y, free.end.y); target.y = land.height(target.x, target.z)
	# from the side close up, almost straight down from afar
	var t := clampf(log(distance / NEAR) / log(FAR / NEAR), 0.0, 1.0)
	var pitch := clampf(lerpf(0.28, 0.72, smoothstep(0.0, 0.42, t)) + t * 0.62 + tilt, 0.06, 1.5)
	var at := target + Vector3(0, 1.5, 0)
	var eye := at + Basis(Vector3.UP, yaw) * Vector3(0, sin(pitch), cos(pitch)) * distance
	eye.y = maxf(eye.y, land.height(eye.x, eye.z) + 2.0)
	look_at_from_position(eye, at)
	near = clampf(distance * 0.01, 0.3, 20.0)
	RenderingServer.global_shader_parameter_set("oko_g", eye)
