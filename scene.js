// The three-dimensional scene: cubes that fall into a box, camera and lights. It
// knows nothing about strokes or paper; capture() hands over what the camera
// sees as a list of areas for Artwork.
//
// The start positions of the cubes come from `random`, which nothing else may
// use. So the pile depends only on the hash and this file, however many objects
// Three.js creates.

import * as THREE from "./vendor/three/three.module.js";
import * as CANNON from "./vendor/cannon-es/cannon-es.js";
import { Area } from "./area.js";
import { sanitizeScreenPolygon } from "./clipping.js";
import { buildSceneShadows, floorShadowPoints } from "./dropShadows.js";
import { fitCameraPosition } from "./framing.js";
import { findHangingCubes } from "./hangingCubes.js";
import { portableCos, portableSin } from "./portableMath.js";
import { createBlockSize, createCubeShape, isBlock, CUBE_EDGE_PAIRS, CUBE_FACE_DEFS, cubeWorldVertices, FLOOR_HALF_SIZE } from "./sceneGeometry.js";
import { buildSurfaces } from "./surfaces.js";
import { measure } from "./timings.js";
import { findVisibleSides } from "./visibleSides.js";

// Overlapping start positions can push a cube up to about 12.6, so the walls have to
// be clearly higher. The height influences some piles.
const WALL_HEIGHT = 20;
const WALL_THICKNESS = 0.8;
// Share of its speed that a cube keeps per step: 1 - 0.34 and 1 - 0.48 to the
// power of 1/60. They are written out because browsers may round Math.pow
// differently; see portableMath.js.
const LINEAR_SPEED_KEPT = 0.9930986669364109;
const ANGULAR_SPEED_KEPT = 0.989160402006796;
const SPAWN_INSET = 2.05;
const SPAWN_BASE_Y = 3.2;
const SPAWN_Y_STEP = 0.2;
export const DROP_DELAY_MS = 110;
// stepFixed() advances physics on a step counter instead of wall-clock time, so the settled layout depends only on the hash and not on frame rate,
// timer jitter or how fast the device renders.
export const FIXED_STEP_SECONDS = 1 / 60;
// View while the cubes fall. frameCubes() keeps its direction.
export const START_VIEW = {
  camera: { x: 11, y: 9.5, z: 13 },
  target: { x: 0, y: 1.5, z: 0.2 },
};
const SPAWN_INTERVAL_STEPS = Math.round(DROP_DELAY_MS / 1000 / FIXED_STEP_SECONDS);

const FRICTION = 0.88;
const RESTITUTION = 0.01;
// stepToRest() ends when no cube has moved for this long, or at the time limit.
const REST_SECONDS = 1.1;
const TIME_LIMIT_SECONDS = 18;
// If a cube hangs in the air then, the pile gets this much more time to settle.
const EXTRA_SECONDS = 6;
const MAX_EXTRA_ROUNDS = 3;

// Exposure of the live view at which the lit floor has exactly the colour of the paper.
// Without it, the floor is overexposed and whiter than the paper of the drawing.
export const LIVE_EXPOSURE = 0.712;

export class Scene {
  // `distortion` is how much the cubes differ from perfect ones; see createCubeShape().
  // `pile` is one of the entries of pileRules.js.
  constructor({ pile, cubeCount = pile.count, random, distortion = 0 }) {
    this.random = random;
    this.distortion = distortion;
    this.pile = pile;
    this.cubeCount = cubeCount;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);
    this.camera = new THREE.PerspectiveCamera(42, pile.picture.width / pile.picture.height, 0.1, 120);
    this.camera.position.copy(START_VIEW.camera);
    this.lights = createLights();
    this.scene.add(...Object.values(this.lights));
    this.world = createWorld();
    this.wallSurface = new CANNON.Material("wall");
    this.cubeSurface = new CANNON.Material("cube");
    this.wallContact = new CANNON.ContactMaterial(this.wallSurface, this.cubeSurface, { friction: FRICTION, restitution: RESTITUTION });
    this.world.addContactMaterial(this.wallContact);
    // Fires after the contacts are solved and before the cubes move, which is
    // also where cannon-es applies its own damping.
    this.world.addEventListener("preStep", () => this.dampCubes());
    this.materials = createMaterials();
    this.objects = [];
    this.cubes = [];
    this.wallOutlines = [];
    this.outlinesVisible = false;
    this.stepCount = 0;
  }

  // Empty box on the floor, ready for the cubes.
  build() {
    for (const { mesh, body } of this.objects) {
      this.scene.remove(mesh);
      if (body) {
        this.world.removeBody(body);
      }
      mesh.geometry?.dispose();
    }
    this.objects.length = 0;
    this.cubes.length = 0;
    this.wallOutlines.length = 0;
    this.stepCount = 0;
    this.restSeconds = 0;
    this.extraRounds = 0;
    this.timeLimit = TIME_LIMIT_SECONDS;
    this.wallContact.friction = FRICTION;
    this.makeGround();
    this.makeContainerWalls();
    this.setOutlinesVisible(false);
  }

  get isComplete() {
    return this.cubes.length >= this.cubeCount;
  }

  // Simulated time of stepFixed().
  get elapsedSeconds() {
    return this.stepCount * FIXED_STEP_SECONDS;
  }

  // Colours of the live 3D view; the drawing takes its colours from Artwork.
  setPaperColor(color) {
    const base = new THREE.Color(color);
    // The floor ends within the picture, so what lies behind it has the same colour.
    this.scene.background.copy(base);
    this.materials.ground.color.copy(base);
    this.materials.wall.color.copy(base);
    this.materials.cube.color.copy(base);
    this.materials.cubeDark.color.copy(base).offsetHSL(0, 0, -0.08);
    this.materials.cubeLight.color.copy(base).offsetHSL(0, 0, 0.04);
  }

  setOutlinesVisible(visible) {
    this.outlinesVisible = visible;
    for (const outline of this.wallOutlines) {
      outline.visible = visible;
    }
  }

  makeGround() {
    const groundShape = new CANNON.Box(new CANNON.Vec3(FLOOR_HALF_SIZE.x, 0.5, FLOOR_HALF_SIZE.z));
    const groundBody = new CANNON.Body({ mass: 0, material: new CANNON.Material("ground") });
    groundBody.addShape(groundShape);
    groundBody.position.set(0, -0.5, 0);
    this.world.addBody(groundBody);

    const groundMesh = new THREE.Mesh(new THREE.BoxGeometry(FLOOR_HALF_SIZE.x * 2, 1, FLOOR_HALF_SIZE.z * 2), this.materials.ground);
    groundMesh.receiveShadow = true;
    groundMesh.position.copy(groundBody.position);
    this.scene.add(groundMesh);
    this.objects.push({ body: groundBody, mesh: groundMesh });

    const grid = new THREE.GridHelper(28, 28, 0xffffff, 0xffffff);
    grid.position.y = 0.01;
    grid.material.opacity = 0.05;
    grid.material.transparent = true;
    this.scene.add(grid);
    this.objects.push({ body: null, mesh: grid });
  }

  addStaticBox(size, position, material) {
    const body = new CANNON.Body({ mass: 0, material: this.wallSurface });
    body.addShape(new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)));
    body.position.set(position.x, position.y, position.z);
    setQuaternionFromEuler(body.quaternion, 0, this.pile.box.turn, 0);
    this.world.addBody(body);

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.position.copy(body.position);
    mesh.quaternion.copy(body.quaternion);
    mesh.visible = false;
    this.scene.add(mesh);
    this.objects.push({ body, mesh });

    const edgeGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z));
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xf6d7a3, transparent: true, opacity: 0.65 });
    const outline = new THREE.LineSegments(edgeGeom, edgeMat);
    outline.position.copy(body.position);
    outline.quaternion.copy(body.quaternion);
    outline.visible = false;
    this.scene.add(outline);
    this.objects.push({ body: null, mesh: outline });
    this.wallOutlines.push(outline);
  }

  // A place on the floor plan of the box, seen from its middle, in world coordinates.
  boxToWorld(x, z) {
    const { turn } = this.pile.box;
    const [cos, sin] = [portableCos(turn), portableSin(turn)];
    return { x: x * cos + z * sin, z: z * cos - x * sin };
  }

  makeContainerWalls() {
    const { width, depth } = this.pile.box;
    const addWall = (size, x, z) => {
      this.addStaticBox({ ...size, y: WALL_HEIGHT }, { ...this.boxToWorld(x, z), y: WALL_HEIGHT / 2 }, this.materials.wall);
    };
    const long = { x: width + WALL_THICKNESS * 2, z: WALL_THICKNESS };
    const short = { x: WALL_THICKNESS, z: depth };
    addWall(long, 0, depth / 2 + WALL_THICKNESS / 2);
    addWall(long, 0, -depth / 2 - WALL_THICKNESS / 2);
    addWall(short, width / 2 + WALL_THICKNESS / 2, 0);
    addWall(short, -width / 2 - WALL_THICKNESS / 2, 0);
  }

  addNextCube() {
    const index = this.cubes.length;
    const edge = 0.84 + ((index % 3) * 0.1);
    const { box, blockShare } = this.pile;
    const spawnHalf = (size) => Math.max(0.34, size / 2 - SPAWN_INSET);
    const ringAngle = index * 2.399963229728653;
    const ringShare = (index % 5) / 4;
    const turned = new CANNON.Quaternion();
    setQuaternionFromEuler(
      turned,
      (this.random() - 0.5) * Math.PI * 0.05,
      this.random() * Math.PI * 2,
      (this.random() - 0.5) * Math.PI * 0.05
    );
    const seedValues = [turned.x, turned.y, turned.z, turned.w];
    const size = isBlock(blockShare, seedValues) ? createBlockSize(edge, seedValues) : new THREE.Vector3(edge, edge, edge);
    const shape = createCubeShape(size, this.distortion, seedValues);
    const body = new CANNON.Body({ mass: 1.4, material: this.cubeSurface });
    // cannon-es derives the inertia here, which is right only while the body is not turned.
    body.addShape(this.distortion > 0 ? createSolid(shape) : new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)));
    const start = this.boxToWorld(
      portableCos(ringAngle) * (ringShare * spawnHalf(box.width)),
      portableSin(ringAngle) * (ringShare * spawnHalf(box.depth))
    );
    body.position.set(start.x, SPAWN_BASE_Y + index * SPAWN_Y_STEP, start.z);
    body.quaternion.copy(turned);
    body.linearDamping = 0; // see dampCubes()
    body.angularDamping = 0;
    body.allowSleep = true;
    body.sleepSpeedLimit = 0.18;
    body.sleepTimeLimit = 0.55;
    body.sleep();
    body.wakeUp();
    this.world.addBody(body);

    const palette = [this.materials.cube, this.materials.cubeDark, this.materials.cubeLight];
    const mesh = new THREE.Mesh(
      this.distortion > 0 ? createGeometry(shape) : new THREE.BoxGeometry(size.x, size.y, size.z),
      palette[index % palette.length]
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    this.cubes.push({ body, mesh, size, shape });
    this.objects.push({ body, mesh });
  }

  // Advances the studio's simulation by the time that has passed.
  step(deltaSeconds) {
    this.world.step(1 / 60, deltaSeconds, 3);
    this.syncMeshes();
  }

  // One deterministic simulation tick: release the cubes that are due at this
  // step, then advance the world by exactly one fixed step.
  stepFixed() {
    while (!this.isComplete && this.stepCount >= this.cubes.length * SPAWN_INTERVAL_STEPS) {
      this.addNextCube();
    }
    this.world.step(FIXED_STEP_SECONDS);
    this.syncMeshes();
    this.stepCount += 1;
  }

  // Like stepFixed(), but watches for the end of the simulation: returns null
  // while the pile moves, then "settled" or "time limit".
  stepToRest() {
    this.stepFixed();
    this.restSeconds = this.isSettled ? this.restSeconds + FIXED_STEP_SECONDS : 0;
    const isAtRest = this.restSeconds > REST_SECONDS;
    if (!isAtRest && this.elapsedSeconds <= this.timeLimit) {
      return null;
    }
    if (this.extraRounds < MAX_EXTRA_ROUNDS && findHangingCubes(this.cubes).length > 0) {
      this.loosenCubes();
      return null;
    }
    return isAtRest ? "settled" : "time limit";
  }

  // Lets hanging cubes slide down: the walls lose their friction. Only piles that
  // need it get this, because without friction on the walls all piles are flatter.
  loosenCubes() {
    this.wallContact.friction = 0;
    this.cubes.forEach(({ body }) => body.wakeUp());
    this.restSeconds = 0;
    this.timeLimit = this.elapsedSeconds + EXTRA_SECONDS;
    this.extraRounds += 1;
  }

  dampCubes() {
    for (const { body } of this.cubes) {
      body.velocity.scale(LINEAR_SPEED_KEPT, body.velocity);
      body.angularVelocity.scale(ANGULAR_SPEED_KEPT, body.angularVelocity);
    }
  }

  syncMeshes() {
    for (const { mesh, body } of this.cubes) {
      mesh.position.copy(body.position);
      mesh.quaternion.copy(body.quaternion);
    }
  }

  get movingCubeCount() {
    return this.cubes.filter(({ body }) => body.sleepState !== CANNON.Body.SLEEPING && !hasLowMotion(body)).length;
  }

  get isSettled() {
    return this.isComplete && this.movingCubeCount === 0;
  }

  cubeLayout() {
    return this.cubes.map((object, index) => ({
      index,
      size: { ...object.size },
      position: {
        x: object.body.position.x,
        y: object.body.position.y,
        z: object.body.position.z,
      },
      quaternion: {
        x: object.body.quaternion.x,
        y: object.body.quaternion.y,
        z: object.body.quaternion.z,
        w: object.body.quaternion.w,
      },
    }));
  }

  // Puts all cubes where a saved layout has them. Returns false, without moving
  // any cube, if the layout does not fit this scene.
  applyCubeLayout(layout) {
    if (!this.isComplete || !Array.isArray(layout) || layout.length !== this.cubes.length
      || !layout.every((saved) => saved?.position && saved?.quaternion)) {
      return false;
    }
    this.cubes.forEach(({ body }, index) => {
      const { position, quaternion } = layout[index];
      body.position.set(position.x, position.y, position.z);
      body.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      body.velocity.set(0, 0, 0);
      body.angularVelocity.set(0, 0, 0);
      body.sleep();
    });
    this.syncMeshes();
    return true;
  }

  // Moves the camera so that the cubes and their floor shadows take up the share
  // `fill` of the picture (see framing.js), and returns the new view. It depends
  // only on where the cubes lie.
  frameCubes(fill) {
    const { camera } = this;
    camera.position.copy(START_VIEW.camera);
    camera.lookAt(START_VIEW.target.x, START_VIEW.target.y, START_VIEW.target.z);
    const corners = this.cubes.flatMap(cubeWorldVertices);
    camera.position.copy(fitCameraPosition([...corners, ...floorShadowPoints(this)], camera, fill));

    // The view turns around the middle of the pile.
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const middle = corners.reduce((sum, corner) => sum.add(corner), new THREE.Vector3()).divideScalar(corners.length);
    const distance = middle.sub(camera.position).dot(forward);
    const target = camera.position.clone().addScaledVector(forward, distance);
    return { camera: { ...camera.position }, target: { ...target } };
  }

  // The current view as a drawing for Artwork: every visible piece of a side and
  // every drop shadow is an Area, in coordinates of a width x height image.
  capture(width, height) {
    this.scene.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const sides = measure("visibility", () => findVisibleSides(this, width, height));
    const surfaces = buildSurfaces(this, width, height);
    const floorSurface = surfaces.floor();
    const surfaceUnder = ({ kind, cubeIndex, faceName }) => (kind === "floor"
      ? floorSurface
      : surfaces.shadowOnSide(sides.find((side) => side.cubeIndex === cubeIndex && side.faceName === faceName)));
    const pieces = sides.flatMap((side) => side.clippedScreenPolygons
      .map(sanitizeScreenPolygon)
      .filter(Boolean)
      .map((polygon) => ({ ...side, polygon, surface: surfaces.side(side) })));
    const shadows = measure("shadows", () => buildSceneShadows(this, width, height, sides));
    return {
      width,
      height,
      faces: pieces.map((piece, index) => Area.side(piece, index)),
      shadows: shadows.map((shadow, index) => Area.shadow({ ...shadow, surface: surfaceUnder(shadow.target) }, index)),
    };
  }
}

// A distorted cube for the physics. Its centre of mass is taken to be that of the perfect cube.
function createSolid({ corners, normals }) {
  const toCannon = ({ x, y, z }) => new CANNON.Vec3(x, y, z);
  const solid = new CANNON.ConvexPolyhedron({
    vertices: corners.map(toCannon),
    faces: CUBE_FACE_DEFS.map(({ indices }) => [...indices]),
    normals: CUBE_FACE_DEFS.map(({ name }) => toCannon(normals[name])),
  });
  // cannon-es lists every edge once per side and direction, which makes collisions slow.
  solid.uniqueEdges = CUBE_EDGE_PAIRS.map(([a, b]) => {
    const edge = toCannon(corners[b].clone().sub(corners[a]));
    edge.normalize();
    return edge;
  });
  return solid;
}

// The same for the live view, with two triangles per side.
function createGeometry({ corners }) {
  const points = CUBE_FACE_DEFS.flatMap(({ indices: [a, b, c, d] }) => [a, b, c, a, c, d].map((index) => corners[index]));
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.computeVertexNormals();
  return geometry;
}

// Quaternion.setFromEuler() of cannon-es for the order XYZ, with portable sine and cosine.
function setQuaternionFromEuler(quaternion, x, y, z) {
  const [c1, c2, c3] = [x, y, z].map((angle) => portableCos(angle / 2));
  const [s1, s2, s3] = [x, y, z].map((angle) => portableSin(angle / 2));
  quaternion.set(
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3
  );
}

function hasLowMotion(body) {
  return body.velocity.lengthSquared() < 0.025 && body.angularVelocity.lengthSquared() < 0.02;
}

function createLights() {
  // Rembrandt: minimal ambient so shadows go deep
  const ambient = new THREE.AmbientLight(0xffffff, 0.28);

  // Key light: warm, steep (70°), offset 30° to the left — one face blazing
  const key = new THREE.DirectionalLight(0xffffff, 4.2);
  key.position.set(-5, 18, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -16;
  key.shadow.camera.right = 16;
  key.shadow.camera.top = 16;
  key.shadow.camera.bottom = -16;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 40;

  // Fill: very cool, very dim — just enough to reveal shadow-side form
  const fill = new THREE.DirectionalLight(0xffffff, 0.18);
  fill.position.set(10, 6, -8);

  // Rim: faint warm edge light from behind to silhouette the tower
  const rim = new THREE.DirectionalLight(0xffffff, 0.32);
  rim.position.set(2, 4, -14);

  return { ambient, key, fill, rim };
}

function createWorld() {
  const world = new CANNON.World();
  world.gravity.set(0, -9.82, 0);
  world.broadphase = new CANNON.NaiveBroadphase();
  world.allowSleep = true;
  world.solver.iterations = 12;
  world.defaultContactMaterial.friction = FRICTION;
  world.defaultContactMaterial.restitution = RESTITUTION;
  return world;
}

function createMaterials() {
  return {
    ground: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0.0 }),
    cube: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
    cubeDark: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
    cubeLight: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 }),
    wall: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0.01 }),
  };
}
