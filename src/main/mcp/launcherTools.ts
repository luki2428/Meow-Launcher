import type { McpServer } from '@modelcontextprotocol/server'
import type { GameLogService } from '../minecraft/GameLogService'
import type { PackStudioService } from '../modpack/PackStudioService'
import { registerGameTools, type GameControl } from './gameTools'
import { registerPackTools } from './packTools'
import { toolRegistrar } from './tool'

/** Polish text for the model: what the server is for and how to work with it. */
export const INSTRUCTIONS = `Serwer launchera Meow do budowania i testowania lokalnej paczki modów (tryb twórcy).
Paczka to Minecraft 1.21.1 z NeoForge. Mody pochodzą wyłącznie z Modrinth: podajesz projekt, a launcher sam ustala plik, rozmiar i SHA-512.
Budowanie: get_pack, search_mods, get_mod, add_mod (domyślnie z wymaganymi zależnościami), na koniec validate_pack. Nie dodawaj modów działających tylko po stronie serwera.
Test w grze: launch_game, potem get_game_status z waitSeconds aż gra będzie działać albo zgłosi błąd. Gdy działa, po około minucie sprawdź read_game_log z level "error"; po crashu read_crash_report. Popraw paczkę, zamknij grę przez stop_game i uruchom ponownie.
Gra działa w osobnym folderze trybu twórcy na koncie wybranym w launcherze. Gotowy manifest.json twórca publikuje na GitHubie.`

export interface LauncherToolDependencies {
  /** Developer mode is on; checked on every call. */
  allowed: () => boolean
  studio: PackStudioService
  game: GameControl
  logs: GameLogService
}

/** Registers every tool of the launcher's MCP server. */
export function registerLauncherTools(
  server: McpServer,
  onCall: (tool: string) => void,
  deps: LauncherToolDependencies
): void {
  const tool = toolRegistrar(server, deps.allowed, onCall)
  registerPackTools(tool, deps.studio)
  registerGameTools(tool, deps.game, deps.logs)
}
