# Paczka modów

## Repozytorium paczki

Paczka serwera ma własne repozytorium: [luki2428/meow-pack](https://github.com/luki2428/meow-pack). Trzyma `manifest.json` i pliki konfiguracji (`overrides/`). Po wypchnięciu na `main` workflow sprawdza paczkę według zasad launchera, pobiera każdy plik, porównuje sumy kontrolne i publikuje wydanie `vX.Y.Z` z gotowym manifestem. Nową wersję przygotowujesz w trybie twórcy (Ctrl+Shift+M): folder `developer/` ma układ tego repozytorium, gra testowa instaluje go tak jak opublikowaną paczkę, a **Ustawienia → Publikacja paczki** pobiera repozytorium i wypycha nową wersję tokenem GitHub ([opis](publikacja-paczki.md), asystent AI: [mcp.md](mcp.md)). Szczegóły w README repozytorium.

Po pierwszym wydaniu ustaw w `launcher-config/config.json` adres `https://github.com/luki2428/meow-pack/releases/latest/download/manifest.json`.

## Manifest i aktualizacje

Paczkę wskazuje zdalny `launcher-config/config.json` (pole `modpack.manifestUrl`, [instrukcja](community.md#paczka)). Manifest i pliki mogą leżeć tylko na hostach wpisanych na stałe w launcher (GitHub, Modrinth CDN) - zdalna konfiguracja nie może tej listy rozszerzyć.

Paczkę z innego hosta skonfigurujesz lokalnie: w `instances/main/instance.json` w wybranym folderze instalacji dodaj `modpack` według [przykładu konfiguracji](../examples/online-instance.json). Lokalny wpis ma pierwszeństwo przed zdalnym:

```json
"modpack": {
  "manifestUrl": "https://example.com/modpack/manifest.json",
  "allowedHosts": ["example.com"]
}
```

Zastąp przykładowy URL adresem swojego manifestu. `allowedHosts` to jawna lista dozwolonych hostów manifestu, plików i wszystkich przekierowań; dopisz tam używane CDN. Lista jest lokalną konfiguracją administratora paczki, a nie częścią zdalnego manifestu. Bez `modpack` działa dotychczasowa instalacja Minecrafta. Tryb deweloperski nadal korzysta z osobnej lokalnej paczki.

Opublikuj [manifest](../examples/online.manifest.json) przez HTTPS. W `files` dodaj wpis dla każdego zarządzanego pliku:

```json
{
  "path": "mods/example.jar",
  "url": "https://example.com/modpack/example.jar",
  "sha256": "pełny SHA-256 pliku: 64 znaki szesnastkowe",
  "size": 123456
}
```

Wymagany jest co najmniej jeden skrót: `sha256` albo `sha512` (Modrinth podaje SHA-512). Zamiast `url` można podać `curseforge` ([instrukcja](curseforge.md)). `size` jest opcjonalny, ale bez niego UI nie pokaże rozmiaru pobierania.

Mody opcjonalne: opisz grupy w `optional` (`id`, `name`, `description`, `default`) i oznacz pliki polem `"optional": "id-grupy"`. Gracz włącza je w zakładce **Paczka**; zmiana pobiera się przy następnym **GRAJ**. Pełny przykład: [`examples/online.manifest.json`](../examples/online.manifest.json). Sumę można wyliczyć w PowerShell przez `Get-FileHash -Algorithm SHA256 .\example.jar`. Publikuj nowe pliki pod niezmiennymi adresami, a manifest aktualizuj na końcu. Pobieranie musi respektować licencje i źródła modów.

Launcher sprawdza wersję paczki po starcie i po każdej grze (przycisk w doku pokazuje AKTUALIZUJ albo GRAJ). Każde kliknięcie **GRAJ** pobiera świeży manifest, porównuje wersję i sprawdza lokalne SHA-256, również gdy numer wersji się nie zmienił. Brakujące lub uszkodzone pliki są pobierane ponownie. Wersje Minecrafta i loadera pochodzą z manifestu; opcjonalne `java` nadpisuje wymaganie Javy z konfiguracji instancji.

Obsługiwane katalogi paczki: `mods/`, `config/`, `defaultconfigs/`, `kubejs/`. Launcher usuwa wyłącznie pliki zapisane wcześniej jako zarządzane. Lokalne zmiany w plikach konfiguracyjnych zainstalowanych przez launcher są zachowywane; niezmienione pliki są aktualizowane. Plik, którego launcher wcześniej nie instalował, zastępuje wersja z paczki: mod zapisuje domyślny config przy pierwszym starcie, więc bez tego gracz, który zagrał przed dodaniem pliku do paczki, nigdy by go nie dostał. `saves/`, `screenshots/`, `resourcepacks/`, `shaderpacks/`, `options.txt` i `servers.dat` nie są zarządzane manifestem. Własne mody o innych ścieżkach pozostają nietknięte.

Plik z `"overwrite": true` jest przywracany do wersji z paczki przed każdym uruchomieniem gry, także gdy zmienił go gracz albo sam mod (wiele modów przepisuje swoją konfigurację przy starcie, co inaczej zatrzymałoby jej aktualizacje). Używaj go dla ustawień, które muszą być takie same u wszystkich. Usunięty z manifestu zmieniony plik zostaje na dysku, jak inne konfiguracje. Launchery starsze niż 1.0.2 odrzucają manifest z tym polem, więc dodawaj je dopiero, gdy gracze mają nowszą wersję. W repozytorium paczki pliki do nadpisywania wskazuje `overwrite.txt`.

Pobieranie używa timeoutu, trzech prób i plików tymczasowych. Wszystkie pobrania kończą się weryfikacją przed rozpoczęciem podmiany plików gry. **Anuluj** działa podczas sprawdzania i pobierania; końcowa podmiana jest nieprzerywalna z UI. Gdy manifestu nie da się pobrać, a paczka jest już zainstalowana, dok proponuje grę na zainstalowanej wersji (serwer może ją odrzucić, jeśli ma nowszą). Po awarii podczas podmiany ponowne **GRAJ** naprawia stan (może wymagać ponownego pobrania); nie jest to automatyczny rollback całej paczki.

Stan i wersja są zapisywane atomowo w `instances/main/modpack-state.json`, a pobrania w sąsiednim `modpack-staging/`. Nie usuwaj pliku stanu - służy do identyfikacji zarządzanych plików i odzyskiwania po przerwanym zapisie. Wersja pojawia się na ekranie głównym po udanej synchronizacji. Zmienione lokalnie konfiguracje mogą wymagać ręcznego dostosowania do nowych wersji modów.

## Konfiguracja instancji

`instance.json` powstaje przy pierwszym uruchomieniu i można go edytować przy zamkniętej grze:

```json
{
  "id": "main",
  "minecraft": "1.21.1",
  "java": { "majorVersion": 21, "architecture": "x64" },
  "loader": { "type": "neoforge", "version": "21.1.251" },
  "playEnabled": true
}
```

`loader.type`: `vanilla` · `fabric` · `forge` · `neoforge`. Wersje gry, Javy i loadera muszą być ze sobą zgodne. Walidacja Zod odrzuca nieznane pola, ścieżki do plików wykonywalnych i dowolne argumenty JVM.

## Własne mody klienta

W **Paczka → Własne mody → otwórz** dodaj pliki `.jar` bezpośrednio do `instances/main/user-mods` (lub `instances/developer/user-mods` w trybie deweloperskim). Przy kolejnym uruchomieniu launcher kopiuje dodatki do `game/mods`. Zmienione dodatki są aktualizowane, a usunięte z `user-mods` tracą swoją kopię w grze. Oryginały pozostają poza katalogiem zarządzanym przez paczkę.

Wyłącz **Własne mody** i kliknij **GRAJ**, aby uruchomić grę bez tych dodatków. Wyłączenie nie usuwa oryginałów ani modów paczki. Ręcznie dodane pliki w `game/mods` pozostają poza tym mechanizmem.

Rejestr `user-mods-state.json` zapisuje nazwy i SHA-256 kopii. Launcher usuwa tylko niezmienione kopie z tego rejestru; pliki przejęte przez manifest paczki są chronione. Ręcznie zmieniona kopia zatrzymuje synchronizację z komunikatem, zamiast zostać usunięta. Nie edytuj rejestru ręcznie.

Kolizje nazw plików oraz powtórzone identyfikatory z `fabric.mod.json` i zwykłych sekcji `[[mods]]` w metadanych Forge/NeoForge blokują start przed zmianą kopii. Analiza nie obejmuje zagnieżdżonych JAR-ów ani pełnej składni TOML. Nie potwierdza zgodności wersji, zależności czy działania wyłącznie po stronie klienta - dodatki dobierz do Minecrafta i loadera paczki. Czysty Minecraft bez loadera nie obsługuje dodatków.
