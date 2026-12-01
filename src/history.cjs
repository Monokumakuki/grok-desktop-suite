function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

class HistoryStack {
  constructor(limit = 60, coalesceMs = 800) {
    this.limit = limit;
    this.coalesceMs = coalesceMs;
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  record(before, after, mergeKey = '') {
    if (!before || !after) return false;
    const bStr = JSON.stringify(before);
    const aStr = JSON.stringify(after);
    if (bStr === aStr) return false;

    this.redoStack.length = 0;
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (mergeKey && top && top.mergeKey === mergeKey && now - top.ts <= this.coalesceMs) {
      top.after = deepClone(after);
      top.ts = now;
      if (JSON.stringify(top.before) === aStr) {
        this.undoStack.pop();
      }
      return true;
    }

    this.undoStack.push({
      before: deepClone(before),
      after: deepClone(after),
      mergeKey,
      ts: now,
    });
    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
    }
    return true;
  }

  undo(applyState) {
    const entry = this.undoStack.pop();
    if (!entry) return { ok: false, canUndo: this.canUndo, canRedo: this.canRedo };
    this.redoStack.push(entry);
    if (typeof applyState === 'function') applyState(deepClone(entry.before));
    return { ok: true, state: deepClone(entry.before), canUndo: this.canUndo, canRedo: this.canRedo };
  }

  redo(applyState) {
    const entry = this.redoStack.pop();
    if (!entry) return { ok: false, canUndo: this.canUndo, canRedo: this.canRedo };
    this.undoStack.push(entry);
    if (typeof applyState === 'function') applyState(deepClone(entry.after));
    return { ok: true, state: deepClone(entry.after), canUndo: this.canUndo, canRedo: this.canRedo };
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

module.exports = { HistoryStack, deepClone };
