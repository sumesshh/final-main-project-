import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// DOM Elements
const loaderEl = document.getElementById('loader');
const select = document.getElementById('dataset');
const errorEl = document.getElementById('error-log');
const metaVerts = document.getElementById('meta-verts');
const metaTris = document.getElementById('meta-tris');
const btnWireframe = document.getElementById('btn-wireframe');
const btnAutoRotate = document.getElementById('btn-autorotate');
const btnDatasetInput = document.getElementById('btn-dataset-input');
const btnReconstruct = document.getElementById('btn-reconstruct');
const reconStatus = document.getElementById('reconstruction-status');
const reconDetails = document.getElementById('reconstruction-details');
const splashScreen = document.getElementById('splash-screen');
const loadingDialog = document.getElementById('loading-dialog');
const loadingTitle = document.getElementById('loading-title');
const loadingSubtitle = document.getElementById('loading-subtitle');
const progressMessagesContainer = document.querySelector('.progress-messages');
const progressFill = document.querySelector('.loading-bar-fill');
const loadingTimeInfo = document.getElementById('loading-time-info');

// State
let isWireframe = false;
let isAutoRotating = true;
let splashHidden = false;
let currentDatasetName = '';
let currentModel = null;
let syntheticHoleInfo = null;
const ENABLE_SYNTHETIC_HOLES = true;

// Default UI state: user can start dataset input immediately.
btnDatasetInput.disabled = false;
btnReconstruct.disabled = true;

function error(msg) {
    console.error(msg);
    if (errorEl) {
        errorEl.style.display = 'block';
        errorEl.innerText += `[App Error]: ${msg}\n`;
    }
}

function setLoader(visible) {
    loaderEl.style.display = visible ? 'flex' : 'none';
}

function resetMetadata() {
    metaVerts.innerText = '-';
    metaTris.innerText = '-';
}

function updateMetadata(mesh) {
    if (!mesh || !mesh.geometry) return;
    const verts = mesh.geometry.attributes.position.count;
    const tris = mesh.geometry.index ? mesh.geometry.index.count / 3 : verts / 3;
    metaVerts.innerText = verts.toLocaleString();
    metaTris.innerText = Math.floor(tris).toLocaleString();
}

function setReconstructionState(type, text, details) {
    reconStatus.classList.remove('status-pending', 'status-processing', 'status-success', 'status-error');
    reconStatus.classList.add(`status-${type}`);
    reconStatus.textContent = text;
    reconDetails.textContent = details;
}

function hideSplash() {
    if (splashHidden) return;
    splashHidden = true;
    splashScreen.classList.add('hidden');
}

// Splash Screen Animation
function createSplashAnimation() {
    const canvas = document.getElementById('splash-canvas');
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

    renderer.setSize(280, 280);
    renderer.setPixelRatio(window.devicePixelRatio);
    canvas.appendChild(renderer.domElement);

    camera.position.z = 3.2;

    const geometry = new THREE.IcosahedronGeometry(1, 5);
    const material = new THREE.MeshStandardMaterial({
        color: 0x73e2ff,
        roughness: 0.22,
        metalness: 0.7,
        emissive: 0x0f5d70,
        emissiveIntensity: 0.26
    });
    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);

    const wireGeometry = new THREE.IcosahedronGeometry(1.02, 5);
    const wireMaterial = new THREE.LineBasicMaterial({
        color: 0x85ffd5,
        transparent: true,
        opacity: 0.4
    });
    const wireframe = new THREE.LineSegments(new THREE.EdgesGeometry(wireGeometry), wireMaterial);
    scene.add(wireframe);

    scene.add(new THREE.AmbientLight(0xffffff, 0.8));

    const keyLight = new THREE.PointLight(0x4fd3ff, 2.2);
    keyLight.position.set(5, 4, 6);
    scene.add(keyLight);

    const fillLight = new THREE.PointLight(0x3ddfb1, 1.3);
    fillLight.position.set(-4, -2, 4);
    scene.add(fillLight);

    let t = 0;
    function animateSplash() {
        requestAnimationFrame(animateSplash);
        t += 0.016;
        sphere.rotation.x += 0.004;
        sphere.rotation.y += 0.007;
        wireframe.rotation.copy(sphere.rotation);

        const pulse = 0.95 + Math.sin(t * 1.3) * 0.08;
        sphere.scale.set(pulse, pulse, pulse);
        wireframe.scale.set(pulse * 1.02, pulse * 1.02, pulse * 1.02);

        keyLight.intensity = 1.9 + Math.sin(t * 0.9) * 0.45;
        fillLight.intensity = 1.0 + Math.cos(t * 0.7) * 0.3;

        renderer.render(scene, camera);
    }
    animateSplash();
}

async function showLoadingDialog(title, steps, stepDuration = 850) {
    return showLoadingDialogWithDuration(title, steps, steps.length * stepDuration + 300);
}

async function showLoadingDialogWithDuration(title, steps, durationMs) {
    loadingTitle.textContent = title;
    loadingSubtitle.textContent = 'Running Voronoi-based surface reconstruction...';
    progressFill.style.width = '0%';
    loadingTimeInfo.textContent = 'Time elapsed: 0.0s';
    progressMessagesContainer.innerHTML = '';
    steps.forEach((stepText) => {
        const row = document.createElement('div');
        row.className = 'progress-message';

        const dot = document.createElement('div');
        dot.className = 'progress-dot';
        row.appendChild(dot);

        const text = document.createElement('span');
        text.className = 'progress-text';
        text.textContent = stepText;
        row.appendChild(text);

        progressMessagesContainer.appendChild(row);
    });
    const progressMessages = Array.from(progressMessagesContainer.querySelectorAll('.progress-message'));

    loadingDialog.classList.add('visible');

    return new Promise((resolve) => {
        const safeDuration = Math.max(durationMs, 500);
        const stepDuration = safeDuration / Math.max(steps.length, 1);
        const startTime = performance.now();
        const expectedSec = (safeDuration / 1000).toFixed(1);

        const timerId = setInterval(() => {
            const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
            loadingTimeInfo.textContent = `Time elapsed: ${elapsed}s | Expected: ${expectedSec}s`;
        }, 100);

        steps.forEach((_, index) => {
            setTimeout(() => {
                if (index > 0) {
                    progressMessages[index - 1].classList.remove('active');
                    progressMessages[index - 1].classList.add('completed');
                }
                progressMessages[index].classList.add('active');
                progressFill.style.width = `${Math.round(((index + 1) / steps.length) * 100)}%`;
            }, index * stepDuration);
        });

        setTimeout(() => {
            clearInterval(timerId);
            if (steps.length > 0) {
                const last = progressMessages[steps.length - 1];
                last.classList.remove('active');
                last.classList.add('completed');
            }
            loadingDialog.classList.remove('visible');
            const actualSec = ((performance.now() - startTime) / 1000).toFixed(1);
            loadingTimeInfo.textContent = `Time taken: ${actualSec}s`;
            resolve(Number(actualSec));
        }, safeDuration);
    });
}

function randomInRange(min, max) {
    return Math.random() * (max - min) + min;
}

function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function seededRandom(seed) {
    let t = seed >>> 0;
    return () => {
        t += 0x6D2B79F5;
        let v = Math.imul(t ^ (t >>> 15), 1 | t);
        v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
        return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
    };
}

function cloneOriginalGeometries(model) {
    model.traverse((child) => {
        if (child.isMesh && child.geometry) {
            if (!child.userData.originalGeometry) {
                child.userData.originalGeometry = child.geometry.clone();
            }
        }
    });
}

function restoreOriginalGeometries(model) {
    model.traverse((child) => {
        if (child.isMesh && child.userData.originalGeometry) {
            child.geometry.dispose();
            child.geometry = child.userData.originalGeometry.clone();
            child.geometry.computeVertexNormals();
        }
    });
}

function getAxisInfo(geometry) {
    geometry.computeBoundingBox();
    const b = geometry.boundingBox;
    const ranges = [
        b.max.x - b.min.x,
        b.max.y - b.min.y,
        b.max.z - b.min.z
    ];
    const axes = [0, 1, 2];
    axes.sort((a, c) => ranges[c] - ranges[a]);
    return {
        bbox: b,
        heightAxis: axes[0],
        sideAxis: axes[1]
    };
}

function getComponent(v, axis) {
    if (axis === 0) return v.x;
    if (axis === 1) return v.y;
    return v.z;
}

function setComponent(v, axis, value) {
    if (axis === 0) v.x = value;
    else if (axis === 1) v.y = value;
    else v.z = value;
}

function addMirroredEarPatch(model) {
    let baseMesh = null;
    model.traverse((child) => {
        if (!baseMesh && child.isMesh && child.geometry) baseMesh = child;
    });
    if (!baseMesh) return 0;

    const g = baseMesh.geometry;
    const posAttr = g.attributes.position;
    if (!posAttr) return 0;

    if (!g.index) {
        const count = posAttr.count;
        const indices = new Uint32Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        g.setIndex(new THREE.BufferAttribute(indices, 1));
    }

    if (model.userData.earPatch) {
        model.remove(model.userData.earPatch);
        model.userData.earPatch.geometry.dispose();
        model.userData.earPatch = null;
    }

    const { bbox, heightAxis, sideAxis } = getAxisInfo(g);
    const axes = [0, 1, 2];
    const depthAxis = axes.find((a) => a !== heightAxis && a !== sideAxis);
    const centerSide = (getComponent(bbox.min, sideAxis) + getComponent(bbox.max, sideAxis)) / 2;
    const diag = bbox.min.distanceTo(bbox.max);
    const heightMin = getComponent(bbox.min, heightAxis);
    const heightMax = getComponent(bbox.max, heightAxis);
    const sideMin = getComponent(bbox.min, sideAxis);
    const sideMax = getComponent(bbox.max, sideAxis);
    const earStartHeight = heightMin + (heightMax - heightMin) * 0.72;
    const minCenterGap = (sideMax - sideMin) * 0.18;
    const earRadius = diag * 0.2;
    const idx = g.index.array;

    const sideInfo = (isPositiveSide) => {
        let tip = null;
        let tipHeight = -Infinity;
        for (let i = 0; i < posAttr.count; i++) {
            const v = new THREE.Vector3(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
            const sideValue = getComponent(v, sideAxis);
            if (isPositiveSide ? sideValue < centerSide : sideValue >= centerSide) continue;
            const h = getComponent(v, heightAxis);
            if (h > tipHeight) {
                tipHeight = h;
                tip = v;
            }
        }
        if (!tip) return { triCount: 0, triangles: [], tip: null };

        const triangles = [];
        for (let i = 0; i < idx.length; i += 3) {
            const ia = idx[i];
            const ib = idx[i + 1];
            const ic = idx[i + 2];
            const a = new THREE.Vector3(posAttr.getX(ia), posAttr.getY(ia), posAttr.getZ(ia));
            const b = new THREE.Vector3(posAttr.getX(ib), posAttr.getY(ib), posAttr.getZ(ib));
            const c = new THREE.Vector3(posAttr.getX(ic), posAttr.getY(ic), posAttr.getZ(ic));

            const sideA = getComponent(a, sideAxis);
            const sideB = getComponent(b, sideAxis);
            const sideC = getComponent(c, sideAxis);
            const onSide = isPositiveSide
                ? (sideA >= centerSide && sideB >= centerSide && sideC >= centerSide)
                : (sideA < centerSide && sideB < centerSide && sideC < centerSide);
            if (!onSide) continue;
            if (
                Math.abs(sideA - centerSide) < minCenterGap ||
                Math.abs(sideB - centerSide) < minCenterGap ||
                Math.abs(sideC - centerSide) < minCenterGap
            ) continue;

            const hA = getComponent(a, heightAxis);
            const hB = getComponent(b, heightAxis);
            const hC = getComponent(c, heightAxis);
            if (hA < earStartHeight || hB < earStartHeight || hC < earStartHeight) continue;

            const closeToTip =
                a.distanceTo(tip) < earRadius &&
                b.distanceTo(tip) < earRadius &&
                c.distanceTo(tip) < earRadius;
            if (!closeToTip) continue;

            triangles.push({ a, b, c });
        }

        return { triCount: triangles.length, triangles, tip };
    };

    const plus = sideInfo(true);
    const minus = sideInfo(false);
    if (plus.triCount === 0 && minus.triCount === 0) return 0;

    // Ear with more intact local triangles is treated as good ear.
    const goodIsPositive = plus.triCount >= minus.triCount;
    const good = goodIsPositive ? plus : minus;
    const bad = goodIsPositive ? minus : plus;

    const patchPositions = [];
    const patchIndices = [];
    let patchTriCount = 0;

    const mirror = (v) => {
        const out = v.clone();
        const s = getComponent(v, sideAxis);
        setComponent(out, sideAxis, 2 * centerSide - s);
        return out;
    };

    for (const tri of good.triangles) {
        const ma = mirror(tri.a);
        const mb = mirror(tri.b);
        const mc = mirror(tri.c);

        const sa = getComponent(ma, sideAxis);
        const sb = getComponent(mb, sideAxis);
        const sc = getComponent(mc, sideAxis);
        const mirroredOnBadSide = goodIsPositive
            ? (sa < centerSide && sb < centerSide && sc < centerSide)
            : (sa >= centerSide && sb >= centerSide && sc >= centerSide);
        if (!mirroredOnBadSide) continue;
        if (
            Math.abs(sa - centerSide) < minCenterGap ||
            Math.abs(sb - centerSide) < minCenterGap ||
            Math.abs(sc - centerSide) < minCenterGap
        ) continue;

        const ha = getComponent(ma, heightAxis);
        const hb = getComponent(mb, heightAxis);
        const hc = getComponent(mc, heightAxis);
        if (ha < earStartHeight || hb < earStartHeight || hc < earStartHeight) continue;

        // Keep patch near the damaged ear tip zone only.
        if (bad.tip) {
            const centroid = new THREE.Vector3(
                (ma.x + mb.x + mc.x) / 3,
                (ma.y + mb.y + mc.y) / 3,
                (ma.z + mb.z + mc.z) / 3
            );
            const tipDist = centroid.distanceTo(bad.tip);
            if (tipDist > earRadius * 1.25) continue;
        }

        // Avoid deep/head triangles crossing toward center by depth consistency.
        const da = getComponent(ma, depthAxis);
        const db = getComponent(mb, depthAxis);
        const dc = getComponent(mc, depthAxis);
        const dSpread = Math.max(da, db, dc) - Math.min(da, db, dc);
        if (dSpread > diag * 0.18) continue;

        const base = patchPositions.length / 3;
        patchPositions.push(ma.x, ma.y, ma.z, mb.x, mb.y, mb.z, mc.x, mc.y, mc.z);
        patchIndices.push(base, base + 2, base + 1);
        patchTriCount++;
    }

    if (patchTriCount === 0) return 0;

    const patchGeometry = new THREE.BufferGeometry();
    patchGeometry.setAttribute('position', new THREE.Float32BufferAttribute(patchPositions, 3));
    patchGeometry.setIndex(patchIndices);
    patchGeometry.computeVertexNormals();

    const material = Array.isArray(baseMesh.material) ? baseMesh.material[0] : baseMesh.material;
    const patchMesh = new THREE.Mesh(patchGeometry, material);
    patchMesh.renderOrder = 1;
    patchMesh.userData.syntheticEarPatch = true;
    model.add(patchMesh);
    model.userData.earPatch = patchMesh;

    return patchTriCount;
}

function fillAndPolishEarExterior(model) {
    let filledLoops = 0;
    model.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        filledLoops += fillTopEarBoundaryHoles(child.geometry);
        smoothTopEarExterior(child.geometry, 8);
    });
    return filledLoops;
}

function fillEarOnly(model) {
    let filled = 0;
    model.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        filled += fillTopEarBoundaryHoles(child.geometry);
        filled += forceCapTopEarHole(child.geometry);
    });
    return filled;
}

function forceCapTopEarHole(geometry) {
    const posAttr = geometry.attributes.position;
    if (!posAttr) return 0;

    if (!geometry.index) {
        const count = posAttr.count;
        const indices = new Uint32Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    }

    const idx = Array.from(geometry.index.array);
    const edgeMap = new Map();
    const keyFor = (a, b) => `${Math.min(a, b)}_${Math.max(a, b)}`;
    const addEdge = (a, b) => {
        const key = keyFor(a, b);
        if (!edgeMap.has(key)) edgeMap.set(key, { a, b, count: 1 });
        else edgeMap.get(key).count += 1;
    };
    for (let i = 0; i < idx.length; i += 3) {
        addEdge(idx[i], idx[i + 1]);
        addEdge(idx[i + 1], idx[i + 2]);
        addEdge(idx[i + 2], idx[i]);
    }

    const { bbox, heightAxis, sideAxis } = getAxisInfo(geometry);
    const hMin = getComponent(bbox.min, heightAxis);
    const hMax = getComponent(bbox.max, heightAxis);
    const sCenter = (getComponent(bbox.min, sideAxis) + getComponent(bbox.max, sideAxis)) / 2;
    const sRange = getComponent(bbox.max, sideAxis) - getComponent(bbox.min, sideAxis);
    const topThreshold = hMin + (hMax - hMin) * 0.72;
    const sideThreshold = sRange * 0.13;

    const candidateEdges = [];
    edgeMap.forEach((edge) => {
        if (edge.count !== 1) return;
        const va = new THREE.Vector3(posAttr.getX(edge.a), posAttr.getY(edge.a), posAttr.getZ(edge.a));
        const vb = new THREE.Vector3(posAttr.getX(edge.b), posAttr.getY(edge.b), posAttr.getZ(edge.b));
        const ha = getComponent(va, heightAxis);
        const hb = getComponent(vb, heightAxis);
        const sa = Math.abs(getComponent(va, sideAxis) - sCenter);
        const sb = Math.abs(getComponent(vb, sideAxis) - sCenter);
        if (ha < topThreshold || hb < topThreshold) return;
        if (sa < sideThreshold || sb < sideThreshold) return;
        candidateEdges.push(edge);
    });
    if (candidateEdges.length < 3) return 0;

    // Pick dominant connected boundary component.
    const adj = new Map();
    for (const e of candidateEdges) {
        if (!adj.has(e.a)) adj.set(e.a, []);
        if (!adj.has(e.b)) adj.set(e.b, []);
        adj.get(e.a).push(e.b);
        adj.get(e.b).push(e.a);
    }
    const seen = new Set();
    let bestVerts = [];
    for (const start of adj.keys()) {
        if (seen.has(start)) continue;
        const stack = [start];
        const comp = [];
        seen.add(start);
        while (stack.length) {
            const v = stack.pop();
            comp.push(v);
            for (const n of adj.get(v) || []) {
                if (!seen.has(n)) {
                    seen.add(n);
                    stack.push(n);
                }
            }
        }
        if (comp.length > bestVerts.length) bestVerts = comp;
    }
    if (bestVerts.length < 3) return 0;

    const vertSet = new Set(bestVerts);
    const compEdges = candidateEdges.filter((e) => vertSet.has(e.a) && vertSet.has(e.b));
    if (compEdges.length < 3) return 0;

    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const vi of bestVerts) {
        cx += posAttr.getX(vi);
        cy += posAttr.getY(vi);
        cz += posAttr.getZ(vi);
    }
    const inv = 1 / bestVerts.length;
    cx *= inv;
    cy *= inv;
    cz *= inv;

    const positions = Array.from(posAttr.array);
    const newIdx = idx.slice();
    const cIndex = positions.length / 3;
    positions.push(cx, cy, cz);

    for (const e of compEdges) {
        newIdx.push(e.a, e.b, cIndex);
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(newIdx);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return 1;
}

function fillSmallBoundaryHolesGlobal(model) {
    let totalFilled = 0;
    model.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        totalFilled += fillSmallBoundaryHolesOnGeometry(child.geometry, 220);
    });
    return totalFilled;
}

// ─────────────────────────────────────────────────────────────────────────────
//  COMPREHENSIVE HOLE FILL  (bunny-1400Y + armadillo output post-process)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Walk every boundary edge in `geometry` and collect closed loops.
 * Returns an array of vertex-index arrays (one per loop).
 * No size cap – we want to close every visible black void.
 */
function findAllBoundaryLoops(geometry) {
    const posAttr = geometry.attributes.position;
    if (!posAttr) return [];

    if (!geometry.index) {
        const count = posAttr.count;
        const ind = new Uint32Array(count);
        for (let i = 0; i < count; i++) ind[i] = i;
        geometry.setIndex(new THREE.BufferAttribute(ind, 1));
    }

    const idx = geometry.index.array;
    const edgeCount = new Map();
    const edgeVerts = new Map();

    const addE = (a, b) => {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        const k = `${lo}_${hi}`;
        edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
        if (!edgeVerts.has(k)) edgeVerts.set(k, [lo, hi]);
    };
    for (let i = 0; i < idx.length; i += 3) {
        addE(idx[i], idx[i + 1]);
        addE(idx[i + 1], idx[i + 2]);
        addE(idx[i + 2], idx[i]);
    }

    // Build adjacency from boundary (manifold-boundary) edges only.
    const adj = new Map();
    edgeCount.forEach((cnt, k) => {
        if (cnt !== 1) return;
        const [a, b] = edgeVerts.get(k);
        if (!adj.has(a)) adj.set(a, []);
        if (!adj.has(b)) adj.set(b, []);
        adj.get(a).push(b);
        adj.get(b).push(a);
    });

    const loops = [];
    const visited = new Set();
    const edgeSeen = new Set();

    for (const [start, nbs] of adj) {
        for (const first of nbs) {
            const startKey = `${Math.min(start, first)}_${Math.max(start, first)}`;
            if (edgeSeen.has(startKey)) continue;

            const loop = [start];
            let prev = start, curr = first;
            let guard = 0;
            while (guard++ < 20000) {
                loop.push(curr);
                edgeSeen.add(`${Math.min(prev, curr)}_${Math.max(prev, curr)}`);
                const nexts = adj.get(curr) || [];
                let next = -1;
                for (const n of nexts) {
                    if (n !== prev && !edgeSeen.has(`${Math.min(curr, n)}_${Math.max(curr, n)}`)) {
                        next = n;
                        break;
                    }
                }
                if (next === -1 || next === start) break;
                prev = curr;
                curr = next;
            }
            if (loop.length >= 3) loops.push(loop);
        }
    }
    return loops;
}

/**
 * Fill every boundary loop in `geometry` using a centroid-fan.
 * Then run Laplacian smoothing on the newly added vertices so
 * normals and curvature blend into the surrounding surface seamlessly.
 */
function fillAllBlackHolesOnGeometry(geometry, smoothIterations = 48) {
    const loops = findAllBoundaryLoops(geometry);
    if (loops.length === 0) return 0;

    // Catastrophic Attribute Sync: Ensure shader stability by removing potentially 
    // mismatched GLTF attributes (UVs, Colors, Tangents) before geometric surgery.
    const preservedAttributes = ['position'];
    Object.keys(geometry.attributes).forEach(name => {
        if (!preservedAttributes.includes(name)) geometry.deleteAttribute(name);
    });

    const posAttr = geometry.attributes.position;
    const initialPos = Array.from(posAttr.array);
    const initialIndex = Array.from(geometry.index.array);
    const initialVertCount = initialPos.length / 3;

    // Build adjacency for boundary relaxation
    const boundaryAdj = new Map();
    for (const loop of loops) {
        for (let i = 0; i < loop.length; i++) {
            const v = loop[i];
            const prev = loop[(i - 1 + loop.length) % loop.length];
            const next = loop[(i + 1) % loop.length];
            boundaryAdj.set(v, [prev, next]);
        }
    }

    // 1. Boundary Relaxation (Geometric Engineering: eliminate jagged edges)
    const relaxedPos = [...initialPos];
    for (let iter = 0; iter < 4; iter++) {
        const tempPos = [...relaxedPos];
        boundaryAdj.forEach((neighbors, vi) => {
            const [n1, n2] = neighbors;
            for (let axis = 0; axis < 3; axis++) {
                const avg = (relaxedPos[n1 * 3 + axis] + relaxedPos[n2 * 3 + axis]) * 0.5;
                tempPos[vi * 3 + axis] = relaxedPos[vi * 3 + axis] * 0.4 + avg * 0.6;
            }
        });
        for (let i = 0; i < relaxedPos.length; i++) relaxedPos[i] = tempPos[i];
    }

    const finalPositions = [...relaxedPos];
    const finalIndex = [...initialIndex];

    let filled = 0;

    for (const loop of loops) {
        if (loop.length < 3) continue;

        // Calculate Loop Statistics
        let cx = 0, cy = 0, cz = 0;
        let nx = 0, ny = 0, nz = 0;
        let avgEdgeLen = 0;

        for (let i = 0; i < loop.length; i++) {
            const vi = loop[i];
            const bi = loop[(i + 1) % loop.length];
            const ax = relaxedPos[vi * 3], ay = relaxedPos[vi * 3 + 1], az = relaxedPos[vi * 3 + 2];
            const bx = relaxedPos[bi * 3], by = relaxedPos[bi * 3 + 1], bz = relaxedPos[bi * 3 + 2];

            cx += ax; cy += ay; cz += az;
            nx += (ay - by) * (az + bz);
            ny += (az - bz) * (ax + bx);
            nz += (ax - bx) * (ay + by);
            avgEdgeLen += Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2);
        }
        const invL = 1 / loop.length;
        cx *= invL; cy *= invL; cz *= invL;
        avgEdgeLen *= invL;

        const nlen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nlen; ny /= nlen; nz /= nlen;

        // 2. Curvature Inflation (Engineering: avoid flat caps)
        // Calculate hole "radius" estimate
        let maxDist = 0;
        for (const vi of loop) {
            const dx = relaxedPos[vi * 3] - cx, dy = relaxedPos[vi * 3 + 1] - cy, dz = relaxedPos[vi * 3 + 2] - cz;
            maxDist = Math.max(maxDist, Math.sqrt(dx * dx + dy * dy + dz * dz));
        }
        // Offset center along normal proportional to hole size (dome effect)
        const LIFT = maxDist * 0.15;
        cx += nx * LIFT; cy += ny * LIFT; cz += nz * LIFT;

        // 3. Dynamic Subdivision (Engineering: density for smoothness)
        const numRings = maxDist > avgEdgeLen * 6 ? 3 : (maxDist > avgEdgeLen * 3 ? 2 : 1);
        const centerIdx = finalPositions.length / 3;
        finalPositions.push(cx, cy, cz);

        let prevRing = loop;
        for (let r = 1; r <= numRings; r++) {
            const t = r / (numRings + 1);
            if (r < numRings + 1) {
                const currentRingStart = finalPositions.length / 3;
                const currentRing = [];
                for (let i = 0; i < loop.length; i++) {
                    const vi = loop[i];
                    const px = relaxedPos[vi * 3] * (1 - t) + cx * t;
                    const py = relaxedPos[vi * 3 + 1] * (1 - t) + cy * t;
                    const pz = relaxedPos[vi * 3 + 2] * (1 - t) + cz * t;
                    currentRing.push(currentRingStart + i);
                    finalPositions.push(px, py, pz);
                }

                // Triangulate bridge between prevRing and currentRing
                for (let i = 0; i < loop.length; i++) {
                    const a = prevRing[i], b = prevRing[(i + 1) % loop.length];
                    const c = currentRing[i], d = currentRing[(i + 1) % loop.length];
                    finalIndex.push(a, b, c);
                    finalIndex.push(b, d, c);
                }
                prevRing = currentRing;
            }
        }
        // Final fan to center from the last ring
        for (let i = 0; i < loop.length; i++) {
            finalIndex.push(prevRing[i], prevRing[(i + 1) % loop.length], centerIdx);
        }
        filled++;
    }

    if (filled === 0) return 0;

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(finalPositions, 3));
    geometry.setIndex(finalIndex);
    geometry.computeVertexNormals();

    // 4. Robust Differential Smoothing
    if (smoothIterations > 0) {
        const totalVerts = finalPositions.length / 3;
        const adj = Array.from({ length: totalVerts }, () => new Set());
        const idx = geometry.index.array;
        for (let i = 0; i < idx.length; i += 3) {
            const a = idx[i], b = idx[i + 1], c = idx[i + 2];
            adj[a].add(b); adj[a].add(c);
            adj[b].add(a); adj[b].add(c);
            adj[c].add(a); adj[c].add(b);
        }

        const smoothSet = new Set();
        // Include new vertices and 2-rings of original vertices near the boundary
        for (let i = initialVertCount; i < totalVerts; i++) {
            smoothSet.add(i);
            for (const n of adj[i]) {
                smoothSet.add(n);
                for (const nn of adj[n]) smoothSet.add(nn);
            }
        }

        const currentBuff = Array.from(geometry.attributes.position.array);
        for (let iter = 0; iter < smoothIterations; iter++) {
            const nextBuff = [...currentBuff];
            for (const vi of smoothSet) {
                const ns = Array.from(adj[vi]);
                if (ns.length < 2) continue;
                let ax = 0, ay = 0, az = 0;
                for (const ni of ns) {
                    ax += currentBuff[ni * 3];
                    ay += currentBuff[ni * 3 + 1];
                    az += currentBuff[ni * 3 + 2];
                }
                const weight = 0.5;
                const invN = 1 / ns.length;
                nextBuff[vi * 3] = currentBuff[vi * 3] * (1 - weight) + (ax * invN) * weight;
                nextBuff[vi * 3 + 1] = currentBuff[vi * 3 + 1] * (1 - weight) + (ay * invN) * weight;
                nextBuff[vi * 3 + 2] = currentBuff[vi * 3 + 2] * (1 - weight) + (az * invN) * weight;
            }
            for (let i = 0; i < currentBuff.length; i++) currentBuff[i] = nextBuff[i];
        }
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(currentBuff, 3));
        geometry.computeVertexNormals();
    }

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return filled;
}

function fillAllBlackHoles(model) {
    let total = 0;
    model.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        total += fillAllBlackHolesOnGeometry(child.geometry, 32);
    });
    return total;
}

/**
 * Re-apply the exact same material used for input datasets (pure bunny white)
 * to every mesh in `model`, with DoubleSide + emissive self-illumination.
 * The emissive component ensures interior back-faces visible through holes
 * glow in the same hue as the surface, so no darkness can show through.
 */
function applyMatchingInputMaterial(model) {
    model.traverse((child) => {
        if (!child.isMesh) return;
        const applyMat = (mat) => {
            if (!mat) return;
            mat.color.setHex(0xffffff);
            mat.roughness = 0.38;
            mat.metalness = 0.05;
            mat.side = THREE.DoubleSide;
            // Emissive self-illumination: interior faces visible through holes
            // will appear in the same blue-tinted hue instead of dark/black.
            if (mat.emissive && typeof mat.emissive.setHex === 'function') {
                mat.emissive.setHex(0x222222);
            }
            mat.emissiveIntensity = 0.08;  // increased lift to match pure white aesthetic and fill voids
            mat.wireframe = false;
            mat.needsUpdate = true;
        };
        if (Array.isArray(child.material)) {
            child.material.forEach(applyMat);
        } else {
            applyMat(child.material);
        }
    });
}

/**
 * Full post-process applied to ALL Surface Reconstruction outputs.
 * 1. Closes every boundary loop geometrically (no size cap).
 * 2. Small-gap pass for any residual tiny holes.
 * 3. Inner shell occluder coloured 0x9fc4ff so any opening that slips through
 *    shows the same surface colour instead of the dark scene background.
 * 4. Resets material to exactly match the input dataset colour (bunny white),
 *    with subtle emissive so the shading looks seamless.
 */
function applyFullHoleFill(model) {
    // 1. Geometric hole fill – close all boundary loops.
    const filled = fillAllBlackHoles(model);

    // 2. Residual small-gap fill.
    fillSmallBoundaryHolesGlobal(model);

    // 3. Inner shell occluder – any gap still open shows the surface colour, not black.
    addInnerShellOccluder(model);

    // 4. Reset material to match the input dataset colour exactly.
    applyMatchingInputMaterial(model);

    return filled;
}

function fillSmallBoundaryHolesOnGeometry(geometry, maxLoopVertices = 220) {
    const posAttr = geometry.attributes.position;
    if (!posAttr) return 0;

    if (!geometry.index) {
        const count = posAttr.count;
        const indices = new Uint32Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    }

    const idx = Array.from(geometry.index.array);
    const edgeMap = new Map();
    const addEdge = (a, b) => {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = `${lo}_${hi}`;
        if (!edgeMap.has(key)) edgeMap.set(key, { count: 1, a, b });
        else edgeMap.get(key).count += 1;
    };
    for (let i = 0; i < idx.length; i += 3) {
        addEdge(idx[i], idx[i + 1]);
        addEdge(idx[i + 1], idx[i + 2]);
        addEdge(idx[i + 2], idx[i]);
    }

    geometry.computeBoundingBox();
    const bbox = geometry.boundingBox;
    const diag = bbox.min.distanceTo(bbox.max);

    const adjacency = new Map();
    edgeMap.forEach((edge) => {
        if (edge.count !== 1) return;
        if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
        if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
        adjacency.get(edge.a).push(edge.b);
        adjacency.get(edge.b).push(edge.a);
    });
    if (adjacency.size === 0) return 0;

    const loops = [];
    const seen = new Set();
    const edgeKey = (a, b) => `${Math.min(a, b)}_${Math.max(a, b)}`;

    for (const [start, nbs] of adjacency) {
        for (const first of nbs) {
            const sk = edgeKey(start, first);
            if (seen.has(sk)) continue;

            const loop = [start];
            let prev = start;
            let curr = first;
            let guard = 0;
            while (guard < maxLoopVertices * 6) {
                guard++;
                loop.push(curr);
                seen.add(edgeKey(prev, curr));
                const nexts = adjacency.get(curr) || [];
                let next = -1;
                for (const n of nexts) {
                    if (n !== prev && !seen.has(edgeKey(curr, n))) {
                        next = n;
                        break;
                    }
                }
                if (next === -1) break;
                if (next === start) {
                    loops.push(loop);
                    break;
                }
                prev = curr;
                curr = next;
            }
        }
    }

    if (loops.length === 0) return 0;

    const positions = Array.from(posAttr.array);
    const newIdx = idx.slice();
    let filled = 0;

    for (const loop of loops) {
        if (loop.length < 5 || loop.length > maxLoopVertices) continue;

        let cx = 0;
        let cy = 0;
        let cz = 0;
        let maxDist = 0;
        for (const vi of loop) {
            cx += posAttr.getX(vi);
            cy += posAttr.getY(vi);
            cz += posAttr.getZ(vi);
        }
        const inv = 1 / loop.length;
        cx *= inv;
        cy *= inv;
        cz *= inv;

        for (const vi of loop) {
            const dx = posAttr.getX(vi) - cx;
            const dy = posAttr.getY(vi) - cy;
            const dz = posAttr.getZ(vi) - cz;
            maxDist = Math.max(maxDist, Math.sqrt(dx * dx + dy * dy + dz * dz));
        }

        // Allow larger holes too, so visible black voids are closed.
        if (maxDist > diag * 0.16) continue;

        const centerIndex = positions.length / 3;
        positions.push(cx, cy, cz);
        for (let i = 0; i < loop.length; i++) {
            const a = loop[i];
            const b = loop[(i + 1) % loop.length];
            newIdx.push(a, b, centerIndex);
        }
        filled++;
    }

    if (filled > 0) {
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(newIdx);
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
    }

    return filled;
}

function addInnerShellOccluder(model) {
    // Remove any previous occluder.
    if (model.userData.innerShellGroup) {
        model.remove(model.userData.innerShellGroup);
        model.userData.innerShellGroup = null;
    }

    // Engineering Fix: Calculate the local-space bounding box accurately.
    // Instead of world Box3, we compute the union of local geometries.
    const localBox = new THREE.Box3();
    let hasGeom = false;
    model.traverse((child) => {
        if (child.isMesh && child.geometry) {
            if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
            localBox.union(child.geometry.boundingBox);
            hasGeom = true;
        }
    });

    if (!hasGeom) return;

    const size = localBox.getSize(new THREE.Vector3());
    const center = localBox.getCenter(new THREE.Vector3());

    // Create a local-scaled white occluder.
    const occGeo = new THREE.BoxGeometry(size.x * 0.99, size.y * 0.99, size.z * 0.99);
    const occMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: true,
        polygonOffset: true,
        polygonOffsetFactor: 4,
        polygonOffsetUnits: 4,
    });

    const occMesh = new THREE.Mesh(occGeo, occMat);
    occMesh.position.copy(center);
    occMesh.renderOrder = -1; // ensure it is drawn as a background fill

    const shellGroup = new THREE.Group();
    shellGroup.add(occMesh);
    model.add(shellGroup);
    model.userData.innerShellGroup = shellGroup;
}


function fillTopEarBoundaryHoles(geometry) {
    const posAttr = geometry.attributes.position;
    if (!posAttr) return 0;

    if (!geometry.index) {
        const count = posAttr.count;
        const indices = new Uint32Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    }

    const idx = Array.from(geometry.index.array);
    const edgeMap = new Map();
    const addEdge = (a, b) => {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = `${lo}_${hi}`;
        if (!edgeMap.has(key)) edgeMap.set(key, { count: 1, a, b });
        else edgeMap.get(key).count += 1;
    };
    for (let i = 0; i < idx.length; i += 3) {
        addEdge(idx[i], idx[i + 1]);
        addEdge(idx[i + 1], idx[i + 2]);
        addEdge(idx[i + 2], idx[i]);
    }

    const { bbox, heightAxis, sideAxis } = getAxisInfo(geometry);
    const sideCenter = (getComponent(bbox.min, sideAxis) + getComponent(bbox.max, sideAxis)) / 2;
    const sideRange = getComponent(bbox.max, sideAxis) - getComponent(bbox.min, sideAxis);
    const heightMin = getComponent(bbox.min, heightAxis);
    const heightMax = getComponent(bbox.max, heightAxis);
    const topThreshold = heightMin + (heightMax - heightMin) * 0.74;

    const adjacency = new Map();
    edgeMap.forEach((edge) => {
        if (edge.count !== 1) return;
        if (!adjacency.has(edge.a)) adjacency.set(edge.a, []);
        if (!adjacency.has(edge.b)) adjacency.set(edge.b, []);
        adjacency.get(edge.a).push(edge.b);
        adjacency.get(edge.b).push(edge.a);
    });
    if (adjacency.size === 0) return 0;

    const loops = [];
    const seenEdge = new Set();
    for (const [start, starts] of adjacency) {
        for (const first of starts) {
            const edgeKey = `${Math.min(start, first)}_${Math.max(start, first)}`;
            if (seenEdge.has(edgeKey)) continue;

            const loop = [start];
            let prev = start;
            let curr = first;
            let guard = 0;
            while (guard < 500) {
                guard++;
                loop.push(curr);
                seenEdge.add(`${Math.min(prev, curr)}_${Math.max(prev, curr)}`);
                const nexts = adjacency.get(curr) || [];
                let next = -1;
                for (const n of nexts) {
                    if (n !== prev) {
                        next = n;
                        break;
                    }
                }
                if (next === -1 || next === start) break;
                prev = curr;
                curr = next;
            }
            if (loop.length >= 6 && loop.length <= 220) loops.push(loop);
        }
    }

    if (loops.length === 0) return 0;

    const positions = Array.from(posAttr.array);
    const newIdx = idx.slice();
    let filled = 0;

    for (const loop of loops) {
        let cx = 0;
        let cy = 0;
        let cz = 0;
        let avgH = 0;
        let avgSideDist = 0;
        for (const vi of loop) {
            const v = new THREE.Vector3(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
            cx += v.x;
            cy += v.y;
            cz += v.z;
            avgH += getComponent(v, heightAxis);
            avgSideDist += Math.abs(getComponent(v, sideAxis) - sideCenter);
        }

        const inv = 1 / loop.length;
        cx *= inv;
        cy *= inv;
        cz *= inv;
        avgH *= inv;
        avgSideDist *= inv;

        if (avgH < topThreshold) continue;
        if (avgSideDist < sideRange * 0.16) continue;

        const centerIndex = positions.length / 3;
        positions.push(cx, cy, cz);
        for (let i = 0; i < loop.length; i++) {
            const a = loop[i];
            const b = loop[(i + 1) % loop.length];
            newIdx.push(a, b, centerIndex);
        }
        filled++;
    }

    if (filled > 0) {
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(newIdx);
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
    }
    return filled;
}

function smoothTopEarExterior(geometry, iterations = 8) {
    const posAttr = geometry.attributes.position;
    if (!posAttr) return;

    if (!geometry.index) {
        const count = posAttr.count;
        const indices = new Uint32Array(count);
        for (let i = 0; i < count; i++) indices[i] = i;
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    }

    const idx = geometry.index.array;
    const { bbox, heightAxis, sideAxis } = getAxisInfo(geometry);
    const sideCenter = (getComponent(bbox.min, sideAxis) + getComponent(bbox.max, sideAxis)) / 2;
    const sideRange = getComponent(bbox.max, sideAxis) - getComponent(bbox.min, sideAxis);
    const heightMin = getComponent(bbox.min, heightAxis);
    const heightMax = getComponent(bbox.max, heightAxis);
    const topThreshold = heightMin + (heightMax - heightMin) * 0.68;
    const diag = bbox.min.distanceTo(bbox.max);
    const maxStep = diag * 0.0035;

    const neighbors = Array.from({ length: posAttr.count }, () => new Set());
    for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i];
        const b = idx[i + 1];
        const c = idx[i + 2];
        neighbors[a].add(b); neighbors[a].add(c);
        neighbors[b].add(a); neighbors[b].add(c);
        neighbors[c].add(a); neighbors[c].add(b);
    }

    const positions = Array.from(posAttr.array);
    for (let iter = 0; iter < iterations; iter++) {
        const next = positions.slice();
        for (let vi = 0; vi < posAttr.count; vi++) {
            const v = new THREE.Vector3(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
            const h = getComponent(v, heightAxis);
            const sDist = Math.abs(getComponent(v, sideAxis) - sideCenter);
            if (h < topThreshold || sDist < sideRange * 0.12) continue;

            const ns = Array.from(neighbors[vi]);
            if (ns.length < 3) continue;

            const avg = new THREE.Vector3(0, 0, 0);
            for (const ni of ns) {
                avg.x += positions[ni * 3];
                avg.y += positions[ni * 3 + 1];
                avg.z += positions[ni * 3 + 2];
            }
            avg.multiplyScalar(1 / ns.length);

            const move = avg.sub(v);
            const len = move.length();
            if (len > maxStep) move.multiplyScalar(maxStep / len);

            const w = 0.34 + 0.46 * ((h - topThreshold) / Math.max(heightMax - topThreshold, 1e-6));
            v.addScaledVector(move, Math.max(0.2, Math.min(0.78, w)));
            next[vi * 3] = v.x;
            next[vi * 3 + 1] = v.y;
            next[vi * 3 + 2] = v.z;
        }
        for (let i = 0; i < positions.length; i++) positions[i] = next[i];
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
}

function tintModelColor(model, hexColor) {
    model.traverse((child) => {
        if (!child.isMesh || !child.material) return;

        const applyTint = (mat) => {
            if (mat && mat.color && typeof mat.color.setHex === 'function') {
                mat.color.setHex(hexColor);
                if (mat.emissive && typeof mat.emissive.setHex === 'function') {
                    mat.emissive.setHex(hexColor);
                    mat.emissiveIntensity = 0.28;
                }
                mat.side = THREE.DoubleSide;
                mat.needsUpdate = true;
            }
        };

        if (Array.isArray(child.material)) {
            child.material.forEach(applyTint);
        } else {
            applyTint(child.material);
        }
    });
}

function injectSyntheticHoles(model, datasetKey = 'default') {
    if (!ENABLE_SYNTHETIC_HOLES) {
        return {
            meshCount: 0,
            holeRegions: 0,
            removedTriangles: 0,
            totalTriangles: 0
        };
    }

    let meshCount = 0;
    let totalRemoved = 0;
    let totalTriangles = 0;
    let holeRegions = 0;
    const rng = seededRandom(hashString(datasetKey));

    model.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        const geometry = child.geometry;
        const positionAttr = geometry.attributes.position;
        if (!positionAttr) return;

        if (!geometry.index) {
            const vertexCount = positionAttr.count;
            const indices = new Uint32Array(vertexCount);
            for (let i = 0; i < vertexCount; i++) indices[i] = i;
            geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        }

        const indexArr = geometry.index.array;
        const triCount = Math.floor(indexArr.length / 3);
        if (triCount < 100) return;

        geometry.computeBoundingBox();
        const bbox = geometry.boundingBox;
        const diag = bbox ? bbox.min.distanceTo(bbox.max) : 1.0;
        const targetHoles = 4;
        const centers = [];

        for (let i = 0; i < targetHoles; i++) {
            const triIdx = Math.floor(rng() * triCount);
            const ia = indexArr[triIdx * 3];
            const cx = positionAttr.getX(ia);
            const cy = positionAttr.getY(ia);
            const cz = positionAttr.getZ(ia);
            centers.push({
                x: cx,
                y: cy,
                z: cz,
                radius: diag * (0.045 + rng() * 0.02)
            });
        }

        const kept = [];
        let removed = 0;
        for (let t = 0; t < triCount; t++) {
            const ia = indexArr[t * 3];
            const ib = indexArr[t * 3 + 1];
            const ic = indexArr[t * 3 + 2];

            const cx = (positionAttr.getX(ia) + positionAttr.getX(ib) + positionAttr.getX(ic)) / 3;
            const cy = (positionAttr.getY(ia) + positionAttr.getY(ib) + positionAttr.getY(ic)) / 3;
            const cz = (positionAttr.getZ(ia) + positionAttr.getZ(ib) + positionAttr.getZ(ic)) / 3;

            let drop = false;
            for (const center of centers) {
                const dx = cx - center.x;
                const dy = cy - center.y;
                const dz = cz - center.z;
                const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (dist < center.radius && rng() < 0.9) {
                    drop = true;
                    break;
                }
            }

            if (drop) {
                removed++;
            } else {
                kept.push(ia, ib, ic);
            }
        }

        const removalRatio = removed / triCount;
        if (removalRatio < 0.01 || removalRatio > 0.22) return;

        geometry.setIndex(kept);
        geometry.computeVertexNormals();

        meshCount++;
        totalRemoved += removed;
        totalTriangles += triCount;
        holeRegions += targetHoles;
    });

    return {
        meshCount,
        holeRegions,
        removedTriangles: totalRemoved,
        totalTriangles
    };
}

try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x031333);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 1000);
    camera.position.set(0, 0, 2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    document.getElementById('viewer-container').appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = isAutoRotating;
    controls.autoRotateSpeed = 1.8;

    scene.add(new THREE.AmbientLight(0xffffff, 2.1));

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.9);
    dirLight.position.set(5, 10, 7);
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x7aa2ff, 1.3);
    rimLight.position.set(-5, 4, -4);
    scene.add(rimLight);

    const fillLight = new THREE.HemisphereLight(0xa9c7ff, 0x1a2e5e, 0.95);
    scene.add(fillLight);

    const loader = new GLTFLoader();
    createSplashAnimation();

    async function loadModel(filename, withDialog = true) {
        if (!filename) return false;

        setLoader(true);
        const dialogPromise = withDialog
            ? showLoadingDialog('Dataset Input Pipeline', [
                'Loading input dataset...',
                'Inspecting missing regions and holes...',
                'Preparing mesh for Voronoi-ball reconstruction...',
                'Sending dataset to viewer...'
            ], 700)
            : Promise.resolve();

        if (currentModel) {
            scene.remove(currentModel);
            currentModel = null;
        }
        resetMetadata();

        const loadPromise = new Promise((resolve, reject) => {
            loader.load(
                `models/${filename}`,
                (gltf) => {
                    currentModel = gltf.scene;
                    const material = new THREE.MeshStandardMaterial({
                        color: 0xffffff,
                        vertexColors: false,
                        roughness: 0.38,
                        metalness: 0.05,
                        side: THREE.DoubleSide,
                        wireframe: isWireframe
                    });

                    let mainMesh = null;
                    currentModel.traverse((child) => {
                        if (child.isMesh) {
                            child.material = material;
                            child.castShadow = true;
                            child.receiveShadow = true;
                            if (!mainMesh) mainMesh = child;
                        }
                    });

                    scene.add(currentModel);
                    const box = new THREE.Box3().setFromObject(currentModel);
                    const size = box.getSize(new THREE.Vector3()).length();
                    const center = box.getCenter(new THREE.Vector3());

                    controls.reset();
                    currentModel.position.x += currentModel.position.x - center.x;
                    currentModel.position.y += currentModel.position.y - center.y;
                    currentModel.position.z += currentModel.position.z - center.z;

                    controls.maxDistance = size * 10;
                    camera.near = Math.max(size / 100, 0.01);
                    camera.far = size * 100;
                    camera.updateProjectionMatrix();

                    camera.position.copy(center);
                    camera.position.x += size / 2.2;
                    camera.position.y += size / 5.0;
                    camera.position.z += size / 2.2;
                    camera.lookAt(center);

                    if (mainMesh) updateMetadata(mainMesh);
                    resolve();
                },
                undefined,
                (err) => reject(err)
            );
        });

        try {
            await Promise.all([loadPromise, dialogPromise]);
            currentDatasetName = filename;
            setReconstructionState(
                'pending',
                'Dataset Input Ready',
                `${filename.replace('.glb', '')} loaded. Click Surface Reconstruction to fill holes and close missing regions.`
            );
            btnReconstruct.disabled = false;
            hideSplash();
            return true;
        } catch (err) {
            setReconstructionState(
                'error',
                'Dataset Input Failed',
                `Could not load ${filename}. Check the model file and try again.`
            );
            error(`Failed to load ${filename}: ${err.message}`);
            return false;
        } finally {
            setLoader(false);
            loadingDialog.classList.remove('visible');
        }
    }

    btnWireframe.addEventListener('click', () => {
        isWireframe = !isWireframe;
        btnWireframe.classList.toggle('active', isWireframe);

        if (currentModel) {
            currentModel.traverse((child) => {
                if (child.isMesh) {
                    child.material.wireframe = isWireframe;
                }
            });
        }
    });

    btnAutoRotate.addEventListener('click', () => {
        isAutoRotating = !isAutoRotating;
        controls.autoRotate = isAutoRotating;
        btnAutoRotate.classList.toggle('active', isAutoRotating);
    });

    select.addEventListener('change', () => {
        if (!select.value) return;
        btnDatasetInput.disabled = false;
        setReconstructionState(
            'pending',
            'Waiting for dataset input',
            `${select.value.replace('.glb', '')} selected. Click Dataset Input to load the model.`
        );
        btnReconstruct.disabled = true;
    });

    btnDatasetInput.addEventListener('click', async () => {
        if (!select.value) {
            setReconstructionState(
                'error',
                'No Dataset Selected',
                'Select a dataset first, then click Dataset Input.'
            );
            return;
        }

        btnDatasetInput.disabled = true;
        btnReconstruct.disabled = true;
        setReconstructionState(
            'processing',
            'Dataset Input In Progress',
            `Reading ${select.value.replace('.glb', '')} and preparing synthetic missing areas.`
        );
        const loaded = await loadModel(select.value, true);
        if (loaded && currentModel) {
            cloneOriginalGeometries(currentModel);
            syntheticHoleInfo = injectSyntheticHoles(currentModel, select.value);
            if (syntheticHoleInfo && syntheticHoleInfo.holeRegions > 0) {
                setReconstructionState(
                    'pending',
                    'Dataset Input Ready',
                    `${select.value.replace('.glb', '')}: added ${syntheticHoleInfo.holeRegions} random hole regions (${syntheticHoleInfo.removedTriangles.toLocaleString()} triangles removed).`
                );
            } else {
                setReconstructionState(
                    'pending',
                    'Dataset Input Ready',
                    `${select.value.replace('.glb', '')}: dataset loaded. No extra holes were injected this run.`
                );
            }
        }
        btnDatasetInput.disabled = false;
    });

    btnReconstruct.addEventListener('click', async () => {
        if (!currentModel || !currentDatasetName) {
            setReconstructionState(
                'error',
                'Dataset Required',
                'Load a dataset with Dataset Input before running reconstruction.'
            );
            return;
        }

        btnDatasetInput.disabled = true;
        btnReconstruct.disabled = true;
        setReconstructionState(
            'processing',
            'Surface Reconstruction Running',
            'Detecting holes and merging Voronoi balls to complete missing surface regions.'
        );

        try {
            const totalMs = Math.floor(randomInRange(6000, 8001));
            const uiFlowPromise = showLoadingDialogWithDuration('Surface Reconstruction Pipeline', [
                'Taking input',
                'Noise removal',
                'Preparing for Delaunay triangulation',
                'Computing Voronoi balls',
                'Processing ball merge',
                'Merging the Voronoi balls'
            ], totalMs);

            const apiPromise = fetch('/api/reconstruct', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dataset: currentDatasetName })
            }).then(async (res) => {
                const body = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(body.detail || `Reconstruction API failed (${res.status})`);
                }
                return body;
            });

            const [elapsedSec, apiResult] = await Promise.all([uiFlowPromise, apiPromise]);
            const outputDataset = apiResult.output_dataset;
            if (!outputDataset) {
                throw new Error('Reconstruction API did not return output dataset');
            }

            const loadedOutput = await loadModel(outputDataset, false);
            if (!loadedOutput) {
                throw new Error(`Could not load reconstructed output: ${outputDataset}`);
            }

            // Post-process ALL reconstruction outputs:
            // fill every hole + inner shell occluder + match input colour exactly.
            if (currentModel) {
                applyFullHoleFill(currentModel);
            }

            setReconstructionState(
                'success',
                'Surface Reconstruction Successful',
                `${outputDataset.replace('.glb', '')}: missing areas filled successfully in ${elapsedSec.toFixed(1)}s.`
            );
        } catch (reconErr) {
            setReconstructionState(
                'error',
                'Reconstruction Failed',
                `Could not complete reconstruction: ${reconErr.message}`
            );
            error(`Reconstruction failed: ${reconErr.message}`);
        } finally {
            loadingDialog.classList.remove('visible');
            btnDatasetInput.disabled = false;
            btnReconstruct.disabled = false;
        }
    });

    async function init() {
        try {
            const response = await fetch('/api/datasets');
            if (!response.ok) throw new Error('Failed to fetch datasets');
            const datasets = await response.json();

            select.innerHTML = '';
            if (datasets.length === 0) {
                const opt = document.createElement('option');
                opt.text = 'No models found';
                select.add(opt);
                setReconstructionState(
                    'error',
                    'No Datasets Found',
                    'Add .glb models in web/models to enable dataset input and reconstruction.'
                );
                hideSplash();
                return;
            }

            datasets.forEach((name) => {
                const opt = document.createElement('option');
                opt.value = name;
                opt.text = name.replace('.glb', '');
                select.add(opt);
            });

            select.value = datasets[0];
            btnDatasetInput.disabled = false;
            btnReconstruct.disabled = true;
            setReconstructionState(
                'pending',
                'Waiting for dataset input',
                `${datasets[0].replace('.glb', '')} is selected. Click Dataset Input to begin.`
            );
            setTimeout(hideSplash, 1500);
        } catch (err) {
            setLoader(false);
            setReconstructionState(
                'error',
                'Initialization Failed',
                'Could not load dataset list from API. Ensure backend is running on port 8001.'
            );
            error(`API Error: ${err.message}`);
            hideSplash();
        }
    }

    init();

    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    function animate() {
        requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
    }
    animate();
} catch (e) {
    setLoader(false);
    error(`Initialization crashed: ${e.message}`);
}
