const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

// Exercise the modal's event handlers without adding a DOM or test framework.
function modal({ courseCount = 3, onConfirm = async () => ({ ok: true }) } = {}) {
  const state = [];
  let cursor = 0;
  let cancelled = 0;
  let confirmed = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (value) => { state[index] = value; }];
    },
    useEffect() {},
  };
  const source = readFileSync(path.join(__dirname,
    '../src/pages/CoursePlanning/components/DeleteSemesterModal.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const module = { exports: {} };
  runInNewContext('(function(require, module, exports) {' + compiled + '\n})')(
    (name) => name === 'react' ? react : require(name), module, module.exports,
  );
  function render() {
    cursor = 0;
    return module.exports.default({
      open: true,
      semesterTitle: 'Fall',
      academicYearLabel: '2025-2026',
      courseCount,
      onCancel: () => { cancelled++; },
      onConfirm: () => { confirmed++; return onConfirm(); },
    });
  }
  function elements(node) {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
  }
  function find(predicate) { return elements(render()).find(predicate); }
  function button(labels) {
    return find((node) => node.type === 'button' && labels.includes(node.props.children));
  }
  return {
    del: () => button(['Delete semester', 'Deleting…']),
    cancel: () => button(['Cancel']),
    lostText: () => find((node) => typeof node.props?.children === 'string' &&
      node.props.children.endsWith('will be lost.'))?.props.children,
    error: () => find((node) => node.props?.role === 'alert')?.props.children,
    cancelled: () => cancelled,
    confirmed: () => confirmed,
  };
}

test('nothing is deleted until the user confirms', () => {
  const m = modal();
  assert.ok(m.del());
  assert.equal(m.confirmed(), 0);
});

test('shows how many courses will be lost', () => {
  assert.equal(modal({ courseCount: 3 }).lostText(), '3 courses will be lost.');
  assert.equal(modal({ courseCount: 1 }).lostText(), '1 course will be lost.');
  assert.equal(modal({ courseCount: 0 }).lostText(), undefined);
});

test('cancel closes without deleting', () => {
  const m = modal();
  m.cancel().props.onClick();
  assert.equal(m.cancelled(), 1);
  assert.equal(m.confirmed(), 0);
});

test('confirm deletes once and disables buttons while pending', async () => {
  let finish;
  const m = modal({ onConfirm: () => new Promise((resolve) => { finish = resolve; }) });
  const deleting = m.del().props.onClick();
  assert.equal(m.confirmed(), 1);
  assert.equal(m.del().props.disabled, true);
  assert.equal(m.cancel().props.disabled, true);
  await m.del().props.onClick(); // second click while pending is ignored
  assert.equal(m.confirmed(), 1);
  finish({ ok: true });
  await deleting;
  assert.equal(m.error(), undefined);
});

test('failed deletes keep the modal open with a retryable error', async () => {
  for (const onConfirm of [
    async () => ({ ok: false, error: "Couldn't delete the semester." }),
    async () => { throw new Error('Network failed'); },
  ]) {
    const m = modal({ onConfirm });
    await m.del().props.onClick();
    assert.ok(m.error());
    assert.equal(m.cancelled(), 0);
    assert.equal(m.del().props.disabled, false);
  }
});
