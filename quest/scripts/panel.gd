class_name Panel3D
extends Node3D
## A flat surface that hands can point at or touch. It faces +Z.

## Metres.
var size := Vector2.ONE


## Where a ray hits the front, as {at, distance}, or an empty dictionary.
func hit(from: Vector3, direction: Vector3) -> Dictionary:
	if not is_visible_in_tree():
		return {}
	var inverse := global_transform.affine_inverse()
	var start := inverse * from
	var along := inverse.basis * direction
	if start.z <= 0.0 or along.z >= -1e-6:
		return {}
	var steps := -start.z / along.z
	var spot := start + along * steps
	if not contains(spot):
		return {}
	return {"at": global_transform * spot, "distance": steps}


func contains(local: Vector3) -> bool:
	return absf(local.x) <= size.x / 2.0 and absf(local.y) <= size.y / 2.0


## 0..1 from the top left corner.
func to_uv(at: Vector3) -> Vector2:
	var local := global_transform.affine_inverse() * at
	return Vector2(local.x / size.x + 0.5, 0.5 - local.y / size.y).clamp(Vector2.ZERO, Vector2.ONE)


# What pointers call. `pointer` tells two hands apart.

func pointer_entered(_pointer: Node3D, _at: Vector3) -> void:
	pass


func pointer_moved(_pointer: Node3D, _at: Vector3, _from: Vector3) -> void:
	pass


func pointer_pressed(_pointer: Node3D, _at: Vector3) -> void:
	pass


func pointer_released(_pointer: Node3D, _at: Vector3) -> void:
	pass


func pointer_exited(_pointer: Node3D, _at: Vector3) -> void:
	pass


func second_button(_pointer: Node3D, _at: Vector3, _down: bool) -> void:
	pass


func scroll(_pointer: Node3D, _at: Vector3, _steps: float) -> void:
	pass
