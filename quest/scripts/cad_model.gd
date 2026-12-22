class_name CadModel
extends Node3D
## The laptop's model at real size, with faces and edges that can be picked.
## Children use CAD axes: millimetres, Z up.

const MILLIMETRE := 0.001
const HOVER := Color(1.0, 0.85, 0.2)
const SELECTED := Color(0.1, 0.75, 0.25)
const EDGE_REACH := 0.006  # metres, plus a little more with distance

class Part extends Node3D:
	var data: Protocol.ObjectMesh
	var tree: TriangleMesh


var parts := {}
## The open sketch, which lies in the model.
var board := SketchBoard.new()
var _axes := Node3D.new()
var _edge_material := ShaderMaterial.new()
var _marks := {}  # what is highlighted: [id, part, colour] -> node


func _init() -> void:
	_axes.basis = Basis(Vector3.RIGHT, -PI / 2.0).scaled(Vector3.ONE * MILLIMETRE)
	add_child(_axes)
	_axes.add_child(board)
	var shader := Shader.new()
	# Edges lie exactly on faces, so draw them a touch closer to the eye.
	shader.code = """
shader_type spatial;
render_mode unshaded, skip_vertex_transform;
void vertex() { VERTEX = (MODELVIEW_MATRIX * vec4(VERTEX, 1.0)).xyz * 0.998; }
void fragment() { ALBEDO = vec3(0.03); }
"""
	_edge_material.shader = shader


func clear() -> void:
	for id: String in parts.keys():
		remove(id)


func remove(id: String) -> void:
	for key: Array in _marks.keys():
		if key[0] == id:
			_marks[key].free()
			_marks.erase(key)
	if parts.has(id):
		parts[id].free()
		parts.erase(id)


func show_part(data: Protocol.ObjectMesh) -> void:
	remove(data.id)
	var part := Part.new()
	part.data = data
	part.transform = data.transform
	if not data.triangles.is_empty():
		part.add_child(_draw_faces(data))
		var corners := PackedVector3Array()
		corners.resize(data.triangles.size())
		for i in data.triangles.size():
			corners[i] = data.points[data.triangles[i]]
		part.tree = TriangleMesh.new()
		part.tree.create_from_faces(corners)
	if data.lines.size() > 1:
		part.add_child(_draw_edges(data))
	_axes.add_child(part)
	parts[data.id] = part


func _draw_faces(data: Protocol.ObjectMesh) -> MeshInstance3D:
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = data.points
	arrays[Mesh.ARRAY_NORMAL] = data.normals
	arrays[Mesh.ARRAY_INDEX] = data.triangles
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	var material := StandardMaterial3D.new()
	material.albedo_color = data.color
	material.roughness = 0.55
	material.metallic_specular = 0.4
	material.cull_mode = BaseMaterial3D.CULL_DISABLED  # open shells have no inside
	if data.color.a < 1.0:
		material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mesh.surface_set_material(0, material)
	var node := MeshInstance3D.new()
	node.mesh = mesh
	return node


func _draw_edges(data: Protocol.ObjectMesh) -> MeshInstance3D:
	var points := PackedVector3Array()
	for edge in data.edge_start.size() - 1:
		for i in range(data.edge_start[edge], data.edge_start[edge + 1] - 1):
			points.append(data.lines[i])
			points.append(data.lines[i + 1])
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = points
	var mesh := ArrayMesh.new()
	if not points.is_empty():
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_LINES, arrays)
		mesh.surface_set_material(0, _edge_material)
	var node := MeshInstance3D.new()
	node.mesh = mesh
	return node


## The bounding box in this node's space, or an empty one without a model.
func bounds() -> AABB:
	var result := AABB()
	var first := true
	for part: Part in parts.values():
		for child: MeshInstance3D in part.get_children():
			if child.mesh.get_surface_count() == 0:
				continue
			var box := (_axes.transform * part.transform) * child.get_aabb()
			result = box if first else result.merge(box)
			first = false
	return result


## What a ray points at: {id, part, at, distance}. `part` names a face
## or edge, such as "Face3" or "Edge7".
func pick(from: Vector3, direction: Vector3) -> Dictionary:
	var best := {}
	for id: String in parts:
		var part: Part = parts[id]
		if not part.tree:
			continue
		var inverse := part.global_transform.affine_inverse()
		var hit := part.tree.intersect_ray(inverse * from, (inverse.basis * direction).normalized())
		if hit.is_empty():
			continue
		var at: Vector3 = part.global_transform * hit.position
		var distance := from.distance_to(at)
		if best.is_empty() or distance < best.distance:
			best = {
				"id": id, "at": at, "distance": distance,
				"local": hit.position, "triangle": hit.face_index,
			}
	if best.is_empty():
		return {}
	var data: Protocol.ObjectMesh = parts[best.id].data
	var face := data.face_start.bsearch(best.triangle, false) - 1
	var reach: float = (EDGE_REACH + 0.004 * best.distance) / parts[best.id].global_basis.x.length()
	var edge := _nearest_edge(data, face, best.local, reach)
	best.part = "Edge%d" % (edge + 1) if edge >= 0 else "Face%d" % (face + 1)
	return best


func _nearest_edge(data: Protocol.ObjectMesh, face: int, at: Vector3, reach: float) -> int:
	var nearest := -1
	for number: float in data.borders[face]:
		var edge := int(number)
		for i in range(data.edge_start[edge], data.edge_start[edge + 1] - 1):
			var gap := at.distance_to(
					Geometry3D.get_closest_point_to_segment(at, data.lines[i], data.lines[i + 1]))
			if gap < reach:
				reach = gap
				nearest = edge
	return nearest


## Highlights exactly the given [id, part, colour] entries.
func mark(wanted: Array) -> void:
	for key: Array in _marks.keys():
		if key not in wanted:
			_marks[key].free()
			_marks.erase(key)
	for key: Array in wanted:
		if _marks.has(key) or not parts.has(key[0]):
			continue
		var node := _draw_mark(parts[key[0]], key[1], key[2])
		if node:
			parts[key[0]].add_child(node)
			_marks[key] = node


func _draw_mark(part: Part, name_: String, color: Color) -> MeshInstance3D:
	var data := part.data
	var points := PackedVector3Array()
	if name_.begins_with("Edge"):
		var edge := name_.trim_prefix("Edge").to_int() - 1
		if edge < 0 or edge >= data.edge_start.size() - 1:
			return null
		var radius := 0.0012 / part.global_basis.x.length()
		for i in range(data.edge_start[edge], data.edge_start[edge + 1] - 1):
			_add_bar(points, data.lines[i], data.lines[i + 1], radius)
	else:
		var first := 0
		var last := data.triangles.size() / 3
		if name_.begins_with("Face"):
			var face := name_.trim_prefix("Face").to_int() - 1
			if face < 0 or face >= data.face_start.size() - 1:
				return null
			first = data.face_start[face]
			last = data.face_start[face + 1]
		elif not name_.is_empty():
			return null  # a vertex, which has no size
		for i in range(first * 3, last * 3):
			points.append(data.points[data.triangles[i]])
	if points.is_empty():
		return null
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = points
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	mesh.surface_set_material(0, _mark_material(color))
	var node := MeshInstance3D.new()
	node.mesh = mesh
	return node


func _mark_material(color: Color) -> ShaderMaterial:
	var shader := Shader.new()
	shader.code = """
shader_type spatial;
render_mode unshaded, skip_vertex_transform, cull_disabled;
uniform vec4 color : source_color;
void vertex() { VERTEX = (MODELVIEW_MATRIX * vec4(VERTEX, 1.0)).xyz * 0.997; }
void fragment() { ALBEDO = color.rgb; ALPHA = color.a; }
"""
	var material := ShaderMaterial.new()
	material.shader = shader
	material.set_shader_parameter("color", Color(color, 0.75))
	return material


static func _add_bar(points: PackedVector3Array, a: Vector3, b: Vector3, radius: float) -> void:
	var along := (b - a).normalized()
	if along.is_zero_approx():
		return
	var side := along.cross(Vector3.UP if absf(along.y) < 0.9 else Vector3.RIGHT).normalized() * radius
	var up := along.cross(side)
	var ring := [side, up, -side, -up]
	for i in 4:
		var p: Vector3 = ring[i]
		var q: Vector3 = ring[(i + 1) % 4]
		points.append_array([a + p, b + p, b + q, a + p, b + q, a + q])
