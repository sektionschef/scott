// How long each step of a render took. Release mode publishes the result as
// window.camogliTimings; debugPerformance.html shows it. The times never
// influence the drawing.

const durations = {};

// Runs `work` and adds its time, in milliseconds, to `step`. Steps must not be
// nested, so that their sum is the time of the whole render.
export function measure(step, work) {
  const startedAt = performance.now();
  try {
    return work();
  } finally {
    durations[step] = (durations[step] || 0) + performance.now() - startedAt;
  }
}

export function readDurations() {
  return { ...durations };
}
