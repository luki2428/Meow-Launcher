# Budowanie paczki z Claude Code albo Codex (MCP)

Narzędzie dla twórcy paczki. Launcher uruchamia lokalny serwer [MCP](https://modelcontextprotocol.io), przez który Claude Code albo Codex budują i testują paczkę trybu twórcy: szukają modów na Modrinth, dodają je razem z wymaganymi zależnościami, sprawdzają zgodność, a potem uruchamiają grę testową i czytają jej logi. Gracze tej opcji nie widzą.

## Włączenie

1. Naciśnij **Ctrl+Shift+M**. W ustawieniach, pod separatorem, pojawią się sekcje **Dla twórcy paczki** i **Asystent AI (MCP)**. Ten sam skrót je ukrywa (przy włączonym trybie twórcy zostają widoczne, żeby dało się go wyłączyć).
2. **Dla twórcy paczki → Generuj i włącz.** Serwer działa tylko w trybie twórcy: edytuje wyłącznie lokalny manifest (`developer/manifest.json` w folderze instalacji) i uruchamia tylko instancję testową.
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

| Narzędzie               | Co robi                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `get_pack`              | nazwa, wersja, loader, grupy opcjonalne i pliki paczki                                           |
| `search_mods`           | wyszukiwanie na Modrinth, tylko mody dla Minecrafta 1.21.1 i NeoForge                            |
| `get_mod`               | szczegóły projektu: strony klient/serwer, licencja, wersje i zależności                          |
| `add_mod`               | dodaje mod (albo podmienia jego wersję), domyślnie z wymaganymi zależnościami                    |
| `remove_mod`            | usuwa plik z paczki                                                                              |
| `set_pack_info`         | nazwa, wersja paczki, wersja NeoForge 21.1.x                                                     |
| `set_optional_group`    | tworzy albo zmienia grupę modów opcjonalnych                                                     |
| `remove_optional_group` | usuwa pustą grupę                                                                                |
| `set_mod_group`         | przenosi mod do grupy opcjonalnej albo do modów zawsze instalowanych                             |
| `validate_pack`         | brakujące zależności, niezgodne mody, zła wersja gry lub loadera, mody tylko serwera             |
| `launch_game`           | uruchamia grę testową tak jak **GRAJ** i wraca od razu, gdy przygotowanie trwa                   |
| `get_game_status`       | przygotowanie z postępem, gra działa, kod wyjścia albo błąd; `waitSeconds` do 45 s               |
| `stop_game`             | zamyka grę testową (bez zapisu świata) albo anuluje jej przygotowanie                            |
| `read_game_log`         | końcówka `logs/latest.log`, filtr `all`/`warn`/`error` i szukany tekst                           |
| `read_crash_report`     | początek najnowszego raportu z `crash-reports/`, z uwagą, gdy jest z wcześniejszego uruchomienia |

Przykładowe polecenie dla asystenta: _„Dodaj do paczki minimapę, JEI i Sodium, sprawdź paczkę, uruchom grę i popraw paczkę, jeśli coś się nie załaduje”_.

Zmiany zapisują się od razu w lokalnym manifeście. Grę uruchamia przycisk **GRAJ** albo narzędzie `launch_game`: tryb twórcy pobiera pliki z manifestu do `instances/developer/game`, weryfikuje SHA-512 i startuje klienta na koncie wybranym w launcherze. Zmiany paczki wchodzą przy następnym uruchomieniu.

### Test w grze

Asystent uruchamia grę przez `launch_game`, a potem pyta o stan przez `get_game_status` z `waitSeconds`, aż gra wystartuje albo przygotowanie zgłosi błąd. Pierwsze uruchomienie pobiera Javę, Minecrafta i NeoForge, więc trwa kilka minut. Stan `running` oznacza tylko, że proces działa: gdy mod się nie załaduje, NeoForge pokazuje ekran błędu bez zamykania gry, dlatego po około minucie asystent czyta `read_game_log` z poziomem `error`. Awaria to stan `error` z kodem wyjścia; wtedy przydaje się `read_crash_report`. Zamknięcie gry przez gracza albo `stop_game` to stan `stopped`, nawet gdy Windows zgłasza kod 1. Gotowy `manifest.json` ma format zwykłego manifestu paczki ([modpack.md](modpack.md)), więc możesz go opublikować na GitHubie bez przeróbek.

## Ograniczenia i bezpieczeństwo

- Serwer słucha tylko na `127.0.0.1`, wymaga tokenu `Bearer`, odrzuca obcy nagłówek `Host` i każde żądanie z nagłówkiem `Origin` (strony w przeglądarce) oraz treść większą niż 1 MB.
- Narzędzia nie przyjmują adresów URL, ścieżek do zapisu, poleceń ani argumentów JVM. Adres pliku, rozmiar i SHA-512 launcher ustala sam z API Modrinth (`api.modrinth.com`); pliki pobiera tylko z `cdn.modrinth.com`.
- Manifest trybu twórcy przyjmuje wyłącznie Minecraft 1.21.1 (Vanilla albo NeoForge 21.1.x) i pliki z hostów paczki (GitHub, Modrinth).
- Gra startuje wyłącznie w instancji trybu twórcy (`instances/developer`), bez Quick Play na serwer, z ustawieniami RAM z launchera. Asystent nie wybiera konta, wersji Javy ani argumentów.
- Logi czyta tylko z dwóch stałych miejsc tej instancji: `logs/latest.log` (ostatnie 2 MB) i najnowszy `crash-reports/crash-*.txt`. Z każdej linii launcher usuwa tokeny, nagłówki `Authorization` oraz wartości `--accessToken`, `--uuid`, `--xuid` i `--clientId`; jedna odpowiedź ma najwyżej 60 tys. znaków.
- Asystent nie zmienia konfiguracji modów. Pliki z `config/` i `kubejs/` nadal dodajesz ręcznie.
- Licencje modów sprawdzasz sam (`get_mod` podaje identyfikator licencji). Modrinth zwraca też mody w wersjach beta, gdy nie ma wydania stabilnego.
