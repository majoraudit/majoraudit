const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

function load(relativePath, mocks) {
  const source = readFileSync(path.join(__dirname, relativePath), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const module = { exports: {} };
  runInNewContext('(function(require, module, exports) {' + compiled + '\n})')(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] :
      name.startsWith('react') ? require(name) : {}, module, module.exports,
  );
  return module.exports;
}

test('concurrent semester saves merge into the latest worksheet after switching worksheets', async () => {
  let userData = { first_name: 'Before', FYP: { activeWorksheetID: '1', worksheets: [
    { id: '1', studentSemesters: [] }, { id: '2', studentSemesters: [] },
  ] } };
  const pending = [];
  const { useWorksheetActions } = load('../src/hooks/useWorksheetActions.ts', {
    react: { useCallback: (fn) => fn },
    '@/contexts/UserContext': { useUser: () => ({ userData,
      setUserData: (update) => { userData = update(userData); } }) },
    '@/hooks/useWorksheetManager': { useWorksheetManager: () => ({
      activeWorksheetId: '1', activeWorksheet: userData.FYP.worksheets[0],
    }) },
    '@/api/semesters': { apiCreateSemester: () => new Promise((resolve) => pending.push(resolve)) },
  });
  const { addSemester } = useWorksheetActions();
  const semester = (season) => ({ season, title: 'Term', studentCourses: [], isCompleted: false });
  const first = addSemester(semester(202503));
  const second = addSemester(semester(202601));
  userData = { ...userData, first_name: 'After', FYP: { ...userData.FYP, activeWorksheetID: '2' } };
  pending[1]({ id: 2 });
  await second;
  pending[0]({ id: 1 });
  await first;
  assert.equal(userData.first_name, 'After');
  assert.equal(userData.FYP.activeWorksheetID, '2');
  assert.deepEqual(Array.from(userData.FYP.worksheets[0].studentSemesters, (s) => s.season), [202503, 202601]);
  assert.equal(userData.FYP.worksheets[1].studentSemesters.length, 0);
});

function planner({ fail = false } = {}) {
  const state = [];
  let cursor = 0;
  let effects = [];
  let calls = 0;
  let failing = fail;
  const worksheet = { id: '1', name: 'Main Worksheet', studentSemesters: [] };
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in state)) state[index] = initial;
    return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  };
  const react = { useState, useEffect: (fn) => effects.push(fn), useRef: (value) => useState({ current: value })[0] };
  const timeline = load('../src/pages/CoursePlanning/semesterTimeline.ts', {});
  const { default: Planner } = load('../src/pages/CoursePlanning/CoursePlanning.tsx', {
    react,
    'react-router-dom': { useLocation: () => ({ pathname: '/course-planning', state: null }), useNavigate: () => () => {} },
    'react-dnd': { useDrop: () => [{}, () => {}] },
    '@/contexts/AppContext': { useApp: () => ({ appData: { courses: [] } }) },
    '@/contexts/UserContext': { useUser: () => ({ userData: { classYear: String(new Date().getFullYear() + 4) } }) },
    '@/hooks/useWorksheetManager': { useWorksheetManager: () => ({
      worksheets: [worksheet], activeWorksheet: worksheet, activeWorksheetId: '1',
      activeSemesters: worksheet.studentSemesters,
      isMainId: () => true,
    }) },
    '@/hooks/useWorksheetActions': { useWorksheetActions: () => ({ addSemester: async (semester) => {
      calls++;
      if (failing === true || failing === calls) throw new Error('Network failed');
      worksheet.studentSemesters = [...worksheet.studentSemesters, { ...semester, id: calls }];
      return { ok: true };
    } }) },
    '@/pages/Dashboard/getPlanSetupState': { getPlanSetupState: () => null },
    './coursePlanningNavigation': { readAddSemesterIntent: () => null, resolveAddSemesterIntent: () => 'none' },
    './semesterTimeline': timeline,
    clsx: { default: () => '' },
  });
  function elements(node) {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
  }
  function render() {
    cursor = 0;
    effects = [];
    const tree = Planner();
    effects.forEach((effect) => effect());
    return elements(tree);
  }
  return { render, worksheet, calls: () => calls, recover: () => { failing = false; } };
}

const settled = () => new Promise(setImmediate);

test('planner fills once, then inserts the adjacent semester from each button', async () => {
  const view = planner();
  view.render();
  view.render(); // React Strict Mode repeats effects before saves settle.
  await settled();
  const initialCalls = view.calls();
  assert.ok(initialCalls >= 8);
  view.render();
  assert.equal(view.calls(), initialCalls);
  for (const direction of ['before', 'after']) {
    const button = view.render().find((node) => node.type === 'button' &&
      node.props.children.includes(` Insert semester ${direction}`));
    assert.ok(button);
    await button.props.onClick();
  }
  assert.equal(view.calls(), initialCalls + 2);
  const seasons = view.worksheet.studentSemesters.map((semester) => semester.season);
  assert.equal(new Set(seasons).size, seasons.length);
});

test('failed initialization stops and can be retried explicitly', async () => {
  const view = planner({ fail: true });
  view.render();
  await settled();
  const calls = view.calls();
  let tree = view.render();
  assert.ok(tree.some((node) => node.props?.role === 'alert'));
  await settled();
  view.render();
  assert.equal(view.calls(), calls);
  view.recover();
  tree.find((node) => node.type === 'button' && node.props.children === 'Retry loading plan').props.onClick();
  view.render();
  await settled();
  tree = view.render();
  assert.equal(tree.some((node) => node.props?.role === 'alert'), false);
  assert.equal(view.worksheet.studentSemesters.length, calls);
});

test('retry after a partial failure saves only the missing semester', async () => {
  const view = planner({ fail: 2 });
  view.render();
  await settled();
  const calls = view.calls();
  assert.equal(view.worksheet.studentSemesters.length, calls - 1);
  view.recover();
  view.render().find((node) => node.type === 'button' &&
    node.props.children === 'Retry loading plan').props.onClick();
  view.render();
  await settled();
  assert.equal(view.calls(), calls + 1);
  const seasons = view.worksheet.studentSemesters.map((semester) => semester.season);
  assert.equal(seasons.length, calls);
  assert.equal(new Set(seasons).size, seasons.length);
});

test('duplicate fall, spring and summer selections show an inline explanation without saving', async () => {
  for (const [term, suffix] of [['Fall', 3], ['Spring', 1], ['Summer', 2]]) {
    const view = planner();
    view.render();
    await settled();
    const year = new Date().getFullYear();
    if (term === 'Summer') {
      view.worksheet.studentSemesters.push({ id: 99, season: year * 100 + 2,
        title: 'Summer', studentCourses: [], isCompleted: false });
    }
    const calendarYear = term === 'Spring' ? year + 1 : year;
    const academicYear = calendarYear - (suffix === 3 ? 0 : 1);
    const selectYear = (value) => view.render().find((node) =>
      typeof node.props?.onSelect === 'function' && Array.isArray(node.props.children) &&
      node.props.children[0] === String(value)).props.onSelect({ preventDefault() {} });
    view.render().find((node) => node.props?.children === term &&
      typeof node.props.onSelect === 'function').props.onSelect({ preventDefault() {} });
    selectYear(academicYear);
    const message = () => view.render().find((node) => node.props?.id === 'duplicate-semester-message');
    assert.ok(message()); // Explains the conflict even before a label is entered.
    assert.equal(message().props.role, 'alert');
    assert.match(message().props.children, /already exists/);
    view.render().find((node) => node.type === 'input' && node.props.name === 'title')
      .props.onChange({ target: { name: 'title', value: 'My semester' } });
    const calls = view.calls();
    const create = view.render().find((node) => node.props?.children === 'Create semester');
    assert.equal(create.props['aria-describedby'], 'duplicate-semester-message');
    await create.props.onClick();
    assert.equal(view.calls(), calls);
    assert.equal(view.render().find((node) => node.type === 'input' && node.props.name === 'title').props.value,
      'My semester');
    selectYear(year + 6);
    assert.equal(message(), undefined);
  }
});
