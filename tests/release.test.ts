import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRelease, type ReleaseInput } from '../scripts/release-plan'

const input = (patch: Partial<ReleaseInput>): ReleaseInput => ({
  ref: 'main',
  version: '1.0.0',
  runNumber: '42',
  latestStable: null,
  tags: [],
  appChanged: true,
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

test('release: a change to the app on main publishes the next patch on its own', () => {
  assert.deepEqual(planRelease(input({ latestStable: 'v1.0.0', tags: ['v1.0.0'] })), {
    publish: true,
    version: '1.0.1',
    tag: 'v1.0.1',
    prerelease: false
  })
  // package.json may lag behind the released versions; the latest release decides.
  const behind = planRelease(input({ latestStable: 'v1.2.3', tags: ['v1.0.0', 'v1.2.3'] }))
  assert.equal(behind.publish && behind.version, '1.2.4')
})

test('release: docs, site or config only on main publishes nothing', () => {
  const plan = planRelease(input({ latestStable: 'v1.0.0', tags: ['v1.0.0'], appChanged: false }))
  assert.equal(plan.publish, false)
})

test('release: a minor or major raised by hand in package.json wins', () => {
  assert.deepEqual(
    planRelease(input({ version: '1.1.0', latestStable: 'v1.0.7', tags: ['v1.0.7'] })),
    { publish: true, version: '1.1.0', tag: 'v1.1.0', prerelease: false }
  )
  // Even without app changes: a raised version is a deliberate release.
  const deliberate = planRelease(
    input({ version: '2.0.0', latestStable: 'v1.0.7', tags: ['v1.0.7'], appChanged: false })
  )
  assert.equal(deliberate.publish && deliberate.tag, 'v2.0.0')
})

test('release: the automatic patch skips tags that already exist', () => {
  const plan = planRelease(
    input({ latestStable: 'v1.0.0', tags: ['v1.0.0', 'v1.0.1', 'v1.0.2-beta.7', 'v1.0.2'] })
  )
  assert.equal(plan.publish && plan.version, '1.0.3')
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

test('release: beta of an already released version becomes a beta of the next patch', () => {
  const plan = planRelease(
    input({ ref: 'beta', version: '1.0.0', latestStable: 'v1.0.0', tags: ['v1.0.0'] })
  )
  assert.equal(plan.publish && plan.tag, 'v1.0.1-beta.42')
})

test('release: odd input never reaches the shell', () => {
  assert.throws(() => planRelease(input({ version: '1.0.0-beta.1' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ version: '1.0.0"; rm -rf /' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ version: 'v1.0.0' })), /X\.Y\.Z/)
  assert.throws(() => planRelease(input({ runNumber: '1; echo' })), /numer/)
  assert.throws(() => planRelease(input({ latestStable: 'latest' })), /nietypowy/)
  assert.equal(planRelease(input({ ref: 'feature/x' })).publish, false)
})
