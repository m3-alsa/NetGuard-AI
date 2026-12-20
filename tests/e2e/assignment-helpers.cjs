const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:5183/'
async function call(page, path, data, expected) {
  const result = await page.evaluate(
    async ({ path, data }) => {
      const response = await fetch(
        '/api/v1/' + path,
        data
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            }
          : {},
      )
      return { status: response.status, body: await response.json().catch(() => null) }
    },
    { path, data },
  )
  assert.equal(result.status, expected || 200, path + ' returned ' + result.status)
  return result.body
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })

module.exports = { base, call, button }
