import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRelease, type ReleaseInput } from '../scripts/release-plan'

const input = (patch: Partial<ReleaseInput>): ReleaseInput => ({
  ref: 'main',
  version: '1.0.0',
  runNumber: '42',
  latestStable: null,
  tags: [],
  ...patch
})

test('release: the first push to main publishes the package.json version as stable', () => {
  assert.deepEqual(planRelease(input({})), {
    publish: true,
    version: '1.0.0',
    tag: 'v1.0.0',
    prerelease: false
  })
})

test('release: main only runs tests while the version is already released', () => {
  const plan = planRelease(input({ latestStable: 'v1.0.0', tags: ['v1.0.0'] }))
  assert.equal(plan.publish, false)
})

test('release: main refuses a version older than the latest stable release', () => {
  assert.throws(
    () => planRelease(input({ version: '1.0.0', latestStable: 'v1.2.0', tags: ['v1.2.0'] })),
    /nie jest nowsza/
  )
})

test('release: beta publishes X.Y.Z-beta.N as a prerelease and skips a re-run', () => {
  const plan = planRelease(
    input({ ref: 'beta', version: '1.1.0', latestStable: 'v1.0.0', tags: ['v1.0.0'] })
  )
  assert.deepEqual(plan, {
    publish: true,
    version: '1.1.0-beta.42',
    tag: 'v1.1.0-beta.42',
    prerelease: true
  })
  const rerun = planRelease(
    input({ ref: 'beta', version: '1.1.0', latestStable: 'v1.0.0', tags: ['v1.1.0-beta.42'] })
  )
  assert.equal(rerun.publish, false)
})

test('release: beta of an already released version fails loudly instead of shipping a lower version', () => {
  assert.throws(
    () =>
      planRelease(
        input({ ref: 'beta', version: '1.0.0', latestStable: 'v1.0.0', tags: ['v1.0.0'] })
      ),
    /Podbij/
  )
})

test('release: odd input never reaches the shell', () => {
  assert.throws(() => planRelease(input({ version: '1.0.0-beta.1' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ version: '1.0.0"; rm -rf /' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ version: 'v1.0.0' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ runNumber: '1; echo' })), /numer/)
  assert.throws(() => planRelease(input({ latestStable: 'latest' })), /nietypowy/)
  assert.equal(planRelease(input({ ref: 'feature/x' })).publish, false)
})
