"""
fix_bunny_1400Y.py  —  Python 3.14 compatible (trimesh + numpy only)

Steps:
  1. Load bunny_raw(-1250Y).ply
  2. Filter points to Y >= -1400 → saves bunny_raw(-1400Y).ply
  3. Build a Poisson-style mesh via trimesh's voxel/convex approach, OR
     more robustly: just reconstruct from the point cloud using trimesh's
     ball-pivoting (requires no external deps).
  4. Detect ALL boundary loops (holes).
  5. Fill every hole with a dome cap + Laplacian smooth.
  6. Export as GLB into web/models/.
"""

import os
import sys
import struct
import numpy as np

try:
    import trimesh
    from trimesh import Trimesh
    from trimesh.repair import fill_holes
    from trimesh.grouping import group_rows
except ImportError:
    sys.exit("trimesh not found. Run:  python -m pip install trimesh")

# ─────────────────────────────────────────────────────────────────────────────
# Paths
# ─────────────────────────────────────────────────────────────────────────────
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SRC_PLY    = os.path.join(SCRIPT_DIR, "bunny_raw(-1250Y).ply")
OUT_PLY    = os.path.join(SCRIPT_DIR, "bunny_raw(-1400Y).ply")
OUT_GLB    = os.path.join(SCRIPT_DIR, "..", "web", "models", "bunny_raw(-1400Y).glb")

CUT_Y      = -1400        # keep points with Y >= this value


# ─────────────────────────────────────────────────────────────────────────────
# 1.  Read PLY manually (handles both ASCII and binary)
# ─────────────────────────────────────────────────────────────────────────────
def read_ply_raw(path):
    """Return (points, colors_or_None) as numpy arrays."""
    with open(path, "rb") as f:
        # Parse header
        header_lines = []
        while True:
            line = f.readline().decode("ascii", errors="ignore").strip()
            header_lines.append(line)
            if line == "end_header":
                break

        fmt       = "ascii"
        n_verts   = 0
        n_faces   = 0
        has_color = False
        prop_order = []

        for line in header_lines:
            if line.startswith("format"):
                if "binary_little" in line: fmt = "binary_little"
                elif "binary_big"  in line: fmt = "binary_big"
            elif line.startswith("element vertex"):
                n_verts = int(line.split()[-1])
            elif line.startswith("element face"):
                n_faces = int(line.split()[-1])
            elif line.startswith("property float") or line.startswith("property double"):
                prop_order.append(line.split()[-1])
            elif line.startswith("property uchar") or line.startswith("property uint8"):
                pname = line.split()[-1]
                prop_order.append(pname)
                if pname in ("red","green","blue"):
                    has_color = True

        # Determine which indices are x,y,z and rgb
        xyz_idx   = [prop_order.index(p) for p in ("x","y","z") if p in prop_order]
        rgb_idx   = [prop_order.index(p) for p in ("red","green","blue") if p in prop_order]
        float_props = [p for p in prop_order if p not in ("red","green","blue","alpha")]
        byte_props  = [p for p in prop_order if p in ("red","green","blue","alpha")]
        n_floats    = len(float_props)
        n_bytes     = len(byte_props)

        if fmt == "ascii":
            raw = []
            for _ in range(n_verts):
                parts = f.readline().decode().split()
                raw.append([float(x) for x in parts])
            raw = np.array(raw, dtype=np.float32)
        else:
            # Each vertex: n_floats x float32 + n_bytes x uint8
            per_vertex = n_floats * 4 + n_bytes
            data = f.read(n_verts * per_vertex)
            endian = "<" if fmt == "binary_little" else ">"
            rows   = []
            off    = 0
            for _ in range(n_verts):
                floats = struct.unpack_from(f"{endian}{n_floats}f", data, off)
                off   += n_floats * 4
                bvals  = struct.unpack_from(f"{n_bytes}B", data, off)
                off   += n_bytes
                rows.append(list(floats) + [b/255.0 for b in bvals])
            raw = np.array(rows, dtype=np.float32)

        # Extract xyz always at positions 0,1,2 (x y z are first props typically)
        pts  = raw[:, :3]
        cols = raw[:, n_floats:n_floats+3] if has_color else None
        return pts, cols


# ─────────────────────────────────────────────────────────────────────────────
# 2.  Load + filter to Y >= -1400
# ─────────────────────────────────────────────────────────────────────────────
print("=" * 60)
print(f"Loading: {SRC_PLY}")
pts_all, cols_all = read_ply_raw(SRC_PLY)
print(f"  Points: {len(pts_all)}")
print(f"  Y range: {pts_all[:,1].min():.1f} → {pts_all[:,1].max():.1f}")

mask = pts_all[:, 1] >= CUT_Y
pts   = pts_all[mask]
cols  = cols_all[mask] if cols_all is not None else None
print(f"  After cut (Y >= {CUT_Y}): {len(pts)} points")


# ─────────────────────────────────────────────────────────────────────────────
# 3.  Save filtered PLY
# ─────────────────────────────────────────────────────────────────────────────
pc = trimesh.PointCloud(vertices=pts, colors=(cols * 255).astype(np.uint8) if cols is not None else None)
pc.export(OUT_PLY)
print(f"  Saved PLY → {OUT_PLY}")


# ─────────────────────────────────────────────────────────────────────────────
# 4.  Load the existing processed GLB for -1250Y and adapt it
#     Strategy: load the existing GLB mesh, then simulate the -1400Y cut
#     by removing geometry below that Y, then fill the resulting hole.
# ─────────────────────────────────────────────────────────────────────────────
SRC_GLB_1250 = os.path.join(SCRIPT_DIR, "..", "web", "models", "bunny_raw(-1250Y).glb")

print(f"\nLoading existing GLB: {SRC_GLB_1250}")
scene = trimesh.load(SRC_GLB_1250, force="scene")

# Merge all meshes into one
if isinstance(scene, trimesh.Scene):
    meshes = [g for g in scene.geometry.values() if isinstance(g, trimesh.Trimesh)]
    if len(meshes) == 0:
        sys.exit("No mesh found in GLB!")
    mesh = trimesh.util.concatenate(meshes)
else:
    mesh = scene

print(f"  Loaded mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} tris")
print(f"  Y range of mesh: {mesh.vertices[:,1].min():.4f} → {mesh.vertices[:,1].max():.4f}")


# ─────────────────────────────────────────────────────────────────────────────
# 5.  Determine the -1400Y cut threshold in mesh coordinates
#     The raw PLY Y range maps to the mesh Y range — compute scale factor
# ─────────────────────────────────────────────────────────────────────────────
raw_y_min  = pts_all[:,1].min()        # raw coord lower bound
raw_y_max  = pts_all[:,1].max()        # raw coord upper bound (approx)
mesh_y_min = mesh.vertices[:,1].min()
mesh_y_max = mesh.vertices[:,1].max()

raw_range  = raw_y_max - raw_y_min
mesh_range = mesh_y_max - mesh_y_min

# Map CUT_Y=-1400 from raw space to mesh space
# The -1250Y mesh was cut at raw Y=-1250; the mesh bottom ≈ mesh_y_min
# So the additional cut at -1400 (150 units deeper) in raw → proportional in mesh
raw_cut_1250 = -1250.0
raw_cut_1400 = -1400.0
raw_span     = raw_y_max - raw_cut_1250      # raw units in existing mesh
mesh_span    = mesh_y_max - mesh_y_min

# Additional depth = 150 raw units → in mesh units:
raw_extra  = raw_cut_1250 - raw_cut_1400     # = 150
mesh_extra = raw_extra * (mesh_span / raw_span)
mesh_cut_y = mesh_y_min + mesh_extra          # new cut line in mesh Y

print(f"\n  Raw cut -1400 maps to mesh Y ≈ {mesh_cut_y:.4f}")

# Remove faces that have ANY vertex below mesh_cut_y
verts  = mesh.vertices
faces  = mesh.faces
v_mask = verts[:, 1] < mesh_cut_y           # True for vertices to remove

# A face is removed when ALL 3 vertices are below cut (conservative — removes less)
# Actually remove face if ANY vertex is below cut (matches a flat cut):
face_remove = np.any(v_mask[faces], axis=1)
keep_faces  = faces[~face_remove]

cut_mesh = trimesh.Trimesh(vertices=verts.copy(), faces=keep_faces, process=False)
cut_mesh.remove_unreferenced_vertices()
cut_mesh.process()
print(f"  After cut: {len(cut_mesh.vertices)} verts, {len(cut_mesh.faces)} tris")


# ─────────────────────────────────────────────────────────────────────────────
# HELPER — find all boundary loops
# ─────────────────────────────────────────────────────────────────────────────
def get_boundary_loops(mesh):
    """Return list of ordered vertex-index arrays for each boundary loop."""
    from collections import defaultdict

    tris    = mesh.faces
    edge_ct = defaultdict(int)
    for tri in tris:
        for i in range(3):
            a, b = int(tri[i]), int(tri[(i+1)%3])
            edge_ct[(min(a,b), max(a,b))] += 1

    bnd_edges = [(a,b) for (a,b),c in edge_ct.items() if c == 1]
    if not bnd_edges:
        return []

    adj = defaultdict(set)
    for a,b in bnd_edges:
        adj[a].add(b)
        adj[b].add(a)

    visited, loops = set(), []
    for start in list(adj):
        if start in visited:
            continue
        loop, cur, prev = [start], start, None
        visited.add(start)
        while True:
            nbs = adj[cur] - ({prev} if prev else set()) - visited
            if not nbs:
                break
            prev = cur
            cur  = nbs.pop()
            visited.add(cur)
            loop.append(cur)
        if len(loop) >= 3:
            loops.append(loop)
    return loops


# ─────────────────────────────────────────────────────────────────────────────
# HELPER — dome-cap fill + Laplacian smooth on new verts
# ─────────────────────────────────────────────────────────────────────────────
def fill_hole_dome(mesh, loop, n_rings=14, smooth_iter=60, lam=0.5):
    verts = mesh.vertices.tolist()
    faces = mesh.faces.tolist()

    bnd_pts  = np.array([verts[i] for i in loop])
    centroid = bnd_pts.mean(axis=0)
    n        = len(loop)

    vertex_colors = None
    if mesh.visual is not None and hasattr(mesh.visual, 'vertex_colors') and mesh.visual.vertex_colors is not None:
        vc = np.array(mesh.visual.vertex_colors, dtype=np.float32) / 255.0
        avg_col = vc[loop].mean(axis=0)
        vertex_colors = vc.tolist()

    new_vert_rings = []

    for ring in range(1, n_rings + 1):
        t        = ring / n_rings
        ring_ids = []
        if ring < n_rings:
            for bv in bnd_pts:
                pt = ((1.0 - t) * bv + t * centroid).tolist()
                vi = len(verts)
                verts.append(pt)
                if vertex_colors is not None:
                    vertex_colors.append(avg_col.tolist())
                ring_ids.append(vi)
        else:
            vi = len(verts)
            verts.append(centroid.tolist())
            if vertex_colors is not None:
                vertex_colors.append(avg_col.tolist())
            ring_ids.append(vi)
        new_vert_rings.append(ring_ids)

    # Stitch rings with triangles
    prev_ring = loop
    for ring_ids in new_vert_rings:
        curr_ring = ring_ids
        nr, nc    = len(prev_ring), len(curr_ring)
        if nc == 1:
            apex = curr_ring[0]
            for i in range(nr):
                a = prev_ring[i]
                b = prev_ring[(i+1) % nr]
                faces.append([a, b, apex])
        else:
            for i in range(nr):
                a = prev_ring[i]
                b = prev_ring[(i+1) % nr]
                c = curr_ring[(i+1) % nc]
                d = curr_ring[i % nc]
                faces.append([a, b, c])
                faces.append([a, c, d])
        prev_ring = curr_ring

    # Rebuild mesh
    vA = np.array(verts,  dtype=np.float64)
    fA = np.array(faces,  dtype=np.int32)
    new_mesh = trimesh.Trimesh(vertices=vA, faces=fA, process=False)
    if vertex_colors is not None:
        vc_arr = (np.array(vertex_colors) * 255).astype(np.uint8)
        new_mesh.visual = trimesh.visual.ColorVisuals(mesh=new_mesh, vertex_colors=vc_arr)

    # Laplacian smoothing on new vertices only
    first_new = min(v for ring in new_vert_rings for v in ring)
    v = np.array(new_mesh.vertices, dtype=np.float64)

    # Build adjacency for smoothing
    from collections import defaultdict
    adj = defaultdict(set)
    for tri in new_mesh.faces:
        for i in range(3):
            a, b = int(tri[i]), int(tri[(i+1)%3])
            adj[a].add(b); adj[b].add(a)

    for _ in range(smooth_iter):
        v_new = v.copy()
        for vi in range(first_new, len(v)):
            nb = list(adj[vi])
            if nb:
                v_new[vi] = (1 - lam) * v[vi] + lam * v[nb].mean(axis=0)
        v = v_new

    new_mesh.vertices = v
    return new_mesh


# ─────────────────────────────────────────────────────────────────────────────
# HELPER — largest connected component (pure Python BFS, no scipy)
# ─────────────────────────────────────────────────────────────────────────────
def largest_component(mesh):
    from collections import defaultdict, deque
    faces = mesh.faces
    # Build vertex → face adjacency
    v2f = defaultdict(list)
    for fi, tri in enumerate(faces):
        for v in tri:
            v2f[int(v)].append(fi)
    # Face → face adjacency via shared vertices
    f2f = defaultdict(set)
    for fi, tri in enumerate(faces):
        for v in tri:
            for fj in v2f[int(v)]:
                if fj != fi:
                    f2f[fi].add(fj)
    # BFS to find largest component
    visited   = [False] * len(faces)
    best_comp = []
    for start in range(len(faces)):
        if visited[start]:
            continue
        comp, q = [], deque([start])
        while q:
            f = q.popleft()
            if visited[f]: continue
            visited[f] = True
            comp.append(f)
            for nb in f2f[f]:
                if not visited[nb]:
                    q.append(nb)
        if len(comp) > len(best_comp):
            best_comp = comp
    keep_faces = mesh.faces[best_comp]
    new_mesh   = trimesh.Trimesh(vertices=mesh.vertices.copy(),
                                  faces=keep_faces, process=False)
    # Preserve vertex colors if present
    try:
        vc = np.array(mesh.visual.vertex_colors)
        if vc is not None and len(vc) == len(mesh.vertices):
            new_mesh.visual = trimesh.visual.ColorVisuals(
                mesh=new_mesh, vertex_colors=vc)
    except Exception:
        pass
    new_mesh.remove_unreferenced_vertices()
    return new_mesh


# ─────────────────────────────────────────────────────────────────────────────
# 6.  Fill ALL holes in the cut mesh
# ─────────────────────────────────────────────────────────────────────────────
work = cut_mesh
loops = get_boundary_loops(work)
print(f"\n[Holes] Found {len(loops)} boundary loop(s)")

for idx, loop in enumerate(loops):
    vp   = work.vertices[loop]
    print(f"  Loop {idx}: {len(loop)} verts  "
          f"Y=[{vp[:,1].min():.4f}, {vp[:,1].max():.4f}]  → filling …")
    work = fill_hole_dome(work, loop, n_rings=14, smooth_iter=60)
    # Cleanup after each fill
    work.remove_unreferenced_vertices()
    # Keep only largest component (no scipy)
    work = largest_component(work)
    print(f"    → {len(work.vertices)} verts, {len(work.faces)} tris")


# ─────────────────────────────────────────────────────────────────────────────
# 7.  Smooth the whole mesh lightly (Laplacian)
# ─────────────────────────────────────────────────────────────────────────────
print("\n[Smooth] Applying light Laplacian smoothing to whole mesh …")
try:
    trimesh.smoothing.filter_laplacian(work, lamb=0.3, iterations=5, volume_constraint=True)
except Exception as e:
    try:
        work = trimesh.smoothing.filter_laplacian(work, lamb=0.3, iterations=5)
    except Exception as e2:
        print(f"  (smoothing skipped: {e2})")


# ─────────────────────────────────────────────────────────────────────────────
# 8.  Export GLB
# ─────────────────────────────────────────────────────────────────────────────
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
print(f"\n[Save] Exporting GLB → {OUT_GLB}")
work.export(OUT_GLB)
print(f"Done ✓  ({len(work.vertices)} verts, {len(work.faces)} tris)")
