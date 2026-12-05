// Decides what a push to main or beta publishes. Pure logic, tested in tests/release.test.ts.
// In CI: node scripts/release-plan.ts --github (reads env, writes $GITHUB_OUTPUT).
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'

/**
 * Paths that never end up in the installed app. A push that touches only these (docs, the
 * download page, the remote launcher config, tests, CI) does not publish a new version.
 */
export const NON_APP_PATHSPECS = [
  ':(exclude)docs',
  ':(exclude)site',
  ':(exclude)launcher-config',
  ':(exclude)tests',
  ':(exclude)examples',
  ':(exclude)scripts',
  ':(exclude,glob)**/*.md',
  ':(exclude,glob).*',
  ':(exclude,glob).*/**',
  ':(exclude)eslint.config.mjs',
  ':(exclude)tsconfig.tests.json'
]

export interface ReleaseInput {
  /** Branch that was pushed. */
  ref: string
  /**
   * "version" from package.json: always a plain X.Y.Z. Raise it by hand only for a minor or major
   * release; patch versions are picked automatically.
   */
  version: string
  /** github.run_number; re-running a job keeps it, so a re-run never publishes twice. */
  runNumber: string
  /** Tag of the newest stable release (GitHub "latest"), or null before the first one. */
  latestStable: string | null
  /** Every tag that already exists in the repository. */
  tags: string[]
  /** Whether anything that ships in the app changed since latestStable. */
  appChanged: boolean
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

/** The first X.Y.(Z+n) after the given version whose tag is still free. */
function nextPatch([major, minor, patch]: [number, number, number], tags: Set<string>): string {
  let next = patch + 1
  while (tags.has(`v${major}.${minor}.${next}`)) next++
  return `${major}.${minor}.${next}`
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

  // A version raised by hand in package.json wins; otherwise the next free patch after the latest
  // stable release. X.Y.Z-beta.N sorts below X.Y.Z, so a beta is always of a not yet released version.
  const manual = (!stable || newer(version, stable)) && !tags.has(`v${input.version}`)
  const base = manual ? input.version : nextPatch(stable ?? version, tags)

  if (input.ref === 'main') {
    if (!manual && !input.appChanged)
      return {
        publish: false,
        reason: `Od ${input.latestStable} nie zmieniło się nic, co trafia do aplikacji (dokumentacja, strona, konfiguracja, testy). Wydanie pominięte.`
      }
    return { publish: true, version: base, tag: `v${base}`, prerelease: false }
  }

  const full = `${base}-beta.${input.runNumber}`
  const tag = `v${full}`
  if (tags.has(tag))
    return { publish: false, reason: `${tag} jest już wydana (ponowne uruchomienie).` }
  return { publish: true, version: full, tag, prerelease: true }
}

/** git diff against the latest stable tag, ignoring NON_APP_PATHSPECS. Needs full history in CI. */
function appChangedSince(tag: string | null): boolean {
  if (!tag) return true
  try {
    execFileSync('git', ['diff', '--quiet', tag, 'HEAD', '--', '.', ...NON_APP_PATHSPECS], {
      stdio: 'ignore'
    })
    return false
  } catch (error) {
    if ((error as { status?: number }).status === 1) return true
    throw new Error(`Nie udało się porównać zmian z ${tag} (brak tagu albo historii w checkout).`)
  }
}

function github(): void {
  const env = process.env
  try {
    const latestStable = env.LATEST_STABLE?.trim() || null
    const plan = planRelease({
      ref: env.REF_NAME ?? '',
      version: JSON.parse(readFileSync('package.json', 'utf8')).version,
      runNumber: env.RUN_NUMBER ?? '',
      latestStable,
      tags: (env.TAGS ?? '').split(/\s+/).filter(Boolean),
      appChanged: appChangedSince(latestStable)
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
