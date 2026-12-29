// How the cubes fell, step by step, so that the live view can show it after the
// pile has been computed.

const VALUES_PER_CUBE = 7; // position x, y, z and quaternion x, y, z, w

export class FallRecording {
  constructor(scene) {
    this.scene = scene;
    this.steps = [];
  }

  get length() {
    return this.steps.length;
  }

  // Remembers where the cubes are now. Cubes that are not released yet are missing.
  addStep() {
    const { cubes } = this.scene;
    const step = new Float32Array(cubes.length * VALUES_PER_CUBE);
    cubes.forEach(({ mesh }, index) => {
      mesh.position.toArray(step, index * VALUES_PER_CUBE);
      mesh.quaternion.toArray(step, index * VALUES_PER_CUBE + 3);
    });
    this.steps.push(step);
  }

  // Moves the visible cubes to where they were in this step. The physics stays as it is.
  show(stepIndex) {
    const step = this.steps[stepIndex];
    this.scene.cubes.forEach(({ mesh }, index) => {
      const offset = index * VALUES_PER_CUBE;
      mesh.visible = offset < step.length;
      if (mesh.visible) {
        mesh.position.fromArray(step, offset);
        mesh.quaternion.fromArray(step, offset + 3);
      }
    });
  }
}
