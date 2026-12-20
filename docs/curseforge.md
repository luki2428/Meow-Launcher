# Mody z CurseForge

Manifest online obsługuje mieszanie dotychczasowych wpisów `url` z wpisami
`curseforge`. Każdy plik ma dokładnie jedno źródło, docelową ścieżkę i wymagany
SHA-256 zatwierdzonego pliku. Przykładowy wpis (zastąp identyfikatory i sumę):

```json
{
  "path": "mods/example.jar",
  "curseforge": { "projectId": 123456, "fileId": 654321 },
  "sha256": "TU_WSTAW_64_ZNAKI_SUMY_SHA256",
  "size": 12345
}
```

`size` jest opcjonalne. Zależności moda muszą mieć własne wpisy w manifeście.
Nie jest to import ZIP-a modpacka CurseForge ani przeglądarka katalogu modów.
Paczkę zbudowaną w CurseForge przeniesiesz w trybie twórcy bez klucza API:
mody dostępne na Modrinth trafiają do manifestu, a reszta do `overrides/`
([opis](publikacja-paczki.md#mody-z-paczki-curseforge)).

Proces główny odczytuje `CURSEFORGE_API_KEY` ze środowiska uruchomieniowego.
Uzyskaj własny klucz dla launchera zgodnie z
[instrukcjami CurseForge](https://support.curseforge.com/support/solutions/articles/9000208346-about-the-curseforge-api-and-how-to-apply-for-a-key).
Nie wpisuj klucza do manifestu, repozytorium, parametrów URL ani zmiennych Vite.
Ta integracja nie dostarcza klucza ani mechanizmu jego dystrybucji do użytkowników.
Przed publicznym wydaniem trzeba ustalić sposób udostępnienia dostępu API;
klucza umieszczonego w aplikacji desktopowej nie da się utrzymać w tajemnicy.

Launcher sprawdza projekt Minecraft i konkretny plik przez oficjalne API.
Respektuje `allowModDistribution: false`, brak `downloadUrl` i niedostępne pliki.
Nie konstruuje zastępczych adresów CDN i nie omija ograniczeń autora.
Odmowa blokuje aktualizację z komunikatem dla użytkownika.

Klucz jest wysyłany nagłówkiem `x-api-key` wyłącznie do `api.curseforge.com`
oraz podczas pobierania do `edge.forgecdn.net` / `mediafilez.forgecdn.net`.
Przekierowania pozostają w odpowiedniej stałej liście hostów; lista
`allowedHosts` manifestu nie może jej rozszerzyć. Uwierzytelnianie CDN opisuje
[komunikat CurseForge](https://blog.curseforge.com/introducing-api-key-authentication-for-curseforge-file-downloads/).

Pobrane pliki przechodzą standardowy mechanizm plików tymczasowych, retry,
anulowania, postępu i SHA-256. Już poprawne pliki są używane bez zapytań do
CurseForge. Niezgodna suma lub błąd pobierania uniemożliwia zatwierdzenie paczki.
