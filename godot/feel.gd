class_name Feel extends CanvasLayer
## What a crew feels besides what it sees (crew.gd): the tremble of an engine and of rough ground, the blow of
## a blast nearby, rain and earth on the glass, the smear of a fast turn. The gun is aimed as if nothing shook.

## one tank or helicopter shakes like this at rest and at full speed (rad), and how quickly (1/s)
const TREMBLE := {"tank": [0.0004, 0.0042, 9.0], "heli": [0.0011, 0.0019, 17.0], "recon": [0.0003, 0.0016, 6.0], "fpv": [0.0006, 0.0042, 13.0]}
const FAST := {"tank": 16.0, "heli": 70.0, "recon": 25.0, "fpv": 38.0}

## how many lines the thermal camera of each has
const LINES := {"tank": 720.0, "heli": 720.0, "recon": 512.0, "fpv": 400.0}

## how the picture is turned aside now: up, sideways, over (rad)
var turned := Vector3.ZERO
var blow := 0.0
var dirt := 0.0
var _side := Vector3.ZERO
var _clock := 0.0
var _was := Basis.IDENTITY
var _fresh := true
var _speed := 0.0
var _place := Vector3.ZERO
var _pane := ColorRect.new()
var _look := ShaderMaterial.new()

func _ready() -> void:
	# over the battle, under the panels
	layer = 0; _look.shader = load("res://lens.gdshader"); _pane.material = _look; _pane.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT); _pane.mouse_filter = Control.MOUSE_FILTER_IGNORE; add_child(_pane); visible = false

func seated() -> void: _fresh = true; blow = 0.0; dirt = 0.0; turned = Vector3.ZERO; _speed = 0.0
func off() -> void: visible = false; turned = Vector3.ZERO

## Something heavy came down `far` metres away; `earth` flies up from it.
func struck(size: float, far: float, earth: bool) -> void:
	var k := clampf(size * 14.0 / (far + 14.0) - 0.12, 0.0, 1.6)
	if k <= 0.0: return
	if k > blow: _side = Vector3(randf_range(0.6, 1.0), randf_range(-0.7, 0.7), randf_range(-1.0, 1.0)); blow = k
	var near := size * 9.0 + 12.0
	if earth and far < near: dirt = minf(1.0, dirt + (1.0 - far / near) * 0.8); _look.set_shader_parameter("spot", float(randi() % 97))

## The shaking of this moment, before the camera is set. `fov`: a sight that brings things near is held steadier.
func shake(kind: String, at: Vector3, fov: float, running: bool, dt: float) -> void:
	if _fresh: _place = at
	if dt > 0.0: _speed = lerpf(_speed, minf(at.distance_to(_place) / dt, 120.0) if not _fresh else 0.0, 1.0 - exp(-dt * 6.0))
	_place = at; _clock += dt; blow *= exp(-dt * 4.2); dirt = maxf(0.0, dirt - dt * 0.13)
	if blow < 0.004: blow = 0.0
	var t: Array = TREMBLE[kind]; var k := clampf(_speed / float(FAST[kind]), 0.0, 1.0); var p: float = _clock * t[2] * TAU * 0.5; var a := lerpf(t[0], t[1], k) if running else 0.0
	# several waves that never meet again look like no wave at all
	var sway := Vector3(sin(p) + 0.6 * sin(p * 1.73 + 1.0), 0.5 * sin(p * 0.83 + 2.0) + 0.3 * sin(p * 2.1), sin(p * 0.61 + 4.0) + 0.5 * sin(p * 1.37)) * a
	turned = (sway * clampf(fov / 60.0, 0.12, 1.0) + _side * (blow * 0.042 * cos(_clock * 31.0)) * clampf(fov / 60.0, 0.25, 1.0)) * Settings.shake

## After the camera is set: what lies on the glass and how the picture is smeared.
func show_on(cam: Camera3D, kind: String, inside: bool, weather: Weather, dt: float, heat := 0) -> void:
	var how: int = Settings.picture.lens; var here := cam.global_basis; var rain := 0.0
	if weather and weather.look.get("rain", false): rain = 1.0 if inside or kind == "heli" else 0.75
	var smear := Vector2.ZERO; var rush := 0.0; var mud := dirt
	if how == 0: rain = 0.0; mud = 0.0
	if heat > 0: rain *= 0.4
	# from behind it the machine turns with the camera, so the picture must not smear
	if how >= 2 and not _fresh and dt > 0.0 and (inside or kind in ["recon", "fpv"]):
		# the shutter stands open for a hundredth of a second, however often pictures come
		var d := here.inverse() * -_was.z; var up := tan(deg_to_rad(cam.fov) / 2.0) * 2.0; var open := minf(1.0, 0.01 / dt)
		if d.z < -0.5: smear = Vector2(d.x / -d.z / (up * _wide()), -d.y / -d.z / up).limit_length(0.12) * open
		rush = clampf(_speed / float(FAST[kind]) - 0.35, 0.0, 1.0) * {"tank": 0.0, "heli": 0.03, "recon": 0.04, "fpv": 0.11}[kind]
	_was = here; _fresh = false; visible = heat > 0 or (how > 0 and (rain > 0.0 or mud > 0.0 or rush > 0.001 or smear.length() > 0.0012))
	if not visible: return
	_look.set_shader_parameter("heat", heat); _look.set_shader_parameter("lines", LINES[kind])
	_look.set_shader_parameter("rain", rain); _look.set_shader_parameter("dirt", mud); _look.set_shader_parameter("smear", smear); _look.set_shader_parameter("rush", rush); _look.set_shader_parameter("clock", _clock); _look.set_shader_parameter("wide", _wide()); _look.set_shader_parameter("taps", 6 if how == 2 else 10)

func _wide() -> float: var s := get_viewport().get_visible_rect().size; return s.x / maxf(1.0, s.y)
