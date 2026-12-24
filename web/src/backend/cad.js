// Emscripten library: lets the CAD module report progress while it is busy.
addToLibrary({
  report_progress: (tessellating, fraction) => Module['report']?.(tessellating, fraction),
});
