import { useEffect, useState } from "react";

/** Czy okno spełnia zapytanie CSS; zmienia się razem z nim (obrót telefonu, zwężenie okna). */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/**
 * Wąski ekran telefonu (poniżej progu `sm`). Podpowiedź w polu jest jednym wierszem i nie zawija się, więc
 * dłuższa niż pole urywa się w pół słowa: na wąskim ekranie pole dostaje krótszą.
 */
export function useNarrow(): boolean {
  return useMedia("(max-width: 639px)");
}
