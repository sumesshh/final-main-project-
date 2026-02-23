import os
import argparse
from mesh_processor import MeshProcessor

def batch_process(input_dir, output_dir):
    processor = MeshProcessor()
    
    if not os.path.exists(input_dir):
        print(f"Input directory not found: {input_dir}")
        return

    if not os.path.exists(output_dir):
        os.makedirs(output_dir)

    files = [f for f in os.listdir(input_dir) if f.lower().endswith('.ply')]
    print(f"Found {len(files)} PLY files in {input_dir}")

    for filename in files:
        input_path = os.path.join(input_dir, filename)
        output_filename = os.path.splitext(filename)[0] + ".glb"
        output_path = os.path.join(output_dir, output_filename)
        
        print(f"Processing {filename} -> {output_filename}")
        processor.process_file(input_path, output_path)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Batch process PLY files to GLB meshes.")
    parser.add_argument("--input_dir", default=".", help="Directory containing PLY files")
    parser.add_argument("--output_dir", default="../web/models", help="Directory to save GLB files")
    
    args = parser.parse_args()
    
    # Resolve paths relative to script location if needed, but defaults assume running from preprocessing/
    batch_process(args.input_dir, args.output_dir)
