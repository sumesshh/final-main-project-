# Voronoi Surface Viewer

A high-performance pipeline for reconstructing and visualizing 3D surfaces from point cloud data.



## Overview

This project provides an end-to-end solution for processing raw 3D scan data (`.ply` point clouds) and rendering them in a modern web interface. It addresses common 3D scanning issues—noise, outliers, and holes—by applying advanced reconstruction algorithms to generate clean, watertight meshes optimized for the web.

## Key Features

### 🛠️ Advanced Mesh Processing
- **Statistical Outlier Removal**: Automatically cleans noisy scan data.
- **Poisson Surface Reconstruction**: Generates smooth, watertight (manifold) meshes from point clouds.
- **Smart Filtering**: Removes floating artifacts while preserving the main object.
- **Web Optimization**: Decimates meshes to ~100k triangles and converts them to compressed **GLB** format.

### 🚀 Modern Web Viewer
- **Tech Stack**: Three.js + Vanilla JS (ES Modules).
- **Dark Mode UI**: Professional "Glassmorphism" design.
- **Interactive Tools**:
    - Wireframe Toggle (inspect topology)
    - Auto-Rotation
    - Real-time Metadata (Vertex/Triangle counts)
- **Dynamic Loading**: Fetches available models from the backend API.

### ⚡ Backend
- **FastAPI**: Serves the application and provides a REST API for dataset management.
- **High Performance**: Asynchronous request handling with Uvicorn.

## Installation

1.  **Clone the repository**:
    ```bash
    git clone https://github.com/yourusername/voronoi-web-viewer.git
    cd voronoi-web-viewer
    ```

2.  **Install Dependencies**:
    ```bash
    pip install open3d numpy fastapi uvicorn
    ```

## Usage

### 1. Process Data
Place your `.ply` files in the `preprocessing/` folder and run:
```bash
python preprocessing/batch_process.py
```
This will generate optimized `.glb` models in `web/models/`.

### 2. Start the Server
Run the provided start script or use uvicorn directly:
```bash
# Windows
run.bat

# Manual
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

### 3. View
Open your browser to `http://localhost:8000`.

## Project Structure

```
├── backend/            # FastAPI server logic
│   └── main.py
├── preprocessing/      # Python scripts for mesh generation
│   ├── mesh_processor.py   # Core algorithms (Open3D)
│   └── batch_process.py    # Automation script
├── web/                # Frontend assets
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   └── models/         # Generated GLB files
└── run.bat             # One-click start script
```

## Technologies
- **Python** (Open3D, NumPy, FastAPI)
- **JavaScript** (Three.js)
- **HTML/CSS** (Modern Layouts, Glassmorphism)
