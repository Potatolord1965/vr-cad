class_name Protocol
extends RefCounted
## Wire format shared with laptop/VRCADLink/vrcad_link/protocol.py.

const VERSION := 1
const TCP_PORT := 47810
const UDP_PORT := 47811
const DISCOVERY_QUERY := "VRCAD?1"

const JSON_MESSAGE := 1
const FRAME := 2
const MESH := 3

const MAX_INBOUND := 256 * 1024 * 1024


static func pack(message: Dictionary) -> PackedByteArray:
	var body := JSON.stringify(message).to_utf8_buffer()
	var data := PackedByteArray()
	data.resize(5)
	data.encode_u32(0, body.size() + 1)
	data.encode_u8(4, JSON_MESSAGE)
	data.append_array(body)
	return data


static func proof(code: String, nonce: String) -> String:
	return Crypto.new().hmac_digest(
			HashingContext.HASH_SHA256, code.to_utf8_buffer(), nonce.to_utf8_buffer()
	).hex_encode()


## One object of the model, split into arrays that Godot can draw.
class ObjectMesh:
	var id: String
	var label: String
	var transform: Transform3D
	var color: Color
	var points: PackedVector3Array
	var normals: PackedVector3Array
	var triangles: PackedInt32Array
	var lines: PackedVector3Array
	## First triangle of each face, and one more entry for the end.
	var face_start: PackedInt32Array
	## First point of each edge, and one more entry for the end.
	var edge_start: PackedInt32Array
	## For each face, the indices of the edges around it.
	var borders: Array


static func decode_mesh(payload: PackedByteArray) -> ObjectMesh:
	if payload.size() < 4:
		return null
	var text_size := payload.decode_u32(0)
	if text_size > payload.size() - 4:
		return null
	var header: Variant = JSON.parse_string(payload.slice(4, 4 + text_size).get_string_from_utf8())
	if header is not Dictionary:
		return null
	var points := int(header.points)
	var triangles := int(header.triangles)
	var lines := int(header.lines)
	var at := 4 + text_size
	if payload.size() != at + points * 24 + triangles * 12 + lines * 12:
		return null

	var mesh := ObjectMesh.new()
	mesh.id = header.id
	mesh.label = header.label
	var m: Array = header.matrix
	mesh.transform = Transform3D(
			Vector3(m[0], m[4], m[8]),
			Vector3(m[1], m[5], m[9]),
			Vector3(m[2], m[6], m[10]),
			Vector3(m[3], m[7], m[11]),
	)
	mesh.color = Color(header.color[0], header.color[1], header.color[2], header.color[3])
	mesh.points = payload.slice(at, at + points * 12).to_vector3_array()
	at += points * 12
	mesh.normals = payload.slice(at, at + points * 12).to_vector3_array()
	at += points * 12
	mesh.triangles = payload.slice(at, at + triangles * 12).to_int32_array()
	at += triangles * 12
	mesh.lines = payload.slice(at).to_vector3_array()
	mesh.face_start = _starts(header.faces)
	mesh.edge_start = _starts(header.edges)
	mesh.borders = header.borders
	return mesh


static func _starts(counts: Array) -> PackedInt32Array:
	var result := PackedInt32Array([0])
	var total := 0
	for count: float in counts:
		total += int(count)
		result.append(total)
	return result
