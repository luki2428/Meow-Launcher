// Decides what a push to main or beta publishes. Pure logic, tested in tests/release.test.ts.
// In CI: node scripts/release-plan.ts --github (reads env, writes $GITHUB_OUTPUT).
import { appendFileSync, readFileSync } from 'node:fs'

export interface ReleaseInput {
  /** Branch that was pushed. */
  ref: string
  /** "version" from package.json: always a plain X.Y.Z. */
  version: string
  /** github.run_number; re-running a job keeps it, so a re-run never publishes twice. */
  runNumber: string
  /** Tag of the newest stable release (GitHub "latest"), or null before the first one. */
  latestStable: string | null
  /** Every tag that already exists in the repository. */
  tags: string[]
}

export type ReleasePlan =
  | { publish: true; version: string; tag: string; prerelease: boolean }
  | { publish: false; reason: string }

const PLAIN = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

function parse(version: string): [number, number, number] | null {
  const match = PLAIN.exec(version.replace(/^v/, ''))
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function newer(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export function planRelease(input: ReleaseInput): ReleasePlan {
  if (input.ref !== 'main' && input.ref !== 'beta')
    return { publish: false, reason: `Wydania powstają tylko z main i beta (jest: ${input.ref}).` }
  const version = parse(input.version)
  if (!version || input.version.startsWith('v'))
    throw new Error(
      `"version" w package.json musi mieć postać X.Y.Z (jest: ${input.version}). Beta dopisuje -beta.N sama.`
    )
  if (!/^\d{1,9}$/.test(input.runNumber))
    throw new Error(`Nieprawidłowy numer uruchomienia: ${input.runNumber}`)
  const stable = input.latestStable ? parse(input.latestStable) : null
  if (input.latestStable && !stable)
    throw new Error(`Ostatnie stabilne wydanie ma nietypowy tag: ${input.latestStable}`)
  const tags = new Set(input.tags)

  if (input.ref === 'main') {
    const tag = `v${input.version}`
    if (tags.has(tag))
      return {
        publish: false,
        reason: `${tag} jest już wydana. Podbij "version" w package.json, żeby wydać nową wersję.`
      }
    if (stable && !newer(version, stable))
      throw new Error(
        `Wersja ${input.version} nie jest nowsza niż ostatnie wydanie ${input.latestStable}.`
      )
    return { publish: true, version: input.version, tag, prerelease: false }
  }

  // X.Y.Z-beta.N sorts below X.Y.Z, so a beta of an already released version would never reach anyone.
  if (tags.has(`v${input.version}`) || (stable && !newer(version, stable)))
    throw new Error(
      `Beta musi mieć wersję nowszą niż ostatnie stabilne wydanie (${input.latestStable ?? `v${input.version}`}). Podbij "version" w package.json na branchu beta.`
    )
  const full = `${input.version}-beta.${input.runNumber}`
  const tag = `v${full}`
  if (tags.has(tag))
    return { publish: false, reason: `${tag} jest już wydana (ponowne uruchomienie).` }
  return { publish: true, version: full, tag, prerelease: true }
}

function github(): void {
  const env = process.env
  try {
    const plan = planRelease({
      ref: env.REF_NAME ?? '',
      version: JSON.parse(readFileSync('package.json', 'utf8')).version,
      runNumber: env.RUN_NUMBER ?? '',
      latestStable: env.LATEST_STABLE?.trim() || null,
      tags: (env.TAGS ?? '').split(/\s+/).filter(Boolean)
    })
    const lines = plan.publish
      ? [
          'publish=true',
          `version=${plan.version}`,
          `tag=${plan.tag}`,
          `prerelease=${plan.prerelease}`
        ]
      : ['publish=false']
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines.join('\n') + '\n')
    console.log(plan.publish ? `Wydanie: ${plan.tag}` : `::notice::${plan.reason}`)
  } catch (error) {
    console.log(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

if (process.argv.includes('--github')) github()
