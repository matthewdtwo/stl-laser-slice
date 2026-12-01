import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export class Viewer3D {
  constructor(hostEl, onSelectSlice) {
    this.hostEl = hostEl;
    this.onSelectSlice = onSelectSlice;
    this.explodeFactor = 0;
    this.selectedId = null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 5000);
    this.camera.position.set(180, 140, 210);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    hostEl.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 60, 0);

    // Lighting
    this.scene.add(new THREE.AmbientLight(0xdbeafe, 0.75));
    const dir1 = new THREE.DirectionalLight(0xffffff, 1.15);
    dir1.position.set(160, 260, 180);
    this.scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.45);
    dir2.position.set(-180, 80, -140);
    this.scene.add(dir2);

    // Build plate grid
    const grid = new THREE.GridHelper(320, 32, 0x2a3950, 0x182232);
    this.scene.add(grid);

    this.ghostGroup = new THREE.Group();
    this.slicesGroup = new THREE.Group();
    this.scene.add(this.ghostGroup);
    this.scene.add(this.slicesGroup);

    this.sliceMeshes = [];
    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = null;

    this._bindEvents();
    this._resize();
    this._animate();
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(this.hostEl);

    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => {
      this.pointerDownPos = [e.clientX, e.clientY];
    });
    dom.addEventListener("pointerup", (e) => {
      if (!this.pointerDownPos) return;
      const dist = Math.hypot(e.clientX - this.pointerDownPos[0], e.clientY - this.pointerDownPos[1]);
      this.pointerDownPos = null;
      if (dist > 5) return; // Was a drag, not a click

      const rect = dom.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(mouse, this.camera);
      const hits = this.raycaster.intersectObjects(this.sliceMeshes, false);
      if (hits.length > 0) {
        const id = hits[0].object.userData.sliceId;
        this.highlightSlice(id);
        this.onSelectSlice?.(id);
      } else {
        this.highlightSlice(null);
        this.onSelectSlice?.(null);
      }
    });
  }

  _resize() {
    const w = this.hostEl.clientWidth || 1;
    const h = this.hostEl.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setGhostVisible(visible) {
    this.ghostGroup.visible = visible;
  }

  setModelMesh(positions, bounds) {
    this._clearGroup(this.ghostGroup);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.12,
      roughness: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.14
    });

    this.ghostGroup.add(new THREE.Mesh(geom, mat));
    this.ghostGroup.add(new THREE.Mesh(geom, wireMat));
    this.resetCamera(bounds);
  }

  resetCamera(bounds) {
    if (!bounds) return;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const radius = Math.max(bounds.sizeX, bounds.sizeY, bounds.sizeZ, 60);
    this.controls.target.set(0, cy, 0);
    this.camera.position.set(radius * 1.4, cy + radius * 0.85, radius * 1.6);
    this.controls.update();
  }

  setSlices(slices, thickness) {
    this._clearGroup(this.slicesGroup);
    this.sliceMeshes = [];

    const matPrimary = new THREE.MeshStandardMaterial({
      color: 0xd9a870,
      roughness: 0.72,
      metalness: 0.04
    });
    const matSecondary = new THREE.MeshStandardMaterial({
      color: 0xb57c47,
      roughness: 0.72,
      metalness: 0.04
    });
    const matSelected = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x431407,
      roughness: 0.45
    });
    this._materials = { matPrimary, matSecondary, matSelected };

    const edgeMat = new THREE.LineBasicMaterial({
      color: 0x1e140a,
      transparent: true,
      opacity: 0.55
    });

    for (const slice of slices) {
      const shapes = [];
      for (const poly of slice.multiPoly) {
        const outer = poly[0];
        if (!outer || outer.length < 3) continue;
        const shape = new THREE.Shape();
        shape.moveTo(outer[0][0], outer[0][1]);
        for (let i = 1; i < outer.length; i++) {
          shape.lineTo(outer[i][0], outer[i][1]);
        }
        for (let h = 1; h < poly.length; h++) {
          const holeRing = poly[h];
          if (holeRing.length < 3) continue;
          const hole = new THREE.Path();
          hole.moveTo(holeRing[0][0], holeRing[0][1]);
          for (let i = 1; i < holeRing.length; i++) {
            hole.lineTo(holeRing[i][0], holeRing[i][1]);
          }
          shape.holes.push(hole);
        }
        shapes.push(shape);
      }
      if (shapes.length === 0) continue;

      const geom = new THREE.ExtrudeGeometry(shapes, {
        depth: thickness,
        bevelEnabled: false,
        curveSegments: 1
      });
      // Center thickness around slice plane
      geom.translate(0, 0, -thickness * 0.5);

      const isPrimary = slice.group === "A" || slice.group === "R";
      const baseMat = isPrimary ? matPrimary : matSecondary;
      const mesh = new THREE.Mesh(geom, baseMat);

      // Orient using right-handed orthonormal basis (uAxis, vAxis, uAxis x vAxis)
      const uVec = new THREE.Vector3(...slice.uAxis);
      const vVec = new THREE.Vector3(...slice.vAxis);
      const nVec = new THREE.Vector3().crossVectors(uVec, vVec).normalize();
      const basisMat = new THREE.Matrix4().makeBasis(uVec, vVec, nVec);
      mesh.quaternion.setFromRotationMatrix(basisMat);

      const basePos = new THREE.Vector3(...slice.origin);
      mesh.position.copy(basePos);
      mesh.userData = {
        sliceId: slice.id,
        baseMat,
        basePos,
        explodeDir: new THREE.Vector3(...slice.explodeDir)
      };

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 24), edgeMat);
      mesh.add(edges);

      this.slicesGroup.add(mesh);
      this.sliceMeshes.push(mesh);
    }

    this.setExplode(this.explodeFactor);
    if (this.selectedId) this.highlightSlice(this.selectedId);
  }

  setExplode(factor) {
    this.explodeFactor = factor;
    for (const mesh of this.sliceMeshes) {
      const { basePos, explodeDir } = mesh.userData;
      mesh.position.copy(basePos).addScaledVector(explodeDir, factor);
    }
  }

  highlightSlice(sliceId) {
    this.selectedId = sliceId;
    if (!this._materials) return;
    for (const mesh of this.sliceMeshes) {
      mesh.material =
        mesh.userData.sliceId === sliceId
          ? this._materials.matSelected
          : mesh.userData.baseMat;
    }
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children.pop();
      if (child.geometry) child.geometry.dispose();
    }
  }
}
