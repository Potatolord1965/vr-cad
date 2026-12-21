# SPDX-License-Identifier: LGPL-2.1-or-later
"""The visible model as triangle meshes that keep FreeCAD's face and edge names."""

import FreeCAD as App
import numpy as np

from . import protocol

# Numbers a user can change from the forearm toolbar, most useful first.
DIMENSIONS = (
    "Length", "Length2", "Width", "Height", "Radius", "Radius1", "Radius2", "Radius3",
    "Size", "Size2", "Value", "Diameter", "Depth", "Angle", "Pitch", "Turns",
    "Occurrences", "Offset",
)  # fmt: skip


# Planes, axes and origins: FreeCAD draws them as symbols without a real size.
REFERENCE_TYPES = ("App::OriginFeature", "App::DatumElement", "Part::Datum")


def is_shown(obj):
    view = getattr(obj, "ViewObject", None)
    return bool(view and view.Visibility)


def parents(obj):
    """The containers that place `obj`, nearest first."""
    chain = []
    parent = obj.getParentGeoFeatureGroup()
    while parent is not None and parent not in chain:
        chain.append(parent)
        parent = parent.getParentGeoFeatureGroup()
    return chain


def visible_objects(doc):
    """(object, containers) for everything FreeCAD's 3D view shows with a shape.

    A Body draws one of its features, so the feature is listed and not the
    Body. While a fillet is edited FreeCAD shows the feature before it, and
    listing what is shown lets its edges be picked in the headset too.
    """
    found = []
    for obj in doc.Objects:
        if obj.hasExtension("App::GeoFeatureGroupExtension") or not is_shown(obj):
            continue
        if any(obj.isDerivedFrom(kind) for kind in REFERENCE_TYPES):
            continue
        shape = getattr(obj, "Shape", None)
        mesh = getattr(obj, "Mesh", None)
        if not hasattr(shape, "isNull") and not hasattr(mesh, "Topology"):
            continue
        if hasattr(shape, "isNull") and shape.isNull():
            continue
        chain = parents(obj)
        if all(is_shown(parent) for parent in chain):
            found.append((obj, chain))
    return found


def placement_of(chain):
    result = App.Placement()
    for parent in chain:
        result = parent.Placement.multiply(result)
    return result


def _empty():
    return np.zeros((0, 3), np.float32)


def face_mesh(points, triangles):
    """Points and normals for one face.

    Follows ViewProviderPartExt::setupCoinGeometry in FreeCAD's
    src/Mod/Part/Gui/ViewProviderExt.cpp (LGPL-2.1-or-later): each face has its
    own vertices, and a normal is the sum of the cross products of the
    triangles around it. Curved faces look smooth and sharp edges stay sharp.
    """
    points = np.array([(p.x, p.y, p.z) for p in points], np.float64).reshape(-1, 3)
    triangles = np.array(triangles, np.int32).reshape(-1, 3)
    normals = np.zeros_like(points)
    if len(triangles):
        a, b, c = (points[triangles[:, i]] for i in range(3))
        cross = np.cross(b - a, c - a)
        for i in range(3):
            np.add.at(normals, triangles[:, i], cross)
    length = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.divide(normals, length, out=np.zeros_like(normals), where=length > 0)
    return points.astype(np.float32), normals.astype(np.float32), triangles


def deflection(shape, deviation):
    """Part::Tools::getDeflection: a share of the average bounding box side."""
    box = shape.BoundBox
    return max((box.XLength + box.YLength + box.ZLength) / 300.0 * deviation, 1e-4)


def shape_arrays(shape, deviation=0.5):
    tolerance = deflection(shape, deviation)
    if shape.Faces:
        shape.tessellate(tolerance)  # mesh it once, so that faces share borders
    edges = shape.Edges
    numbers = {}
    for index, edge in enumerate(edges):
        numbers.setdefault(edge.hashCode(), []).append(index)

    def number(edge):
        for index in numbers.get(edge.hashCode(), ()):
            if edges[index].isSame(edge):
                return index
        return None

    points, normals, triangles, counts, borders = [], [], [], [], []
    offset = 0
    for face in shape.Faces:
        p, n, t = face_mesh(*face.tessellate(tolerance))
        points.append(p)
        normals.append(n)
        triangles.append(t + offset)
        counts.append(len(t))
        borders.append([i for i in map(number, face.Edges) if i is not None])
        offset += len(p)

    lines, line_counts = [], []
    for edge in edges:
        try:
            line = edge.discretize(Deflection=tolerance)
        except Exception:  # OCCT gives up on degenerate edges, such as a cone's tip
            line = []
        lines.extend((p.x, p.y, p.z) for p in line)
        line_counts.append(len(line))
    return {
        "points": np.concatenate(points) if points else _empty(),
        "normals": np.concatenate(normals) if normals else _empty(),
        "triangles": np.concatenate(triangles) if triangles else np.zeros((0, 3), np.int32),
        "lines": np.array(lines, np.float32).reshape(-1, 3),
        "faces": counts,
        "edges": line_counts,
        "borders": borders,
    }


def mesh_arrays(mesh):
    p, n, t = face_mesh(*mesh.Topology)
    return {
        "points": p, "normals": n, "triangles": t, "lines": _empty(),
        "faces": [len(t)], "edges": [], "borders": [[]],
    }  # fmt: skip


def colour_of(obj):
    view = obj.ViewObject
    look = getattr(view, "ShapeAppearance", None)
    if look:
        colour = look[0].DiffuseColor
    else:
        colour = getattr(view, "ShapeColor", (0.8, 0.8, 0.8))
    alpha = 1.0 - getattr(view, "Transparency", 0) / 100.0
    return [round(float(c), 3) for c in colour[:3]] + [round(alpha, 3)]


def _fingerprint(obj, matrix, colour):
    shape = getattr(obj, "Shape", None)
    if hasattr(shape, "hashCode"):
        content = (shape.hashCode(), tuple(shape.Placement.Matrix.A))
    else:
        content = (obj.Mesh.CountFacets, tuple(obj.Mesh.BoundBox.Center), obj.Mesh.Volume)
    return content, tuple(matrix), tuple(colour), obj.Label


class Scene:
    """Remembers what the headset has, and works out what to send next."""

    def __init__(self):
        self._sent = {}

    def reset(self):
        self._sent = {}

    def update(self, doc):
        """Yields encoded messages that bring the headset up to date."""
        shown = visible_objects(doc) if doc else []
        names = {obj.Name for obj, _chain in shown}
        for name in [n for n in self._sent if n not in names]:
            del self._sent[name]
            yield protocol.pack_json({"t": "remove", "id": name})
        for obj, chain in shown:
            matrix = [round(v, 9) for v in placement_of(chain).Matrix.A]
            colour = colour_of(obj)
            mark = _fingerprint(obj, matrix, colour)
            if self._sent.get(obj.Name) == mark:
                continue
            self._sent[obj.Name] = mark
            yield self._encode(obj, matrix, colour)

    def _encode(self, obj, matrix, colour):
        if hasattr(getattr(obj, "Shape", None), "Faces"):
            arrays = shape_arrays(obj.Shape, getattr(obj.ViewObject, "Deviation", 0.5))
        else:
            arrays = mesh_arrays(obj.Mesh)
        header = {
            "id": obj.Name,
            "label": obj.Label,
            "matrix": matrix,  # row major, millimetres, Z up
            "color": colour,
            "points": len(arrays["points"]),
            "triangles": len(arrays["triangles"]),
            "lines": len(arrays["lines"]),
            "faces": arrays["faces"],
            "edges": arrays["edges"],
            "borders": arrays["borders"],
        }
        return protocol.pack_mesh(
            header,
            arrays["points"].astype("<f4").tobytes(),
            arrays["normals"].astype("<f4").tobytes(),
            # OCCT winds triangles counter-clockwise, Godot clockwise.
            arrays["triangles"][:, ::-1].astype("<i4").tobytes(),
            arrays["lines"].astype("<f4").tobytes(),
        )


def dimensions(obj):
    result = []
    for name in DIMENSIONS:
        if name not in obj.PropertiesList:
            continue
        if {"Hidden", "ReadOnly"} & set(obj.getEditorMode(name)):
            continue
        value = getattr(obj, name)
        if not isinstance(value, (int, float)) and not hasattr(value, "Value"):
            continue
        kind = obj.getTypeIdOfProperty(name)
        result.append(
            {
                "name": name,
                "value": round(float(getattr(value, "Value", value)), 6),
                "unit": "°" if "Angle" in kind else "" if "Integer" in kind else "mm",
                "locked": any(path == name for path, _text in obj.ExpressionEngine),
            }
        )
    return result


def set_dimension(doc, object_name, prop, value):
    obj = doc.getObject(object_name)
    match = [d for d in dimensions(obj) if d["name"] == prop] if obj else []
    if not match or match[0]["locked"]:
        return False
    doc.openTransaction(f"Change {prop}")
    if "Integer" in obj.getTypeIdOfProperty(prop):
        value = round(value)
    setattr(obj, prop, value)
    doc.recompute()
    if obj.State and "Invalid" in obj.State:
        doc.abortTransaction()
        doc.recompute()
        return False
    doc.commitTransaction()
    return True
