"""Export the audited OpenCAD DXF copy of AirCheck R02 as the web GLB."""

import argparse
from collections import defaultdict
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import struct

import ezdxf
from ezdxf import colors
from ezdxf.math import Matrix44
import numpy as np


SOURCE_HASH = "8c79aea8f6e24b6ef1e1c78aa55d823a36f2015662d01a004be1da09f9cbecb3"
SASH = "WINDOW_TILT_SASH_PIVOT_X"
PIVOT = np.array([0, 1.600, 2.100])
CHAIN_EXIT = np.array([0, 2.094, 2.087])
ANGLES = np.linspace(0, -math.pi / 15, 25)
PICKS = {
    "WINDOW_FIXED_FRAME_WITH_TRANSOM": "window.assembly",
    SASH: "window.assembly",
    "GEZE_SLIMCHAIN_24V_300_CATALOG_ENVELOPE": "window.actuator",
    "GEZE_POWER_LOCK_147020_DIMENSIONAL_ENVELOPE": "window.lock",
    "WINDOW_LOCAL_OPEN_STOP_CLOSE": "window.station",
    "AC01_R02_DRAINED_PM_HOUSING": "sensor.sps30.indoor",
    "AC01_R02_REMOVABLE_SERVICE_COVER": "sensor.sps30.indoor",
    "AC01_SCD41_SEPARATE_LOW_DEAD_VOLUME_POD": "sensor.scd41.indoor",
    "AC01_SCD41_VENTED_COVER": "sensor.scd41.indoor",
    "AC02_R02_DRAINED_PM_HOUSING": "sensor.sps30.outdoor",
    "AC02_R02_REMOVABLE_SERVICE_COVER": "sensor.sps30.outdoor",
    "AC02_PM_DRIP_SHIELD_WITH_AIR_GAP": "sensor.sps30.outdoor",
    "AC02_SHT45_VENTILATED_RADIATION_SHIELD": "sensor.sht45.outdoor",
    "AC02_SHT45_SCREEN_BRACKET_AND_CABLE_ENTRY": "sensor.sht45.outdoor",
    "AX_1453000_INSULATING_ENCLOSURE_DIMENSIONAL_MODEL": "cabinet",
    "AX_INSULATING_HINGED_DOOR": "cabinet",
    "ESP32_DEVKITC_32E_V4_NO_HEADERS": "device.esp32",
    "MEAN_WELL_HDR_60_24_FROM_DIMENSION_DRAWING": "power.psu_24v",
    "DC_DC_24V_5V_AND_FUSE_RESERVATION": "power.dc_dc",
    "ISOLATED_TWO_CHANNEL_0_10V_INTERFACE_RESERVATION": "power.fan_interface",
    "GEZE_SAFETY_INTERFACE_MOUNTING_RESERVATION": "power.window_safety",
    "DIN_MAINS_ISOLATION_PROTECTION_RESERVATION": "power.protection",
    "DIN_DUAL_FAN_BRANCH_PROTECTION_RESERVATION": "power.protection",
    "230V_PE_DIN_TERMINALS": "power.terminal_blocks",
    "SELV_IO_DIN_TERMINALS": "power.terminal_blocks",
}


def world(points):
    """Keep the CAD handedness with Y up and +Z towards the exterior."""
    return np.asarray(points, dtype=np.float64)[..., [0, 2, 1]] * [-.001, .001, .001]


def rotate_x(vector, angle):
    x, y, z = vector
    c, s = math.cos(angle), math.sin(angle)
    return np.array([x, c * y - s * z, s * y + c * z])


def orientation(vector):
    return math.atan2(vector[2], vector[1])


def quaternion(angle):
    return [math.sin(angle / 2), 0, 0, math.cos(angle / 2)]


def restrictor(angle):
    fixed = np.array([0, 1.912, 2.114])
    sash = PIVOT + rotate_x([0, .358, .018], angle)
    delta = sash - fixed
    separation = np.linalg.norm(delta)
    direction = delta / separation
    offset = (.083 ** 2 - .091 ** 2 + separation ** 2) / (2 * separation)
    height = math.sqrt(.083 ** 2 - offset ** 2)
    joint = fixed + direction * offset + np.array([0, direction[2], -direction[1]]) * height
    return [fixed, joint, sash]


def chain_tip(angle):
    return PIVOT + rotate_x([0, .479, -.022], angle)


class Export:
    def __init__(self, source):
        self.cad = ezdxf.readfile(source)
        if self.cad.units != 4 or self.cad.audit().errors:
            raise ValueError("Expected an audited DXF with millimeter units")
        self.bin = bytearray()
        self.gltf = {
            "asset": {"version": "2.0", "generator": "AirCheck OpenCAD R02 DXF export",
                      "extras": {"source": "AirCheck-stage1-R02-review.dwg", "dxfSha256": SOURCE_HASH}},
            "scene": 0, "scenes": [{"nodes": [0]}],
            "nodes": [], "meshes": [], "materials": [], "bufferViews": [], "accessors": [],
        }
        self.animation = {"name": "WindowTravel", "samplers": [], "channels": []}
        self.time = self.accessor(np.linspace(0, 1, len(ANGLES), dtype="<f4"), bounds=True)
        self.root = self.node("AirCheck_R02")
        self.covered = set()

    def append(self, kind, value):
        items = self.gltf[kind]
        items.append(value)
        return len(items) - 1

    def node(self, name, parent=None, *, offset=None, tags=None):
        value = {"name": name}
        if offset is not None:
            value["translation"] = offset.tolist()
        if tags:
            value["extras"] = tags
        node = self.append("nodes", value)
        if parent is not None:
            self.gltf["nodes"][parent].setdefault("children", []).append(node)
        return node

    def accessor(self, data, *, target=None, bounds=False):
        offset = len(self.bin)
        raw = data.tobytes()
        self.bin.extend(raw)
        self.bin.extend(bytes(-len(self.bin) % 4))
        view = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target:
            view["target"] = target
        component = {"<f4": 5126, "<u2": 5123, "<u4": 5125}[data.dtype.str]
        value = {"bufferView": self.append("bufferViews", view), "componentType": component,
                 "count": len(data), "type": "SCALAR" if data.ndim == 1 else f"VEC{data.shape[1]}"}
        if bounds:
            value["min"] = np.atleast_1d(data.min(axis=0)).tolist()
            value["max"] = np.atleast_1d(data.max(axis=0)).tolist()
        return self.append("accessors", value)

    def track(self, node, path, values):
        samplers = self.animation["samplers"]
        self.animation["channels"].append({"sampler": len(samplers), "target": {"node": node, "path": path}})
        output = self.accessor(np.array(values, dtype="<f4"))
        samplers.append({"input": self.time, "output": output, "interpolation": "LINEAR"})
        self.gltf["nodes"][node][path] = np.asarray(values[0]).tolist()

    def color(self, entity, layer):
        if entity.rgb is not None:
            return tuple(entity.rgb)
        for entry in (entity, self.cad.layers.get(layer)):
            if entry.rgb is not None:
                return tuple(entry.rgb)
            code = abs(entry.dxf.color)
            if 1 <= code <= 255 and code != 7:
                return tuple(colors.aci2rgb(code))
        return (152, 168, 173)

    @lru_cache(maxsize=None)
    def material(self, rgb, alpha):
        def linear(channel):
            c = channel / 255
            return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
        return self.append("materials", {
            "name": "%02x%02x%02x" % rgb + ("_glazing" if alpha < 1 else ""),
            "pbrMetallicRoughness": {"baseColorFactor": [*map(linear, rgb), alpha],
                                     "metallicFactor": 0, "roughnessFactor": .72},
            "doubleSided": True,
            "alphaMode": "BLEND" if alpha < 1 else "OPAQUE",
        })

    def mesh(self, node, entities, matrix, layer, origin):
        by_material = defaultdict(list)
        for entity in entities:
            if entity.dxftype() != "MESH":
                raise ValueError(f"Unexpected {entity.dxftype()} in {entity.dxf.handle}")
            self.covered.add(entity.dxf.handle)
            positions = world(list(matrix.transform_vertices(entity.vertices))) - origin
            faces = np.array([(face[0], face[i], face[i + 1]) for face in entity.faces
                              for i in range(1, len(face) - 1)])
            triangles = positions[faces]
            rgb = self.color(entity, layer if entity.dxf.layer == "0" else entity.dxf.layer)
            by_material[rgb, round(1 - entity.transparency, 4)].append(triangles)

        primitives = []
        for (rgb, alpha), arrays in by_material.items():
            triangles = np.concatenate(arrays)
            normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
            measure = np.linalg.norm(normals, axis=1)
            good = measure > 1e-14
            normals = normals[good] / measure[good, None]
            if not len(normals):
                continue
            rows = np.column_stack((triangles[good].reshape((-1, 3)), np.repeat(normals, 3, axis=0)))
            unique, indices = np.unique(rows.round(6).astype("<f4"), axis=0, return_inverse=True)
            faces = indices.reshape((-1, 3))
            edges = unique[faces[:, 1:], :3] - unique[faces[:, :1], :3]
            indices = faces[np.any(np.cross(edges[:, 0], edges[:, 1]) != 0, axis=1)].ravel()
            if not len(indices):
                continue
            primitives.append({
                "attributes": {"POSITION": self.accessor(unique[:, :3], target=34962, bounds=True),
                               "NORMAL": self.accessor(unique[:, 3:], target=34962)},
                "indices": self.accessor(indices.astype("<u2" if len(unique) <= 65536 else "<u4"), target=34963),
                "material": self.material(rgb, alpha),
            })
        if primitives:
            self.gltf["nodes"][node]["mesh"] = self.append("meshes", {"primitives": primitives})

    def block(self, parent, insert, matrix, layer, origin, *, name=None, tags=None, offset=None):
        block_name = insert.dxf.name
        layer = insert.dxf.layer if insert.dxf.layer != "0" else layer
        matrix = insert.matrix44() @ matrix
        tags = dict(tags or {})
        pick = PICKS.get(block_name)
        if pick:
            tags["pick"] = pick
        if block_name == "SPS30_SLIDE_OUT_CARRIER_WITH_TWO_CHAMBERS":
            tags["pick"] = "sensor.sps30.outdoor" if layer.startswith("E-AC02") else "sensor.sps30.indoor"
        node = self.node(name or block_name, parent, tags=tags, offset=offset)
        if offset is not None:
            origin = origin + offset
        self.entities(node, list(self.cad.blocks[block_name]), matrix, layer, origin)
        return node

    def entities(self, node, entities, matrix, layer, origin):
        meshes = []
        for entity in entities:
            if entity.dxftype() == "INSERT":
                self.block(node, entity, matrix, layer, origin)
            else:
                meshes.append(entity)
        self.mesh(node, meshes, matrix, layer, origin)

    def window(self, parent, closed, opened):
        def hardware(assembly):
            return {insert.dxf.name.rsplit("_", 1)[0]: insert for insert in self.cad.blocks[assembly.dxf.name]
                    if insert.dxf.name != SASH}

        closed_parts, open_parts = hardware(closed), hardware(opened)
        sash = next(insert for insert in self.cad.blocks[closed.dxf.name] if insert.dxf.name == SASH)
        moving = self.block(parent, sash, Matrix44(), closed.dxf.layer, np.zeros(3), offset=PIVOT)
        self.track(moving, "rotation", [quaternion(angle) for angle in ANGLES])

        lock = self.block(parent, closed_parts["WINDOW_LOCK_POINTS"], Matrix44(), closed.dxf.layer, np.zeros(3),
                          name="WINDOW_LOCK_POINTS", tags={"pick": "window.lock"})
        self.track(lock, "translation", [[0, 0 if i == 0 else .022, 0] for i in range(len(ANGLES))])

        stops = self.cad.blocks[closed_parts["WINDOW_PAIRED_RESTRICTORS"].dxf.name]
        assert len(stops) == 8
        zero = restrictor(0)
        poses = [restrictor(a) for a in ANGLES]
        stops_parent = self.node("WINDOW_PAIRED_RESTRICTORS", parent, tags={"pick": "window.assembly"})
        for side, part_index in ((.527, 0), (-.527, 4)):
            x = np.array([side, 0, 0])
            for part, pivot in enumerate([0, 1, 1, 2]):
                piece = self.node(f"Restrictor_{part_index + part}", stops_parent)
                self.mesh(piece, [stops[part_index + part]], Matrix44(), closed.dxf.layer, zero[pivot] + x)
                self.track(piece, "translation", [pose[pivot] + x for pose in poses])
                if part < 2:
                    base = orientation(zero[part + 1] - zero[part])
                    self.track(piece, "rotation", [quaternion(orientation(pose[part + 1] - pose[part]) - base)
                                                   for pose in poses])

        # Use the exact CAD chain at both ends and keep visible links at their
        # original pitch during travel. The spare links retract into the housing.
        self.block(parent, closed_parts["WINDOW_CHAIN"], Matrix44(), closed.dxf.layer, np.zeros(3),
                   tags={"pick": "window.actuator"})
        links = self.cad.blocks[open_parts["WINDOW_CHAIN"].dxf.name]
        open_vector = chain_tip(ANGLES[-1]) - CHAIN_EXIT
        open_length = np.linalg.norm(open_vector)
        start = orientation(open_vector)
        pitch = open_length / len(links)
        chain = self.node("WINDOW_CHAIN_TRAVEL", parent, tags={"pick": "window.actuator"})
        for index, entity in enumerate(links):
            relative = (index + .5) * pitch
            anchor = CHAIN_EXIT + open_vector * (relative / open_length)
            piece = self.node(f"ChainLink_{index + 1:02}", chain)
            self.mesh(piece, [entity], Matrix44(), opened.dxf.layer, anchor)
            deltas = [chain_tip(angle) - CHAIN_EXIT for angle in ANGLES]
            distance = [np.linalg.norm(delta) for delta in deltas]
            extension = [span - open_length + relative for span in distance]
            self.track(piece, "translation", [CHAIN_EXIT + delta * (offset / span)
                                               for delta, offset, span in zip(deltas, extension, distance)])
            self.track(piece, "rotation", [quaternion(orientation(delta) - start) for delta in deltas])
            self.track(piece, "scale", [[factor] * 3 for factor in
                       [min(1, max(0, offset / (pitch / 2))) for offset in extension]])

        for insert in open_parts.values():
            for entity in self.cad.blocks[insert.dxf.name]:
                self.covered.add(entity.dxf.handle)
        open_sash = next(insert for insert in self.cad.blocks[opened.dxf.name] if insert.dxf.name == SASH)
        expected = world(open_sash.matrix44().transform((0, -22, 479)))
        np.testing.assert_allclose(chain_tip(ANGLES[-1]), expected, atol=1e-9)

    def export(self, output):
        assemblies = {name: self.node(name, self.root) for name in
                      ("Room", "Window", "Intake", "Exhaust", "Indoor", "Outdoor", "Cabinet", "Wiring")}
        closed, opened = None, None
        for insert in self.cad.modelspace():
            layer = insert.dxf.layer
            tags = {"layer": layer}
            alias = None
            offset = None
            if layer in {"A-GLAZ-CLOSED", "A-GLAZ-OPEN"}:
                if layer == "A-GLAZ-CLOSED":
                    closed = insert
                else:
                    opened = insert
                continue
            if layer.startswith("A-GLAZ"):
                area = "Window"
            elif layer.startswith("A-"):
                area = "Room"
            elif layer.startswith("M-"):
                supply = layer.startswith(("M-INTAKE", "M-FILTER"))
                area = "Intake" if supply else "Exhaust"
                tags["pick"] = "fan.intake" if supply else "fan.exhaust"
                if layer.endswith("-ROTOR"):
                    alias = area + "Rotor"
                    offset = world(insert.matrix44().transform((0, 106.5, 0)))
            else:
                area = next((name for prefix, name in (("E-AC01", "Indoor"), ("E-AC02", "Outdoor"),
                                                       ("E-AC03", "Cabinet")) if layer.startswith(prefix)), "Wiring")
                if area == "Cabinet":
                    tags["pick"] = "cabinet"
            self.block(assemblies[area], insert, Matrix44(), layer, np.zeros(3),
                       name=alias, tags=tags, offset=offset)
        self.window(assemblies["Window"], closed, opened)
        expected = {entity.dxf.handle for block in self.cad.blocks for entity in block if entity.dxftype() == "MESH"}
        if self.covered != expected:
            raise ValueError(f"DXF meshes not accounted for: {sorted(expected - self.covered)}")
        self.gltf["animations"] = [self.animation]
        self.gltf["buffers"] = [{"byteLength": len(self.bin)}]
        header = json.dumps(self.gltf, separators=(",", ":"), allow_nan=False).encode("utf-8")
        header += b" " * (-len(header) % 4)
        blob = (struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(self.bin))
                + struct.pack("<I4s", len(header), b"JSON") + header
                + struct.pack("<I4s", len(self.bin), b"BIN\0") + self.bin)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(blob)
        print(f"{output}: {len(blob):,} bytes, {len(expected)} DXF meshes accounted for")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise SystemExit("Expected the verified AirCheck R02 DXF export")
    Export(args.source).export(args.output)
