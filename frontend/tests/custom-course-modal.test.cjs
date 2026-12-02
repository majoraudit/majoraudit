const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

// Exercise the modal's event handlers without adding a DOM or test framework.
function modal(onCreate) {
  const state = [];
  let cursor = 0;
  let closed = false;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (value) => { state[index] = value; }];
    },
    useEffect() {},
    useMemo: (callback) => callback(),
  };
  const source = readFileSync(path.join(__dirname,
    '../src/pages/CoursePlanning/components/CustomCourseModal.tsx'), 'utf8');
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
      onClose: () => { closed = true; },
      semester: { season: 202603, title: 'Fall' },
      onCreate,
    });
  }
  function elements(node) {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
  }
  function find(predicate) { return elements(render()).find(predicate); }
  find((node) => node.type === 'input').props.onChange({ target: { value: 'Research' } });
  find((node) => node.type === 'select').props.onChange({ target: { value: 'Hu' } });
  return {
    save: () => find((node) => node.type === 'button' &&
      ['Save custom course', 'Saving…'].includes(node.props.children)),
    error: () => find((node) => node.props?.role === 'alert')?.props.children,
    closed: () => closed,
  };
}

test('custom course closes only after a successful save', async () => {
  let finish;
  let submitted;
  const form = modal((semester, data) => {
    submitted = { semester, data };
    return new Promise((resolve) => { finish = resolve; });
  });
  const saving = form.save().props.onClick();
  assert.equal(form.closed(), false);
  assert.equal(form.save().props.disabled, true);
  assert.equal(submitted.data.title, 'Research');
  assert.equal(submitted.data.distribution, 'Hu');
  assert.equal(submitted.data.credits, 1);
  finish({ ok: true });
  await saving;
  assert.equal(form.closed(), true);
});

test('rejected saves preserve the modal and show a retryable error', async () => {
  for (const onCreate of [
    async () => ({ ok: false, error: 'Course already in semester.' }),
    async () => { throw new Error('Network failed'); },
  ]) {
    const form = modal(onCreate);
    await form.save().props.onClick();
    assert.equal(form.closed(), false);
    assert.ok(form.error());
    assert.equal(form.save().props.disabled, false);
  }
});
