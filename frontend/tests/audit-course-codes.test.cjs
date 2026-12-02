const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const source = readFileSync(path.join(__dirname, '../src/api/majors.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const api = { exports: {} };
runInNewContext('(function(require, module, exports) {' + compiled + '\n})')(
  (name) => {
    if (name === './apiClient') return { fetchCsrfToken() {} };
    if (name === '@/constants') return { apiUrl: '/api' };
    throw new Error(`Unexpected dependency: ${name}`);
  }, api, api.exports,
);

test('audit assignments display custom codes and preserve catalog fallbacks', () => {
  const projected = api.exports.projectAuditRequirements({
    program: { requirements: [] },
    attempts: [
      { attempt_id: '1', canonical_course_id: 'ENGL1020' },
      { attempt_id: '2', canonical_course_id: 'CUSTOM39', enrolled_under_code: 'ENGL 5555*' },
      { attempt_id: '3', canonical_course_id: 'CUSTOM40', enrolled_under_code: 'Independent Study*' },
    ],
    audit: {
      assignments: ['1', '2', '3'].map((attempt_id) => ({ attempt_id, requirement_id: 'writing' })),
      requirements: [{ requirement_id: 'writing' }],
    },
  });
  assert.equal(projected[0].selected.map(({ course_id }) => course_id).join(', '),
    'ENGL1020, ENGL 5555*, Independent Study*');
});
