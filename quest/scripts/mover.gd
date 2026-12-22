# Copyright 2020 The Blocks Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#
# Ported from C# to GDScript from Zoomer.cs in Open Blocks (formerly Google
# Blocks), https://github.com/icosa-foundation/open-blocks. Changes: one hand
# also turns the model, which Open Blocks does not do, and the scale is limited.
class_name Mover
extends RefCounted
## Moves, turns and scales a node with one or two hands.

const MIN_SCALE := 0.02
const MAX_SCALE := 50.0

var target: Node3D

# One hand: the target as seen from that hand.
var _holder: Hand
var _held := Transform3D.IDENTITY

# Two hands: the state when the second hand closed.
var _zooming := false
var _start_distance := 1.0
var _start_scale := 1.0
var _start_basis := Basis.IDENTITY
var _start_between := Vector3.RIGHT
var _start_center_model := Vector3.ZERO


func _init(node: Node3D) -> void:
	target = node


## `holding` has the hands that grip the target now.
func update(holding: Array[Hand]) -> void:
	if holding.size() >= 2:
		_holder = null
		if _zooming:
			_zoom(holding[0].grip_pose.origin, holding[1].grip_pose.origin)
		else:
			_start_zoom(holding[0].grip_pose.origin, holding[1].grip_pose.origin)
		return
	_zooming = false
	if holding.is_empty():
		_holder = null
		return
	var hand := holding[0]
	var pose := hand.grip_pose.orthonormalized()
	if hand == _holder:
		target.global_transform = pose * _held
	else:
		_holder = hand
		_held = pose.affine_inverse() * target.global_transform


func _start_zoom(a: Vector3, b: Vector3) -> void:
	_zooming = true
	_start_scale = target.global_basis.get_scale().x
	_start_basis = target.global_basis.orthonormalized()
	_start_distance = maxf(a.distance_to(b), 0.01)
	_start_between = (a - b).normalized()
	_start_center_model = target.global_transform.affine_inverse() * ((a + b) / 2.0)


func _zoom(a: Vector3, b: Vector3) -> void:
	# Turn around the vertical axis only, so that the model stays level.
	var before := Vector2(_start_between.x, _start_between.z)
	var after := Vector2(a.x - b.x, a.z - b.z)
	var turn := Basis.IDENTITY
	if before.length() > 0.1 and after.length() > 0.01:
		turn = Basis(Vector3.UP, after.angle_to(before))
	var size := clampf(_start_scale * a.distance_to(b) / _start_distance, MIN_SCALE, MAX_SCALE)
	target.global_basis = (turn * _start_basis).scaled(Vector3.ONE * size)
	# The point between the hands stays between the hands.
	target.global_position += (a + b) / 2.0 - target.global_transform * _start_center_model
