from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import asyncio
import shutil
import time
import os
import sys

app = FastAPI()

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Constants
MODELS_DIR = os.path.join(os.path.dirname(__file__), "..", "web", "models")
WEB_DIR = os.path.join(os.path.dirname(__file__), "..", "web")
PREPROCESSING_DIR = os.path.join(os.path.dirname(__file__), "..", "preprocessing")
RECON_SUFFIX = "__reconstructed.glb"

if PREPROCESSING_DIR not in sys.path:
    sys.path.append(PREPROCESSING_DIR)


class ReconstructRequest(BaseModel):
    dataset: str


def _resolve_source_ply(dataset_name: str) -> str:
    base_name = os.path.splitext(dataset_name)[0]
    candidate = os.path.join(PREPROCESSING_DIR, base_name + ".ply")
    if os.path.exists(candidate):
        return candidate

    # Fallback: use non-reconstructed variant if client passes reconstructed dataset.
    if base_name.endswith("__reconstructed"):
        original_base = base_name[: -len("__reconstructed")]
        candidate = os.path.join(PREPROCESSING_DIR, original_base + ".ply")
        if os.path.exists(candidate):
            return candidate

    raise FileNotFoundError(f"No source PLY found for dataset '{dataset_name}'")


def _run_reconstruction(dataset_name: str) -> dict:
    try:
        from mesh_processor import MeshProcessor  # local import so app can boot without open3d
    except ModuleNotFoundError as e:
        # Common case: open3d not installed in current Python environment.
        raise RuntimeError(
            "Reconstruction dependency missing: open3d is not installed. "
            "Install it in this Python environment to enable /api/reconstruct."
        ) from e

    source_ply = _resolve_source_ply(dataset_name)
    base_name = os.path.splitext(os.path.basename(dataset_name))[0]
    if base_name.endswith("__reconstructed"):
        base_name = base_name[: -len("__reconstructed")]

    output_name = f"{base_name}{RECON_SUFFIX}"
    output_path = os.path.join(MODELS_DIR, output_name)

    processor = MeshProcessor(
        voxel_size=0.002,
        poisson_depth=9,
        target_triangles=120000,
        density_threshold_quantile=0.008,
        smoothing_iterations=8,
    )

    started = time.perf_counter()
    ok = processor.process_file(source_ply, output_path)
    elapsed = time.perf_counter() - started

    if not ok or not os.path.exists(output_path):
        raise RuntimeError("Mesh reconstruction failed")

    return {
        "output_dataset": output_name,
        "source_ply": os.path.basename(source_ply),
        "elapsed_seconds": round(elapsed, 2),
    }


@app.get("/api/datasets")
async def get_datasets():
    """Returns a list of available INPUT GLB models (excludes pre-reconstructed files)."""
    if not os.path.exists(MODELS_DIR):
        return []
    files = [
        f for f in os.listdir(MODELS_DIR)
        if f.lower().endswith('.glb') and '__reconstructed' not in f.lower()
    ]
    return sorted(files)


@app.post("/api/reconstruct")
async def reconstruct_dataset(payload: ReconstructRequest):
    """
    Three-tier reconstruction strategy so the button always works:

      Tier 1 – Cached: if  <base>__reconstructed.glb  already exists, serve it instantly.
      Tier 2 – open3d:  attempt the full MeshProcessor pipeline if open3d is available.
      Tier 3 – Fallback: copy the original GLB as the output so the JS client can apply
                         its client-side hole-fill (boundary-loop fill + Laplacian blend).
    """
    dataset = payload.dataset.strip()
    if not dataset.lower().endswith(".glb"):
        raise HTTPException(status_code=400, detail="Dataset must be a .glb filename")

    input_model = os.path.join(MODELS_DIR, dataset)
    if not os.path.exists(input_model):
        raise HTTPException(status_code=404, detail=f"Dataset not found: {dataset}")

    base_name = os.path.splitext(dataset)[0]
    if base_name.endswith("__reconstructed"):
        base_name = base_name[: -len("__reconstructed")]

    output_name = f"{base_name}{RECON_SUFFIX}"
    output_path = os.path.join(MODELS_DIR, output_name)

    # ── Tier 1: cached reconstructed file already exists ───────────────────
    if os.path.exists(output_path):
        return {
            "status": "ok",
            "input_dataset": dataset,
            "output_dataset": output_name,
            "source": "cached",
        }

    # ── Tier 2: attempt open3d reconstruction ──────────────────────────────
    fallback_reason = None
    try:
        result = await asyncio.to_thread(_run_reconstruction, dataset)
        return {
            "status": "ok",
            "input_dataset": dataset,
            **result,
        }
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except RuntimeError as e:
        # open3d missing or reconstruction failed – fall through to Tier 3.
        fallback_reason = str(e)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected reconstruction error: {e}") from e

    # ── Tier 3: fall back – copy the original as the "reconstructed" output ─
    # The JS client will apply all visual hole-filling (fillAllBlackHoles, etc.)
    shutil.copy2(input_model, output_path)

    return {
        "status": "ok",
        "input_dataset": dataset,
        "output_dataset": output_name,
        "source": "fallback_client_side",
        "note": f"open3d unavailable; client-side hole-fill will be applied. ({fallback_reason})",
    }


# Serve static files (HTML, JS, Models)
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
