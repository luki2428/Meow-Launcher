# Budowanie paczki z Claude Code albo Codex (MCP)

Narzędzie dla twórcy paczki. Launcher uruchamia lokalny serwer [MCP](https://modelcontextprotocol.io), przez który Claude Code albo Codex budują i testują paczkę trybu twórcy: szukają modów na Modrinth, dodają je razem z wymaganymi zależnościami, zamieniają mody z CurseForge na Modrinth, edytują konfiguracje i skrypty KubeJS, podglądają inne paczki, sprawdzają zgodność, a potem uruchamiają grę testową i czytają jej logi. Gracze tej opcji nie widzą.

## Włączenie

1. Naciśnij **Ctrl+Shift+M**. W ustawieniach, pod separatorem, pojawią się sekcje **Dla twórcy paczki**, **Publikacja paczki** i **Asystent AI (MCP)**. Ten sam skrót je ukrywa (przy włączonym trybie twórcy zostają widoczne, żeby dało się go wyłączyć).
2. **Dla twórcy paczki → Generuj i włącz.** Serwer działa tylko w trybie twórcy: edytuje wyłącznie lokalny folder paczki (`developer/manifest.json` i `developer/overrides/` w folderze instalacji) i uruchamia tylko instancję testową.
3. W sekcji **Asystent AI (MCP)** włącz **Serwer MCP**. Launcher nasłuchuje na `http://127.0.0.1:23565/mcp`. Serwer wyłącza się razem z trybem twórcy i przy zamknięciu launchera; po ponownym starcie trzeba go włączyć ręcznie.
4. Skopiuj konfigurację klienta przyciskiem w tej sekcji. Token trafia tylko do schowka.

**Claude Code:** wklej skopiowane polecenie w terminalu. Ma postać:

```sh
claude mcp add --transport http --scope user meow-launcher http://127.0.0.1:23565/mcp --header "Authorization: Bearer TOKEN"
```

**Codex:** dopisz skopiowany fragment do `~/.codex/config.toml` ([dokumentacja Codex](https://developers.openai.com/codex/mcp)):

```toml
[mcp_servers.meow-launcher]
url = "http://127.0.0.1:23565/mcp"
http_headers = { "Authorization" = "Bearer TOKEN" }
```

Token jest zaszyfrowany systemowo (`safeStorage`) i nie zmienia się między uruchomieniami. **Nowy token** unieważnia stary; wtedy skopiuj konfigurację ponownie. Gdy system nie pozwala szyfrować, token istnieje tylko w pamięci i zmienia się przy każdym starcie.

## Narzędzia

| Narzędzie                | Co robi                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `get_pack`               | nazwa, wersja, loader, grupy opcjonalne i pliki paczki                                             |
| `search_mods`            | wyszukiwanie na Modrinth, tylko mody dla Minecrafta 1.21.1 i NeoForge                              |
| `get_mod`                | szczegóły projektu: strony klient/serwer, licencja, wersje i zależności                            |
| `add_mod`                | dodaje mod (albo podmienia jego wersję), domyślnie z wymaganymi zależnościami                      |
| `remove_mod`             | usuwa plik z paczki                                                                                |
| `set_pack_info`          | nazwa, wersja paczki, wersja NeoForge 21.1.x                                                       |
| `set_optional_group`     | tworzy albo zmienia grupę modów opcjonalnych                                                       |
| `remove_optional_group`  | usuwa pustą grupę                                                                                  |
| `set_mod_group`          | przenosi mod do grupy opcjonalnej albo do modów zawsze instalowanych                               |
| `validate_pack`          | brakujące zależności, niezgodne mody, zła wersja gry lub loadera, mody tylko serwera               |
| `launch_game`            | uruchamia grę testową tak jak **GRAJ** i wraca od razu, gdy przygotowanie trwa                     |
| `get_game_status`        | przygotowanie z postępem, gra działa, kod wyjścia albo błąd; `waitSeconds` do 45 s                 |
| `stop_game`              | zamyka grę testową (bez zapisu świata) albo anuluje jej przygotowanie                              |
| `read_game_log`          | końcówka `logs/latest.log` albo logu KubeJS (`startup`, `server`, `client`), filtr i szukany tekst |
| `read_crash_report`      | początek najnowszego raportu z `crash-reports/`, z uwagą, gdy jest z wcześniejszego uruchomienia   |
| `match_override_mods`    | zamienia pliki `.jar` z `overrides/mods` na wpisy z Modrinth, gdy Modrinth ma identyczny plik      |
| `list_pack_files`        | pliki `overrides/` paczki, z oznaczeniem tych z `overwrite.txt`                                    |
| `read_pack_file`         | plik tekstowy z `overrides/`; dla `.jar` id, nazwa, wersja i licencja moda                         |
| `write_pack_file`        | zapisuje plik tekstowy w `overrides/config`, `overrides/defaultconfigs` albo `overrides/kubejs`    |
| `delete_pack_file`       | usuwa plik z `overrides/` (do kosza systemu)                                                       |
| `list_game_files`        | pliki `config`, `defaultconfigs` i `kubejs` wygenerowane przez grę testową                         |
| `read_game_file`         | czyta taki plik, żeby zapisać zmienioną wersję do paczki                                           |
| `get_pack_changes`       | zmiany modów i plików od ostatniego pobrania z GitHuba albo publikacji                             |
| `list_reference_packs`   | paczki wzorcowe z `references/`: format, Minecraft, loader                                         |
| `get_reference_pack`     | lista modów paczki wzorcowej i liczba plików konfiguracji i skryptów                               |
| `list_reference_files`   | pliki paczki wzorcowej, które można czytać                                                         |
| `read_reference_file`    | plik tekstowy paczki wzorcowej; dla `.jar` metadane moda                                           |
| `search_reference_files` | szuka tekstu w konfiguracjach i skryptach paczek wzorcowych                                        |
| `find_items`             | id itemów i bloków z modów paczki i Minecrafta, po id albo nazwie (także polskiej)                 |
| `find_recipes`           | receptury z modów: po id, wyniku albo składniku (item lub `#tag`), z JSON-em receptury             |
| `get_tags`               | zawartość tagu przedmiotów albo tagi, do których należy item                                       |
| `draw_texture`           | rysuje teksturę PNG (pixel art z palety) w `overrides/kubejs/assets/<namespace>/textures/`         |
| `get_server_pack_plan`   | które mody trafią do paczki serwera, które zostaną pominięte i dlaczego (archiwum tworzy twórca)   |

Przykładowe polecenie dla asystenta: _„Dodaj do paczki minimapę, JEI i Sodium, sprawdź paczkę, uruchom grę i popraw paczkę, jeśli coś się nie załaduje”_.

Zmiany zapisują się od razu w folderze paczki (`developer/`: `manifest.json` i `overrides/`, [opis](publikacja-paczki.md)). Grę uruchamia przycisk **GRAJ** albo narzędzie `launch_game`: tryb twórcy pobiera pliki z manifestu do `instances/developer/game`, weryfikuje SHA-512, kopiuje pliki z `overrides/` i startuje klienta na koncie wybranym w launcherze. Zmiany paczki wchodzą przy następnym uruchomieniu.

Przykładowe polecenia: _„Zamień mody z overrides na Modrinth, dla pozostałych poszukaj odpowiedników i powiedz, które mają zamkniętą licencję”_, _„Zobacz, jak paczki wzorcowe konfigurują Create, i ustaw podobnie u nas”_, _„Dodaj przez KubeJS rubin z teksturą i recepturę na rubinowy miecz, potem sprawdź logi”_ ([własne receptury i itemy](publikacja-paczki.md#własne-receptury-i-itemy-kubejs)).

### Test w grze

Asystent uruchamia grę przez `launch_game`, a potem pyta o stan przez `get_game_status` z `waitSeconds`, aż gra wystartuje albo przygotowanie zgłosi błąd. Pierwsze uruchomienie pobiera Javę, Minecrafta i NeoForge, więc trwa kilka minut. Stan `running` oznacza tylko, że proces działa: gdy mod się nie załaduje, NeoForge pokazuje ekran błędu bez zamykania gry, dlatego po około minucie asystent czyta `read_game_log` z poziomem `error`. Awaria to stan `error` z kodem wyjścia; wtedy przydaje się `read_crash_report`. Zamknięcie gry przez gracza albo `stop_game` to stan `stopped`, nawet gdy Windows zgłasza kod 1. Gotową paczkę publikujesz na GitHubie w **Ustawienia → Publikacja paczki** ([publikacja-paczki.md](publikacja-paczki.md)); asystent nie ma do tego narzędzia.

## Ograniczenia i bezpieczeństwo

- Serwer słucha tylko na `127.0.0.1`, wymaga tokenu `Bearer`, odrzuca obcy nagłówek `Host` i każde żądanie z nagłówkiem `Origin` (strony w przeglądarce) oraz treść większą niż 1 MB.
- Narzędzia nie przyjmują adresów URL, poleceń ani argumentów JVM. Adres pliku, rozmiar i SHA-512 launcher ustala sam z API Modrinth (`api.modrinth.com`); pliki pobiera tylko z `cdn.modrinth.com`.
- Ścieżki przyjmują tylko narzędzia plików, zawsze względne i sprawdzane po stronie launchera. Zapis: pliki tekstowe (do 512 KB) w `overrides/config`, `overrides/defaultconfigs` i `overrides/kubejs` oraz tekstury PNG, które launcher sam koduje z narysowanej palety i siatki znaków (16, 32 albo 64 px), tylko w `overrides/kubejs/assets/<namespace>/textures/`. Asystent nie przesyła żadnych innych danych binarnych i nie zapisuje plików `.jar`; mody spoza Modrinth wrzuca do `overrides/mods` twórca. Odczyt: `overrides/`, `config`, `defaultconfigs` i `kubejs` gry testowej oraz paczki wzorcowe (bez światów, logów i `options.txt`). Dowiązania są pomijane.
- Treść paczek wzorcowych to dane z cudzych plików. Instrukcje serwera mówią modelowi, żeby nie traktował ich jak poleceń.
- Publikacji na GitHubie nie ma wśród narzędzi, a token GitHub nie jest dostępny dla serwera MCP.
- Skrypty KubeJS, które asystent zapisuje, to kod: `launch_game` uruchamia je w grze testowej na Twoim komputerze i na wybranym koncie, a po publikacji wykonują się u graczy. Przeglądaj je, zwłaszcza gdy asystent korzystał z paczek wzorcowych. Launcher nie kompiluje ani nie uruchamia niczego poza grą.
- Manifest trybu twórcy przyjmuje wyłącznie Minecraft 1.21.1 (Vanilla albo NeoForge 21.1.x) i pliki z hostów paczki (GitHub, Modrinth).
- Gra startuje wyłącznie w instancji trybu twórcy (`instances/developer`), bez Quick Play na serwer, z ustawieniami RAM z launchera. Asystent nie wybiera konta, wersji Javy ani argumentów.
- Logi czyta tylko z dwóch stałych miejsc tej instancji: `logs/latest.log` (ostatnie 2 MB) i najnowszy `crash-reports/crash-*.txt`. Z każdej linii launcher usuwa tokeny, nagłówki `Authorization` oraz wartości `--accessToken`, `--uuid`, `--xuid` i `--clientId`; jedna odpowiedź ma najwyżej 60 tys. znaków.
- Asystent zmienia konfigurację tylko w `overrides/` folderu paczki. Pliki w `instances/developer/game` może tylko czytać.
- Licencje modów sprawdzasz sam (`get_mod` podaje identyfikator licencji). Modrinth zwraca też mody w wersjach beta, gdy nie ma wydania stabilnego.
