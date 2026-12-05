const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_SETTINGS,
  normalizeSettings,
  isPointInSafeTriangle,
  createHoverController
} = require('../src/state.js');

function createFakeTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeout(fn, ms) {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      tasks.delete(id);
    },
    runAll() {
      const entries = Array.from(tasks.entries());
      for (const [id, task] of entries) {
        if (tasks.has(id)) {
          tasks.delete(id);
          task.fn();
        }
      }
    },
    pendingCount() {
      return tasks.size;
    },
    lastDelay() {
      const vals = Array.from(tasks.values());
      return vals.length ? vals[vals.length - 1].ms : null;
    }
  };
}

test('normalizeSettings applies defaults and clamps out-of-range values', () => {
  assert.deepEqual(normalizeSettings(), DEFAULT_SETTINGS);
  assert.equal(normalizeSettings({ enabled: false }).cleanShareLink, true);
  const clamped = normalizeSettings({
    enabled: false,
    cleanShareLink: false,
    hoverDelayMs: -50,
    crossGraceMs: 99999,
    panelWidthPx: 120,
    panelOpacity: 2.5
  });
  assert.equal(clamped.enabled, false);
  assert.equal(clamped.cleanShareLink, false);
  assert.equal(clamped.hoverDelayMs, 0);
  assert.equal(clamped.crossGraceMs, 3000);
  assert.equal(clamped.panelWidthPx, 300);
  assert.equal(clamped.panelOpacity, 1);
});

test('hovering trigger opens panel after hoverDelayMs and cancels if mouse leaves early', () => {
  const timers = createFakeTimers();
  const commands = [];
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 150 },
    onCommand: (cmd) => commands.push(cmd)
  });

  ctrl.onTriggerEnter('comment');
  assert.equal(timers.lastDelay(), 150);
  assert.equal(ctrl.getState().isOpen, false);

  ctrl.onTriggerLeave('comment');
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, false);
  assert.equal(commands.length, 0);

  ctrl.onTriggerEnter('comment');
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, true);
  assert.equal(ctrl.getState().activeTab, 'comment');
  assert.equal(commands[0].type, 'OPEN_PANEL');
  assert.equal(commands[0].tab, 'comment');
});

test('hovering another trigger while open switches tab immediately', () => {
  const timers = createFakeTimers();
  const commands = [];
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0 },
    onCommand: (cmd) => commands.push(cmd)
  });

  ctrl.onTriggerEnter('comment');
  assert.equal(ctrl.getState().activeTab, 'comment');

  ctrl.onTriggerLeave('comment');
  ctrl.onTriggerEnter('ai');
  assert.equal(ctrl.getState().activeTab, 'ai');

  ctrl.onTriggerLeave('ai');
  ctrl.onTriggerEnter('author');
  assert.equal(ctrl.getState().activeTab, 'author');
  assert.equal(commands.filter((c) => c.type === 'OPEN_PANEL').length, 3);
});

test('isPointInSafeTriangle bounds safe corridor strictly by button div height', () => {
  const triggerRect = { left: 1150, right: 1220, top: 743, bottom: 851 };
  const panelRect = { left: 658, right: 1138, top: 70, bottom: 1226 };
  const exitPoint = { x: 1180, y: 797 };

  // Inside gap between button and panel within button div height -> safe
  assert.equal(isPointInSafeTriangle(1144, 797, triggerRect, panelRect, exitPoint), true);
  assert.equal(isPointInSafeTriangle(1142, 750, triggerRect, panelRect, exitPoint), true);
  assert.equal(isPointInSafeTriangle(1142, 845, triggerRect, panelRect, exitPoint), true);

  // Sliding down onto Collect / Share (below triggerRect.bottom) -> outside!
  assert.equal(isPointInSafeTriangle(1180, 855, triggerRect, panelRect, exitPoint), false);
  assert.equal(isPointInSafeTriangle(1144, 860, triggerRect, panelRect, exitPoint), false);
  assert.equal(isPointInSafeTriangle(1180, 965, triggerRect, panelRect, exitPoint), false);

  // Sliding up onto Like (above triggerRect.top) -> outside!
  assert.equal(isPointInSafeTriangle(1180, 740, triggerRect, panelRect, exitPoint), false);
  assert.equal(isPointInSafeTriangle(1144, 735, triggerRect, panelRect, exitPoint), false);

  // Moving right past button right edge -> outside!
  assert.equal(isPointInSafeTriangle(1225, 797, triggerRect, panelRect, exitPoint), false);
});

test('safe triangle keeps panel open while moving left toward panel, and closes fast when sliding down to collect/share', () => {
  const timers = createFakeTimers();
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0, crossGraceMs: 500, outsideTriangleGraceMs: 80, panelLeaveGraceMs: 200 }
  });

  const triggerRect = { left: 1150, right: 1220, top: 743, bottom: 851 };
  const panelRect = { left: 658, right: 1138, top: 70, bottom: 1226 };

  // Case 1: Exit left into gap -> uses crossGraceMs, entering panel keeps open
  ctrl.onTriggerEnter('comment');
  ctrl.onTriggerLeave('comment', {
    triggerRect,
    panelRect,
    pointer: { x: 1146, y: 797 },
    exitPoint: { x: 1170, y: 797 }
  });
  assert.equal(timers.lastDelay(), 500);

  // Deviate down below button div height while in gap -> switches to fast 80ms close
  ctrl.onPointerMove(1144, 860, panelRect, 200);
  assert.equal(timers.lastDelay(), 80);
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, false);

  // Case 2: Slide straight down onto Collect button -> immediate 80ms fast close
  ctrl.onTriggerEnter('comment');
  ctrl.onTriggerLeave('comment', {
    triggerRect,
    panelRect,
    pointer: { x: 1180, y: 855 },
    exitPoint: { x: 1180, y: 848 }
  });
  assert.equal(timers.lastDelay(), 80);
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, false);

  // Case 3: Enter panel cleanly, then leave panel
  ctrl.onTriggerEnter('comment');
  ctrl.onTriggerLeave('comment', {
    triggerRect,
    panelRect,
    pointer: { x: 1146, y: 797 },
    exitPoint: { x: 1170, y: 797 }
  });
  ctrl.onPanelEnter();
  assert.equal(timers.pendingCount(), 0);
  ctrl.onPanelLeave();
  assert.equal(timers.lastDelay(), 200);
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, false);
});

test('trigger click keeps hover panel open on comment/AI and preserves native click on author', () => {
  const timers = createFakeTimers();
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0 }
  });

  ctrl.onTriggerEnter('comment');
  assert.equal(ctrl.getState().isOpen, true);

  const clickOpen = ctrl.onTriggerClick('comment');
  assert.equal(clickOpen.preventDefault, true);
  assert.equal(clickOpen.action, 'keep_open');
  assert.equal(ctrl.getState().isOpen, true);

  const authorClick = ctrl.onTriggerClick('author');
  assert.equal(authorClick.preventDefault, false);
  assert.equal(authorClick.action, 'native');
});

test('video switch always closes open hover panel', () => {
  const timers = createFakeTimers();
  const commands = [];
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0 },
    onCommand: (cmd) => commands.push(cmd)
  });

  ctrl.onVideoChange('vid:1');
  ctrl.onTriggerEnter('comment');
  assert.equal(ctrl.getState().isOpen, true);

  const res = ctrl.onVideoChange('vid:2');
  assert.equal(res.action, 'closed');
  assert.equal(ctrl.getState().isOpen, false);
  assert.equal(commands[commands.length - 1].type, 'CLOSE_PANEL');
  assert.equal(commands[commands.length - 1].reason, 'video_changed');
});

test('outside click and Escape close any open hover panel', () => {
  const timers = createFakeTimers();
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0 }
  });

  ctrl.onTriggerEnter('comment');
  assert.equal(ctrl.onOutsideClick(), true);
  assert.equal(ctrl.getState().isOpen, false);

  ctrl.onTriggerEnter('ai');
  assert.equal(ctrl.onEscape(), true);
  assert.equal(ctrl.getState().isOpen, false);
});

test('pinning keeps panel open across panel leave, trigger leave, pointer move, and outside click, and unpins+closes on video change', () => {
  const timers = createFakeTimers();
  const commands = [];
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0, crossGraceMs: 500, outsideTriangleGraceMs: 80, panelLeaveGraceMs: 200 },
    onCommand: (cmd) => commands.push(cmd)
  });

  const triggerRect = { left: 1150, right: 1220, top: 743, bottom: 851 };
  const panelRect = { left: 658, right: 1138, top: 70, bottom: 1226 };

  ctrl.onVideoChange('vid:100');
  ctrl.onTriggerEnter('comment');
  ctrl.onTriggerLeave('comment');
  ctrl.onPanelEnter();

  // Double-click toggles pin on
  assert.equal(ctrl.togglePin(), true);
  assert.equal(ctrl.getState().isPinned, true);

  // Leaving panel does NOT close or schedule close while pinned
  ctrl.onPanelLeave();
  assert.equal(timers.pendingCount(), 0);
  assert.equal(ctrl.getState().isOpen, true);

  // Leaving trigger outside safe triangle / moving pointer outside does NOT close while pinned
  ctrl.onTriggerEnter('ai');
  assert.equal(ctrl.getState().activeTab, 'ai');
  assert.equal(ctrl.getState().isPinned, true);
  ctrl.onTriggerLeave('ai', {
    triggerRect,
    panelRect,
    pointer: { x: 1180, y: 900 },
    exitPoint: { x: 1180, y: 850 }
  });
  ctrl.onPointerMove(1180, 920, panelRect, 200);
  assert.equal(timers.pendingCount(), 0);

  // Outside click on video does NOT close pinned panel
  assert.equal(ctrl.onOutsideClick(), false);
  assert.equal(ctrl.getState().isOpen, true);
  assert.equal(ctrl.getState().isPinned, true);

  // Sliding to next video unpins and automatically closes panel
  const changeRes = ctrl.onVideoChange('vid:200');
  assert.equal(changeRes.action, 'closed');
  assert.equal(ctrl.getState().isOpen, false);
  assert.equal(ctrl.getState().isPinned, false);
  assert.equal(commands[commands.length - 1].reason, 'video_changed');
});

test('unpinning while inside panel waits for panel leave, and Escape / closeNow always clear pin', () => {
  const timers = createFakeTimers();
  const ctrl = createHoverController({
    timers,
    settings: { hoverDelayMs: 0, panelLeaveGraceMs: 200 }
  });

  ctrl.onTriggerEnter('comment');
  ctrl.onTriggerLeave('comment');
  ctrl.onPanelEnter();
  assert.equal(ctrl.togglePin(), true);

  // Double-clicking again while inside panel unpins without closing immediately
  assert.equal(ctrl.togglePin(), false);
  assert.equal(ctrl.getState().isPinned, false);
  assert.equal(ctrl.getState().isOpen, true);
  assert.equal(timers.pendingCount(), 0);

  // Leaving panel now closes after panelLeaveGraceMs
  ctrl.onPanelLeave();
  assert.equal(timers.lastDelay(), 200);
  timers.runAll();
  assert.equal(ctrl.getState().isOpen, false);

  // Escape unpins and closes
  ctrl.onTriggerEnter('comment');
  ctrl.onPanelEnter();
  ctrl.setPinned(true);
  assert.equal(ctrl.onEscape(), true);
  assert.equal(ctrl.getState().isOpen, false);
  assert.equal(ctrl.getState().isPinned, false);
});
