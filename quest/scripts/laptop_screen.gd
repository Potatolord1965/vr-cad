class_name LaptopScreen
extends Panel3D
## The live VR CAD window of the laptop. Pointing at it works like a mouse.

signal input(message: Dictionary)

const WIDTH := 1.5
## Mouse moves per second that are worth sending.
const MOVE_RATE := 30.0

var _quad := QuadMesh.new()
var _material := StandardMaterial3D.new()
var _texture: ImageTexture
var _next_move := 0.0
var _scrolled := 0.0


func _init() -> void:
	_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
	_material.albedo_color = Color(0.12, 0.14, 0.17)
	_quad.material = _material
	var screen := MeshInstance3D.new()
	screen.mesh = _quad
	add_child(screen)
	_resize(Vector2i(16, 10))


func show_frame(image: Image) -> void:
	if _texture and Vector2i(_texture.get_size()) == image.get_size():
		_texture.update(image)
		return
	_texture = ImageTexture.create_from_image(image)
	_material.albedo_texture = _texture
	_material.albedo_color = Color.WHITE
	_resize(image.get_size())


func _resize(pixels: Vector2i) -> void:
	size = Vector2(WIDTH, WIDTH * pixels.y / pixels.x)
	_quad.size = size


func _emit(action: String, at: Vector3, more := {}) -> void:
	var uv := to_uv(at)
	var message := {"t": "pointer", "action": action, "x": uv.x, "y": uv.y}
	message.merge(more)
	input.emit(message)


func pointer_moved(_pointer: Node3D, at: Vector3, _from: Vector3) -> void:
	var now := Time.get_ticks_msec() / 1000.0
	if now >= _next_move:
		_next_move = now + 1.0 / MOVE_RATE
		_emit("move", at)


func pointer_pressed(_pointer: Node3D, at: Vector3) -> void:
	_emit("move", at)
	_emit("down", at)


func pointer_released(_pointer: Node3D, at: Vector3) -> void:
	_emit("move", at)
	_emit("up", at)


func second_button(_pointer: Node3D, at: Vector3, down: bool) -> void:
	_emit("down" if down else "up", at, {"button": "right"})


func scroll(_pointer: Node3D, at: Vector3, steps: float) -> void:
	_scrolled += steps
	if absf(_scrolled) >= 0.5:
		_emit("wheel", at, {"steps": _scrolled})
		_scrolled = 0.0
