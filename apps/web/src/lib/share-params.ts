/**
 * Nazwy pól adresu, pod którymi przychodzi treść z innej aplikacji (`share_target` w manifeście) i którymi
 * skrót ikony otwiera nowy zapisek (`shortcuts`). Osobny plik bez zależności: czyta go też `vite.config.ts`,
 * żeby manifest i aplikacja nie mogły się rozjechać.
 */
export const SHARE_PARAMS = { title: "tytul", text: "tresc", url: "adres" } as const;

/** `?zapisek=nowy`: otwórz okno nowego zapisku. */
export const NEW_CAPTURE_PARAM = "zapisek";
export const NEW_CAPTURE_VALUE = "nowy";
