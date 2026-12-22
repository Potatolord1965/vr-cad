class_name Pointer
extends Node3D
## Lets one hand use panels and the model, from afar with a ray or by touch.
## Panels get the pointer events of Godot XR Tools.

signal picked(hit: Dictionary, add: bool)

const REACH := 6.0
## A fingertip this close to a panel touches it, and the ray turns off.
const TOUCH_RANGE := 0.06
const TOUCH_RELEASE := 0.012

var hand: Hand
var model: CadModel
var panels: Array[Panel3D] = []
## A panel this hand cannot use, because it is on the same arm.
var own_panel: Panel3D
var hover := {}
## Whether something else uses this hand now, such as moving the model.
var busy := false

var _panel: Panel3D
var _at := Vector3.ZERO
var _pressed := false
var _pressed_model := false
var _second := false
var _touching := false
var _laser := MeshInstance3D.new()
var _dot := MeshInstance3D.new()


func _init(of_hand: Hand) -> void:
	hand = of_hand
	top_level = true
	var beam := CylinderMesh.new()
	beam.top_radius = 0.0008
	beam.bottom_radius = 0.0015
	beam.height = 1.0
	beam.radial_segments = 6
	beam.rings = 0
	_laser.mesh = beam
	var ball := SphereMesh.new()
	ball.radius = 0.005
	ball.height = 0.01
	ball.radial_segments = 12
	ball.rings = 6
	_dot.mesh = ball
	for node: MeshInstance3D in [_laser, _dot]:
		var material := StandardMaterial3D.new()
		material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		material.albedo_color = Color(0.45, 0.8, 1.0)
		# After an open sketch and the panels, which would dim it.
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		material.render_priority = 7
		node.material_override = material
		node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(node)


## The panel this hand points at or touches.
func current_panel() -> Panel3D:
	return _panel


func update(delta: float) -> void:
	if not hand.tracked or busy:
		_leave()
		hover = {}
		_draw(false, 0.0)
		return
	if _touch():
		hover = {}
		_draw(false, 0.0)
		return
	var from := hand.aim.origin
	var direction := -hand.aim.basis.z.normalized()
	var target := _aim_at_panel(from, direction)
	var model_hit := {}
	if not _pressed and model:
		model_hit = model.pick(from, direction)
		if not target.is_empty() and not model_hit.is_empty():
			if model_hit.distance < target.distance:
				target = {}
			else:
				model_hit = {}
	hover = model_hit
	if not target.is_empty():
		_move_on(target.panel, target.at)
	elif not _pressed:
		_leave()
	_buttons(delta)
	var reach: float = target.get("distance", model_hit.get("distance", REACH))
	_draw(true, reach, not target.is_empty() or not model_hit.is_empty())


func _usable() -> Array[Panel3D]:
	return panels.filter(func(panel: Panel3D) -> bool:
		return panel != own_panel and panel.is_visible_in_tree())


func _aim_at_panel(from: Vector3, direction: Vector3) -> Dictionary:
	if _pressed and _panel and _panel.is_visible_in_tree():
		# A drag stays on its panel, also when the ray leaves the edge.
		var plane := Plane(_panel.global_basis.z.normalized(), _panel.global_position)
		var at: Variant = plane.intersects_ray(from, direction)
		var spot: Vector3 = at if at != null else _at
		return {"panel": _panel, "at": spot, "distance": from.distance_to(spot)}
	var best := {}
	for panel in _usable():
		var hit := panel.hit(from, direction)
		if not hit.is_empty() and hit.distance < best.get("distance", REACH):
			best = hit
			best.panel = panel
	return best


## A bare fingertip can press panels like a touchscreen.
func _touch() -> bool:
	if not hand.fingertip.is_finite():
		_touching = false
		return false
	for panel in _usable():
		var local := panel.global_transform.affine_inverse() * hand.fingertip
		# Metres above the panel, also when it is scaled with the model.
		var lift := local.z * panel.global_basis.z.length()
		if not panel.contains(local) or absf(lift) > TOUCH_RANGE:
			continue
		if _pressed and not _touching:
			break  # finish what the ray started
		_move_on(panel, panel.global_transform * Vector3(local.x, local.y, 0.0))
		if not _touching:
			# Only a finger that comes from the front can press.
			_touching = lift > TOUCH_RELEASE
			return true
		if not _pressed and lift <= 0.0:
			_press()
		elif _pressed and lift > TOUCH_RELEASE:
			_release()
		return true
	if _touching:
		_touching = false
		_leave()
	return false


func _move_on(panel: Panel3D, at: Vector3) -> void:
	if panel != _panel:
		_leave()
		_panel = panel
		_at = at
		panel.pointer_entered(self, at)
	elif at.distance_to(_at) > 0.0002:
		panel.pointer_moved(self, at, _at)
		_at = at


func _press() -> void:
	_pressed = true
	_panel.pointer_pressed(self, _at)
	hand.buzz()


func _release() -> void:
	_pressed = false
	_panel.pointer_released(self, _at)


func _leave() -> void:
	_pressed_model = false
	if not _panel:
		return
	if _pressed:
		_release()
	if _second:
		_second = false
		_panel.second_button(self, _at, false)
	_panel.pointer_exited(self, _at)
	_panel = null


func _buttons(delta: float) -> void:
	if _panel:
		if hand.trigger and not _pressed and not _pressed_model:
			_press()
		elif not hand.trigger and _pressed:
			_release()
		if hand.second_button != _second:
			_second = hand.second_button
			_panel.second_button(self, _at, _second)
		if absf(hand.stick.y) > 0.3:
			_panel.scroll(self, _at, hand.stick.y * delta * 12.0)
	elif hand.trigger and not _pressed_model:
		picked.emit(hover, hand.second_button)
		hand.buzz()
	_pressed_model = hand.trigger and (_pressed_model or not _panel)


func _draw(on: bool, reach: float, hit := false) -> void:
	_laser.visible = on
	_dot.visible = on and hit
	if not on:
		return
	var from := hand.aim.origin
	var direction := -hand.aim.basis.z.normalized()
	var length := reach if hit else 0.4
	var up := hand.aim.basis.y.normalized()
	_laser.global_transform = Transform3D(
			Basis(direction.cross(up), direction * length, up), from + direction * length / 2.0)
	_dot.global_transform = Transform3D(Basis.from_scale(Vector3.ONE * (0.5 + reach * 0.5)),
			from + direction * reach)
