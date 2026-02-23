import open3d as o3d
import numpy as np
import os

class MeshProcessor:
    def __init__(self, voxel_size=0.002, poisson_depth=9, target_triangles=100000, density_threshold_quantile=0.01, smoothing_iterations=10):
        self.voxel_size = voxel_size
        self.poisson_depth = poisson_depth
        self.target_triangles = target_triangles
        self.density_threshold_quantile = density_threshold_quantile
        self.smoothing_iterations = smoothing_iterations

    def load_point_cloud(self, file_path):
        print(f"Loading: {file_path}")
        pcd = o3d.io.read_point_cloud(file_path)
        if len(pcd.points) == 0:
            raise RuntimeError(f"PLY file is empty or not found: {file_path}")
        print(f"Original points: {len(pcd.points)}")
        return pcd

    def preprocess_point_cloud(self, pcd):
        # 1. Statistical Outlier Removal
        print("Removing statistical outliers...")
        pcd, _ = pcd.remove_statistical_outlier(nb_neighbors=30, std_ratio=1.5)

        # 2. Downsample
        print(f"Downsampling with voxel size: {self.voxel_size}")
        pcd = pcd.voxel_down_sample(self.voxel_size)
        
        # 3. Normals
        print("Estimating normals...")
        # Use a larger neighbor count for more robust normals
        pcd.estimate_normals(
            search_param=o3d.geometry.KDTreeSearchParamKNN(40)
        )
        pcd.orient_normals_consistent_tangent_plane(100)
        pcd.normalize_normals()
        return pcd

    def transfer_colors(self, mesh, pcd):
        if not pcd.has_colors():
            print("Original point cloud has no colors. Skipping color transfer.")
            return mesh
            
        print("Transferring colors from point cloud to mesh...")
        pcd_tree = o3d.geometry.KDTreeFlann(pcd)
        colors = []
        
        vertices = np.asarray(mesh.vertices)
        pcd_colors = np.asarray(pcd.colors)
        
        for i in range(len(vertices)):
            [_, idx, _] = pcd_tree.search_knn_vector_3d(vertices[i], 1)
            colors.append(pcd_colors[idx[0]])
            
        mesh.vertex_colors = o3d.utility.Vector3dVector(colors)
        return mesh

    def reconstruct_mesh(self, pcd):
        print(f"Running Poisson reconstruction (depth={self.poisson_depth})...")
        mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(
            pcd,
            depth=self.poisson_depth,
            width=0,
            scale=1.1,
            linear_fit=False
        )
        return mesh, densities

    def clean_mesh(self, mesh, densities):
        # 1. Remove low density vertices
        print(f"Removing low density vertices (quantile {self.density_threshold_quantile})...")
        densities = np.asarray(densities)
        threshold = np.quantile(densities, self.density_threshold_quantile)
        vertices_to_remove = densities < threshold
        mesh.remove_vertices_by_mask(vertices_to_remove)

        # 2. Robust Manifold Cleanup
        print("Performing aggressive manifold cleanup...")
        mesh.remove_degenerate_triangles()
        mesh.remove_duplicated_triangles()
        mesh.remove_duplicated_vertices()
        mesh.remove_non_manifold_edges()
        
        # 3. Handle Holes (Poisson usually produces watertight meshes, but cleanup can create holes)
        # Some Open3D versions use different methods for hole filling.
        print("Ensuring mesh is manifold and checking for holes...")
        mesh.remove_non_manifold_edges()
        
        # Vertex manifoldness is often improved by removing unreferenced vertices or 
        # using specific cleanup after non-manifold edge removal.
        if hasattr(mesh, 'remove_non_manifold_vertices'):
             mesh.remove_non_manifold_vertices()
        
        # If the user's version of Open3D doesn't have fill_holes, we can try to use
        # create_from_triangle_mesh_within_bounds or other techniques if available, 
        # but for now, we'll focus on the most stable manifold cleanup.
        if hasattr(mesh, 'fill_holes'):
            print("Filling holes...")
            mesh = mesh.fill_holes()
        else:
            print("fill_holes not available, relying on Poisson reconstruction and manifold cleanup.")
        
        # 4. Keep only largest connected component (Remove floating islands)
        print("Keeping largest connected component...")
        triangle_clusters, cluster_n_triangles, _ = mesh.cluster_connected_triangles()
        triangle_clusters = np.asarray(triangle_clusters)
        cluster_n_triangles = np.asarray(cluster_n_triangles)
        
        if len(cluster_n_triangles) > 0:
            largest_cluster_idx = cluster_n_triangles.argmax()
            triangles_to_remove = triangle_clusters != largest_cluster_idx
            mesh.remove_triangles_by_mask(triangles_to_remove)

        # 5. Final geometry cleanup
        mesh.remove_unreferenced_vertices()
        
        print(f"Mesh Quality Check:")
        print(f" - Is Edge Manifold: {mesh.is_edge_manifold()}")
        print(f" - Is Vertex Manifold: {mesh.is_vertex_manifold()}")
        print(f" - Is Watertight: {mesh.is_watertight()}")
        
        return mesh

    def simplify_mesh(self, mesh):
        # 1. Smoothing
        if self.smoothing_iterations > 0:
            print(f"Smoothing mesh ({self.smoothing_iterations} iterations)...")
            mesh = mesh.filter_smooth_taubin(number_of_iterations=self.smoothing_iterations)

        # 2. Decimation
        print(f"Simplifying mesh to {self.target_triangles} triangles...")
        mesh = mesh.simplify_quadric_decimation(self.target_triangles)
        
        # Ensure normals are updated after simplification
        mesh.compute_vertex_normals()
        return mesh

    def process_file(self, input_path, output_path):
        try:
            pcd = self.load_point_cloud(input_path)
            pcd = self.preprocess_point_cloud(pcd)
            
            mesh, densities = self.reconstruct_mesh(pcd)
            
            # Transfer colors before simplification but after reconstruction
            mesh = self.transfer_colors(mesh, pcd)
            
            # Clean and make manifold
            mesh = self.clean_mesh(mesh, densities)
            
            # Simplify
            mesh = self.simplify_mesh(mesh)
            
            # Final check and cleanup
            mesh.remove_duplicated_vertices()
            mesh.remove_duplicated_triangles()
            mesh.remove_degenerate_triangles()
            
            # Ensure output directory exists
            os.makedirs(os.path.dirname(output_path), exist_ok=True)
            
            print(f"Saving to: {output_path}")
            # Try to save as PLY first if it's GLB to ensureassimp doesn't fail during save, 
            # but user requested model so we keep GLB. Assimp issues usually happen on load.
            o3d.io.write_triangle_mesh(output_path, mesh)
            return True
        except Exception as e:
            print(f"Error processing {input_path}: {e}")
            import traceback
            traceback.print_exc()
            return False
