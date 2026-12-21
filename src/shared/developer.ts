export interface DeveloperPackOptions {
  loader: 'vanilla' | 'neoforge'
  loaderVersion: string
}

export const DEFAULT_DEVELOPER_PACK: DeveloperPackOptions = {
  loader: 'neoforge',
  loaderVersion: '21.1.172'
}

export interface DeveloperPackInfo {
  manifestPath: string
  gameDirectory: string
  exists: boolean
  description: string | null
  error: string | null
}

/** The developer folder laid out like the pack repository. */
export interface WorkspaceInfo {
  directory: string
  /** Files under overrides/ that go into the pack, and how many of them are mod JARs. */
  overrides: { files: number; mods: number }
  /** Problems that stop the test game and publishing (wrong folders, unsupported names). */
  problems: string[]
  /** Other packs in references/ for the AI assistant to look at. */
  references: number
}

export interface PromotedMod {
  /** The JAR that was in overrides/mods. */
  file: string
  project: string
  title: string
  version: string
  /** Its manifest path now. */
  path: string
  previous?: string
  warning?: string
}

export interface KeptMod {
  file: string
  reason: string
  ids: string[]
  name?: string
  version?: string
  license?: string
  /** The licence does not clearly allow sharing the file. */
  licenseCheck: boolean
}

/** Result of turning overrides/mods JARs into Modrinth entries. */
export interface PromoteReport {
  promoted: PromotedMod[]
  kept: KeptMod[]
  /** Promoted JARs that could not be deleted: the mod would ship twice until removed. */
  notRemoved?: string[]
}

/** The pack repository this workspace publishes to, and how far it is from it. */
export interface PackRepoStatus {
  repo: string
  branch: string
  token: { configured: boolean; persistent: boolean }
  /** Commit of the last pull or publish, or null before the first one. */
  base: { commit: string; at: number; version: string | null } | null
  /** Local files changed since that commit (manifest.json, overwrite.txt, overrides/). */
  local: { added: number; modified: number; removed: number }
}

export interface PackFileChanges {
  added: string[]
  modified: string[]
  removed: string[]
}

/** What a publish would do, shown to the developer before anything is pushed. */
export interface PublishPlan {
  repo: string
  branch: string
  /** The commit the plan was made against; publishing refuses if the branch moved since. */
  head: string
  /** Fingerprint of the local files reviewed here; publishing refuses if they changed since. */
  local: string
  /** False before the first pull or publish: GitHub's pack files will simply be replaced. */
  synced: boolean
  version: {
    current: string
    /** Version in the repository's manifest.json. */
    remote: string | null
    /** Tag of the latest release, without the leading v. */
    release: string | null
    suggested: string
  }
  changes: PackFileChanges
  /** Manifest mods added, removed or switched to another file, compared with the repository. */
  mods: { added: string[]; removed: string[]; updated: string[] }
  /** Mod JARs this publish uploads to the public repository, with their licences. */
  jars: { path: string; name?: string; license?: string; licenseCheck: boolean }[]
  /** KubeJS scripts this publish adds or changes: code that runs on every player's machine. */
  scripts: string[]
  /** Files changed on GitHub since the last pull or publish that this publish replaces. */
  overwritten: string[]
  /**
   * The changelog entry players will see, generated from the changes: a suggested title and one
   * line per kind of change. The developer's note goes before these lines.
   */
  changelog: { title: string; lines: string[] }
  /** Things to know before publishing that do not stop it. */
  warnings: string[]
  /** Reasons the pack cannot be published yet. */
  problems: string[]
}

/** The pack repository commit the workspace was last synced with. */
export interface ServerPackSync {
  repo: string
  branch: string
  commit: string
  matches: boolean
}

/** A file of the server pack, or one left out of it, with the reason shown to the developer. */
export interface ServerPackEntry {
  path: string
  title?: string
  reason?: string
}

/** What a server pack made from the client pack would contain. */
export interface ServerPackPlan {
  name: string
  version: string
  minecraft: string
  loader: { type: string; version?: string }
  /** Where the archive is written. */
  file: string
  /** Mods that go to the server. */
  mods: ServerPackEntry[]
  /** Mods left out, e.g. client-only ones. */
  excluded: ServerPackEntry[]
  /** Included, but worth a look: no side information, or forced by server-pack.txt. */
  flagged: ServerPackEntry[]
  /** Files of config, defaultconfigs and kubejs. */
  files: number
  /** The last pull or publish and whether the workspace still matches it; null before one. */
  sync: ServerPackSync | null
  /** Reasons the pack cannot be built, e.g. a server mod needs one that is left out. */
  problems: string[]
  warnings: string[]
}

export interface ServerPackResult {
  file: string
  bytes: number
  mods: number
  files: number
}

export interface PublishResult {
  commit: string
  version: string
}

export interface PullResult {
  commit: string
  version: string
  downloaded: number
  removed: number
  /** Where local changes were copied before being replaced, or null when there were none. */
  backup: string | null
}
