/**
 * Strony dodatkowe książki: dedykacja i motto przed tekstem, posłowie i nota o autorze po nim. Autor pisze je
 * w ustawieniach książki (Markdown), `shelf.set` niesie każdą jako osobne pole opcjonalne, a pusty napis
 * usuwa stronę. Składanie do pliku opisuje `manuscript.ts`.
 */
export const BOOK_PAGES = ["dedication", "motto", "mottoSource", "afterword", "aboutAuthor"] as const;

export type BookPage = (typeof BOOK_PAGES)[number];

/** Treść stron, które książka ma. */
export type BookPages = { [page in BookPage]?: string };

/**
 * Najdłuższa treść strony, jaką przyjmuje serwer, w znakach. Dedykacja i motto to kilka zdań, źródło motta
 * to jeden wiersz, a posłowie bywa esejem. Pola w ustawieniach książki trzymają się tych samych liczb,
 * więc zmiana wpisana w aplikacji nie spotyka odmowy.
 */
export const BOOK_PAGE_LIMIT: Record<BookPage, number> = { dedication: 4000, motto: 4000, mottoSource: 300, afterword: 100_000, aboutAuthor: 100_000 };

/** Nazwa strony w komunikatach i w plikach dla autora. */
export const BOOK_PAGE_NAME: Record<BookPage, string> = { dedication: "Dedykacja", motto: "Motto", mottoSource: "Źródło motta", afterword: "Posłowie", aboutAuthor: "O autorze" };

/** Strony z treścią spośród pól zbioru; sama biel to brak strony. */
export function bookPages(from: BookPages | null | undefined): BookPages {
  const pages: BookPages = {};
  for (const page of BOOK_PAGES) {
    const text = from?.[page];
    if (typeof text === "string" && text.trim()) pages[page] = text;
  }
  return pages;
}

/** Treść z ustawień zbioru oddawana autorowi: z którego pola pochodzi, jak ją nazwać i ona sama. */
export interface ShelfWriting {
  field: "description" | BookPage;
  title: string;
  text: string;
}

/**
 * To, co autor napisał w ustawieniach zbioru (opis i strony dodatkowe książki), a czego `other` nie ma
 * w tej postaci: tytuł dla autora i sama treść. Tak wraca do niego treść zmiany, której serwer nie przyjął,
 * i ustawienia zbioru, których nie zna serwer odtworzony ze starszej kopii.
 */
export function shelfWritings(name: string, mine: BookPages & { description?: string }, other: (BookPages & { description?: string }) | undefined): ShelfWriting[] {
  const found: ShelfWriting[] = [];
  const description = mine.description?.trim() ?? "";
  if (description && other?.description !== mine.description) found.push({ field: "description", title: `Opis zbioru „${name}”`, text: description });
  for (const page of BOOK_PAGES) {
    const text = mine[page]?.trim() ?? "";
    if (text && other?.[page] !== mine[page]) found.push({ field: page, title: `${BOOK_PAGE_NAME[page]} książki „${name}”`, text });
  }
  return found;
}
