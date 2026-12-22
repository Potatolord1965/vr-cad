class_name SketchBoard
extends Panel3D
## The open sketch, on its plane in the model. It shows what the laptop draws
## and sends back where a hand points. One unit is one millimetre.

signal input(message: Dictionary)

const MOVE_RATE := 60.0
## Metres in the room, whatever size the model has now.
const LINE := 0.0009
const DOT := 0.007
const TEXT := 0.017
const FONT := 48

var hint := ""
var is_open := false

var _extent := 1.0
var _view := {}
var _drawn_scale := 0.0
## The hand that draws. The other one must not pull the pen away.
var _user: Node3D
var _pressed := false
var _next_move := 0.0
var _drawing := MeshInstance3D.new()
var _labels: Array[Label3D] = []
var _hint := Label3D.new()
var _lines := StandardMaterial3D.new()


func _init() -> void:
	_lines.vertex_color_use_as_albedo = true
	_lines.vertex_color_is_srgb = true
	_overlay(_lines, 2)
	add_child(_drawing)
	_style(_hint)
	add_child(_hint)
	hide()


static func _overlay(material: StandardMaterial3D, priority: int) -> void:
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.no_depth_test = true  # the board lies in faces of the body
	material.render_priority = priority


static func _style(label: Label3D) -> void:
	label.font_size = FONT
	label.outline_size = 14
	label.no_depth_test = true
	label.render_priority = 4
	label.outline_render_priority = 3


## Shows a "sketch" message.
func open(data: Dictionary) -> void:
	var m: Array = data.matrix
	transform = Transform3D(
			Vector3(m[0], m[4], m[8]), Vector3(m[1], m[5], m[9]),
			Vector3(m[2], m[6], m[10]), Vector3(m[3], m[7], m[11]))
	_extent = data.extent
	size = Vector2.ONE * _extent * 2.0
	_view = data
	is_open = true
	show()
	_draw_view()


func close() -> void:
	is_open = false
	_pressed = false
	_user = null
	_view = {}
	hide()


func extent() -> float:
	return _extent


func set_hint(text: String) -> void:
	hint = text
	_hint.text = text


func _process(_delta: float) -> void:
	# Lines keep their width in the room while two hands scale the model.
	if is_open and absf(global_basis.x.length() / _drawn_scale - 1.0) > 0.05:
		_draw_view()


func _draw_view() -> void:
	_drawn_scale = global_basis.x.length()
	var metre := 1.0 / _drawn_scale
	var tool := SurfaceTool.new()
	tool.begin(Mesh.PRIMITIVE_TRIANGLES)
	tool.set_material(_lines)
	_bar(tool, Vector2.ZERO, Vector2.ZERO, _extent, Color(0.06, 0.08, 0.11, 0.6))
	for i in range(-10, 11):
		var at := _extent * i / 10.0
		_bar(tool, Vector2(-_extent, at), Vector2(_extent, at), 0.0003 * metre, Color(0.32, 0.38, 0.46, 0.5))
		_bar(tool, Vector2(at, -_extent), Vector2(at, _extent), 0.0003 * metre, Color(0.32, 0.38, 0.46, 0.5))
	for curve: Dictionary in _view.curves:
		var points: Array = curve.points
		var color := Color.html(curve.color)
		var half: float = curve.width * LINE / 2.0 * metre
		for i in range(0, points.size() - 3, 2):
			_bar(tool, Vector2(points[i], points[i + 1]), Vector2(points[i + 2], points[i + 3]), half, color)
	var dot := DOT / 2.0 * metre
	for entry: Dictionary in _view.dots:
		var at := Vector2(entry.x, entry.y)
		_bar(tool, at, at, dot, Color.html(entry.color))
	_drawing.mesh = tool.commit()

	var labels: Array = _view.labels
	while _labels.size() < labels.size():
		var label := Label3D.new()
		_style(label)
		add_child(label)
		_labels.append(label)
	for i in _labels.size():
		_labels[i].visible = i < labels.size()
		if i < labels.size():
			_labels[i].text = labels[i].text
			_labels[i].modulate = Color.html(labels[i].color)
			_labels[i].position = Vector3(labels[i].x, labels[i].y, 0)
			_labels[i].pixel_size = TEXT * metre / FONT
	_hint.pixel_size = TEXT * metre / FONT
	_hint.position = Vector3(0, _extent + 0.02 * metre, 0)


## A flat bar from a to b that reaches `half` beyond them on every side.
static func _bar(tool: SurfaceTool, a: Vector2, b: Vector2, half: float, color: Color) -> void:
	var along := (b - a).normalized() * half if a != b else Vector2(half, 0)
	var side := Vector2(-along.y, along.x)
	tool.set_color(color)
	for corner: Vector2 in [a - along + side, b + along + side, b + along - side,
			a - along + side, b + along - side, a - along - side]:
		tool.add_vertex(Vector3(corner.x, corner.y, 0))


func _emit(action: String, pointer: Node3D, at: Vector3) -> void:
	var local := global_transform.affine_inverse() * at
	var away: float = pointer.hand.aim.origin.distance_to(at)
	input.emit({
		"t": "sketch", "action": action, "x": local.x, "y": local.y,
		"reach": (0.008 + 0.006 * away) / global_basis.x.length(),
	})


func pointer_entered(pointer: Node3D, _at: Vector3) -> void:
	if not _user:
		_user = pointer


func pointer_moved(pointer: Node3D, at: Vector3, _from: Vector3) -> void:
	var now := Time.get_ticks_msec() / 1000.0
	if pointer == _user and now >= _next_move:
		_next_move = now + 1.0 / MOVE_RATE
		_emit("move", pointer, at)


func pointer_pressed(pointer: Node3D, at: Vector3) -> void:
	if _pressed:
		return
	_user = pointer
	_pressed = true
	_emit("move", pointer, at)
	_emit("down", pointer, at)


func pointer_released(pointer: Node3D, at: Vector3) -> void:
	if pointer == _user and _pressed:
		_pressed = false
		_emit("up", pointer, at)


func pointer_exited(pointer: Node3D, at: Vector3) -> void:
	if pointer == _user:
		_user = null
		_emit("leave", pointer, at)
