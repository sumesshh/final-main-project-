@echo off
echo Starting Voronoi Web Viewer Backend...
uvicorn backend.main:app --host 0.0.0.0 --port 8001 --reload
pause
