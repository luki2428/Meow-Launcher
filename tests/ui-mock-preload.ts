// Test-only preload for ui-capture: fills window.launcher with the scenario mock instead of IPC.
// Runs with contextIsolation off so the page sees the object; the real app never loads this.
import { installMockLauncher } from '../src/renderer/src/mock/mockLauncher'

// Every shot starts from a fresh UI: the capture profile keeps localStorage between runs, and
// the Ctrl+Shift+M shot would otherwise leave the developer tools unlocked for the next run.
localStorage.clear()
installMockLauncher()
