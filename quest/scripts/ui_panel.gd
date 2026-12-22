class_name UiPanel
extends Panel3D
## Shows a Control scene, using Viewport2Din3D from Godot XR Tools.

const VIEWPORT := preload("res://addons/godot-xr-tools/objects/viewport_2d_in_3d.tscn")
const KEYBOARD := preload("res://addons/godot-xr-tools/objects/virtual_keyboard.tscn")

var _view: XRToolsViewport2DIn3D
var _body: Node3D


static func of(content: Control, pixels: Vector2, width: float) -> UiPanel:
	var panel := UiPanel.new()
	content.size = pixels
	panel._view = VIEWPORT.instantiate()
	panel._view.viewport_size = pixels
	panel._view.input_keyboard = false
	panel._view.get_node("Viewport").add_child(content)
	panel._setup(Vector2(width, width * pixels.y / pixels.x))
	return panel


static func keyboard(width: float) -> UiPanel:
	var panel := UiPanel.new()
	panel._view = KEYBOARD.instantiate()
	panel._setup(Vector2(width, width / 2.0))
	return panel


func _setup(metres: Vector2) -> void:
	size = metres
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR
	# An open sketch is drawn over the body it lies in, but not over panels.
	material.render_priority = 6
	_view.material = material
	_view.screen_size = metres
	_view.collision_layer = 0
	_body = _view.get_node("StaticBody3D")
	add_child(_view)


func pointer_entered(pointer: Node3D, at: Vector3) -> void:
	XRToolsPointerEvent.entered(pointer, _body, at)


func pointer_moved(pointer: Node3D, at: Vector3, from: Vector3) -> void:
	XRToolsPointerEvent.moved(pointer, _body, at, from)


func pointer_pressed(pointer: Node3D, at: Vector3) -> void:
	XRToolsPointerEvent.pressed(pointer, _body, at)


func pointer_released(pointer: Node3D, at: Vector3) -> void:
	XRToolsPointerEvent.released(pointer, _body, at)


func pointer_exited(pointer: Node3D, at: Vector3) -> void:
	XRToolsPointerEvent.exited(pointer, _body, at)
