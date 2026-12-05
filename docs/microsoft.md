# Logowanie Microsoft

Skopiuj `.env.example` do `.env` i wpisz **publiczny** Application (client) ID:

```dotenv
MICROSOFT_CLIENT_ID=
```

- Nie wpisuj Client Secret - launcher jest publicznym klientem.
- Rejestracja aplikacji w Entra ID musi obsługiwać konta osobiste i przekierowanie `http://localhost`.
- Client ID musi mieć dostęp do usług Xbox / Minecraft - dowolna rejestracja go nie gwarantuje.
- Scopes: `XboxLive.signin`, `offline_access`.
- Client ID trafia wyłącznie do procesu Main. Zmienna środowiskowa przy starcie ma pierwszeństwo nad `.env`. Po zmianie uruchom ponownie `dev` / `build`.
- Wydania z GitHub Actions biorą go ze zmiennej repozytorium `MICROSOFT_CLIENT_ID` ([konfiguracja](launcher-updates.md#jednorazowa-konfiguracja)).

```text
MSAL OAuth ──► Xbox Live ──► XSTS ──► Minecraft Services ──► profil Java
```

Sesja jest sprawdzana ponownie przed instalacją i tuż przed startem gry. Konto bez profilu Minecraft Java Edition nie zostanie dodane.

Dokumentacja: [MSAL Node - publiczny klient](https://learn.microsoft.com/en-us/entra/msal/javascript/node/initialize-public-client-application) · [przykład Electron](https://learn.microsoft.com/en-us/entra/identity-platform/tutorial-v2-nodejs-desktop)

> [!NOTE]
> Profil offline nie uwierzytelnia gracza i nie wpuści go na serwer z `online-mode=true`.
