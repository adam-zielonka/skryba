import {
  AI_PROVIDERS,
  AI_PROVIDER_META,
  type AiChannel,
  type AiLimits,
  type AiLogin,
  type AiProvider,
  type AiProviderStatus,
  type AiProvidersReport,
  type AnyDraftEvent,
  type CoherenceResult,
  type CopiesReport,
  type GitCopySchedule,
  type Library,
  type RevisionMeta,
  SearchIndex,
  type ServerMessage,
  type StoredEvent,
  type Suggestion,
  apply,
  base64,
  cleanProposal,
  countWords,
  emptyLibrary,
  entryOf,
  findPassages,
  joinTranscript,
  knownTags,
  newId,
  precedingChapters,
  summarizeContext,
  textDigest,
  validate,
} from "@skryba/core";
import { DEMO_MAP, DEMO_SKETCH, demoImage } from "./demoImages.ts";
import { type Backend, BackendError } from "./types.ts";

/**
 * Wersja pokazowa: cały „serwer” działa w pamięci przeglądarki, na zmyślonych
 * tekstach. Służy do oglądania interfejsu bez instalacji i bez klucza API.
 */

const LATARNIK_1 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę.`;

const LATARNIK_2 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę. Wspinał się po schodach wolno, licząc stopnie, choć znał je na pamięć: sto dwadzieścia trzy.

Na górze ktoś już był.`;

const LATARNIK_3 = `Latarnik z Rozewia nie lubił mgły. Mówił że mgła to morze które zapomniało gdzie jest jego miejsce.

Tego wieczoru przyszła wcześnie, zanim zdążył zapalić lampę. Wspinał się po schodach wolno, licząc stopnie, choć znał je na pamięć: sto dwadzieścia trzy.

Na górze ktoś już był. Dziewczynka w żółtym płaszczu siedziała przy soczewce i wogóle nie wyglądała na przestraszoną.

— Napewno pan mnie nie pamięta — powiedziała. — Byłam tu wczoraj. I jutro też będę.

Latarnik miał sześćdziesiąt lat i rzadnej wnuczki. Postawił lampę na podłodze, usiadł na ostatnim, sto dwudziestym stopniu i postanowił, że tym razem nie zapyta o nic.`;

const SEN_1 = `09:40

Szedłem przez miasto, w którym wszystkie zegary pokazywały inną godzinę, a ludzie umawiali się „na wczoraj”. W tramwaju konduktor sprzedawał bilety na przystanki, których jeszcze nie zbudowano. Kupiłem jeden. Wysiadłem w polu.`;

const SEN_2 = `07:15

Dom babci, ale z dodatkowym piętrem, o którym nikt mi nie powiedział. Na piętrze stał stół nakryty dla dwunastu osób i wszystkie krzesła były ciepłe.`;

const POMYSL = `Latarnia, która świeci tylko wtedy, gdy ktoś na lądzie tęskni. Im większa tęsknota, tym dalej sięga światło.

Kto pilnuje takiej latarni? Ktoś, kto sam nie umie tęsknić?`;

const POMYSL_2 = `Bibliotekarka, która wypożycza ludziom cudze dni: wtorek rybaka, niedzielę kominiarza. Trzeba je oddać w terminie i bez zagnieceń.`;

/** Teczka z zakładkami: krótkie teksty na różne okazje, każdy w swojej. Jeden stoi poza zakładkami. */
const WISH_TABS = [
  { id: "zakladka-urodziny", name: "Urodzinowe" },
  { id: "zakladka-swieta", name: "Święta" },
  { id: "zakladka-nowy-rok", name: "Noworoczne" },
];
const WISHES: { id: string; title: string; tab?: string; days: number; text: string }[] = [
  { id: "zyczenia-babcia", title: "Dla babci Heleny", tab: "zakladka-urodziny", days: 82, text: "Babciu, życzę Ci tylu spokojnych poranków, ile słoików stoi w Twojej spiżarni, i żeby żaden zegar w domu nie spieszył się bardziej niż Ty." },
  { id: "zyczenia-brat", title: "Dla brata na trzydziestkę", tab: "zakladka-urodziny", days: 81, text: "Trzydzieści lat to dopiero rozgrzewka. Niech Ci się rower nie psuje, plany nie kurczą, a przyjaciele dzwonią częściej niż budzik." },
  { id: "zyczenia-chrzesniak", title: "Dla chrześniaka", tab: "zakladka-urodziny", days: 80, text: "Rośnij powoli. Pytaj o wszystko. Kałuże są po to, żeby w nie wchodzić, a dorośli po to, żeby potem suszyć buty." },
  { id: "zyczenia-wigilia", title: "Na kartkę wigilijną", tab: "zakladka-swieta", days: 79, text: "Niech przy Waszym stole zabraknie tylko pośpiechu. Ciepła w domu, światła w oknach i jednego wolnego krzesła dla kogoś, kto zapuka." },
  { id: "zyczenia-wielkanoc", title: "Wielkanocne dla sąsiadów", tab: "zakladka-swieta", days: 78, text: "Zdrowych, pogodnych świąt, mazurka, który się udał, i wiosny, która nie każe na siebie czekać." },
  { id: "zyczenia-nowy-rok", title: "Na Nowy Rok, krótko", tab: "zakladka-nowy-rok", days: 77, text: "Niech nowy rok będzie łaskawszy od starego i choć trochę dłuższy w tych dniach, które lubisz najbardziej." },
  { id: "zyczenia-ogolne", title: "Na każdą okazję", days: 76, text: "Wszystkiego, czego sobie życzysz, i jeszcze jednej rzeczy, o której nie pomyślałeś." },
];

const MALE = `Stary zegarmistrz naprawiał tylko te zegarki, które się spieszyły. O spóźnialskich mówił, że mają rację.`;

/** Dłuższe opowiadanie w dwóch częściach z nagłówkami: jest co podzielić, wyciąć i przeczytać w złożonej postaci. */
const DWIE_ZIMY = `## Zima pierwsza

Piekarz z naszej doliny wstawał o trzeciej, kiedy śnieg skrzypiał najgłośniej. Mówił, że chleb rośnie lepiej, gdy na dworze jest cicho, a cicho jest tylko wtedy, gdy mróz trzyma wszystko za gardło.

Tamtej zimy zasypało drogę do wsi na jedenaście dni. Bochenki rozwoził saniami, które pożyczył od sąsiada razem z koniem i z obietnicą, że koń wróci najedzony.

- Do młynarzowej dwa bochenki i drożdżówka dla małej.
- Do leśniczówki cztery, bo tam zawsze ktoś nocuje.
- Do szkoły tyle, ile udźwignie plecak nauczycielki.

Wracał po ciemku. Koń znał drogę lepiej niż on, więc piekarz spał na saniach, a budził się dopiero wtedy, gdy płozy stawały na własnym podwórku.

## Zima druga

Rok później śnieg nie spadł wcale. Piekarz wstawał o trzeciej z przyzwyczajenia i długo stał w drzwiach, nasłuchując skrzypienia, którego nie było.

Sanie oddał sąsiadowi jeszcze w listopadzie. Koń, który wtedy wrócił najedzony, poznawał go z daleka i szedł za nim aż do piekarni, jakby czekał na następną zaspę.

> Zima, która nie przyszła, też się liczy — zapisał na marginesie zeszytu z przepisami.

Wiosną upiekł chleb w kształcie sań. Nikt go nie kupił, więc zjedli go we dwóch: on i koń.
`;
/**
 * Opowiadanie w trakcie pracy: pokazuje to, co Skryba dokłada do Markdownu. Uwagi na marginesie
 * (`%% … %%`) widać tylko w edytorze; do złożonego pliku nie trafiają. Przypisy (`[^etykieta]`
 * i akapit `[^etykieta]: treść`) stają w pliku na końcu tekstu, ponumerowane w kolejności odsyłaczy.
 * Obraz (`![opis](skryba:obraz/…)`) stoi w edytorze pod swoim wierszem, a złożony plik niesie go w sobie.
 */
const KARTOGRAF = `Kartograf rysował wyspy, których nikt nie widział. %% sprawdzić, czy w tamtym stuleciu mówiono już „kartograf” %% Twierdził, że mapa bez jednego błędu jest podejrzana, bo znaczy, że ktoś coś na niej ukrył.[^mapy]

![Mapa kartografa: wyspa z poziomicami, kurs statku i druga wyspa narysowana przerywaną kreską](skryba:obraz/${DEMO_MAP})

%% Tu brakuje sceny z kapitanem: po co w ogóle przyszedł po mapę? Dopisać, zanim tekst pójdzie do redakcji. %%

Kapitan zapłacił z góry i odpłynął. Wrócił po roku, z pustymi rękami i z pretensją.

— Tej wyspy tam nie ma — powiedział.

— Oczywiście, że nie ma — odparł kartograf. — Inaczej dawno by ją ktoś znalazł.[^wyspa]

[^mapy]: Dawni rysownicy map zostawiali na nich zmyślone miejsca, żeby poznać, kto od nich przepisuje. Ten sam chwyt wraca w [Zasadach świata](skryba:tekst/kp-zasady).

[^wyspa]: W pierwszej wersji kapitan wyspę znajdował. Opowiadanie było o połowę krótsze i o połowę gorsze.`;

/** Książka pokazowa: krótkie rozdziały, żeby było widać konspekt, części i etapy pracy. */
const BOOK = "Kantor pamięci";

const CHAPTERS: { id: string; title: string; status?: "idea" | "draft" | "revision" | "done"; synopsis?: string; text: string }[] = [
  {
    id: "kp1",
    title: "Kurs dnia",
    status: "done",
    synopsis: "Lena otwiera kantor i wywiesza kurs: ile chleba za jedno wspomnienie z dzieciństwa.",
    text: `Kantor otwierano o siódmej, zanim miasto zdążyło sobie cokolwiek przypomnieć. Lena wywiesiła tabliczkę z kursem dnia: jedno lato nad rzeką — trzy bochenki chleba, pierwszy śnieg — pół litra mleka.

Wspomnienia z dzieciństwa trzymały cenę najlepiej. Ludzie oddawali je niechętnie i dlatego właśnie były coś warte.

Pierwszy klient przyszedł z imieniem psa. Chciał za nie bilet tramwajowy.

— Na pewno? — zapytała, bo tak kazał regulamin.

— Pies i tak już nie żyje — powiedział i położył imię na ladzie.

***

Wieczorem policzyła kasę. Zgadzało się wszystko poza jednym: w szufladzie leżało wspomnienie, którego nikt nie sprzedał.`,
  },
  {
    id: "kp2",
    title: "Człowiek bez wtorków",
    status: "done",
    synopsis: "Do kantoru przychodzi Witold, który sprzedał wszystkie swoje wtorki i chce odkupić jeden.",
    text: `Witold sprzedawał wtorki od dwudziestu lat. Zaczął od nudnych, potem poszły te z deszczem, a na końcu — jak sam mówił — także te, w których coś się działo.

— Chcę odkupić jeden — oznajmił. — Ten, w którym poznałem żonę.

Lena sprawdziła w księdze. Wtorek był dawno odsprzedany dalej, komuś, kto za niego zapłacił całą jesienią.

— Mogę panu zaproponować cudzy — powiedziała ostrożnie. — Bardzo podobny.

Witold długo patrzył na swoje ręce, jakby szukał w nich odpowiedzi, którą kiedyś znał.`,
  },
  {
    id: "kp3",
    title: "Szuflada",
    status: "revision",
    synopsis: "Lena ogląda wspomnienie z szuflady: obcy pokój, w którym ktoś woła ją po imieniu.",
    text: `Nie wolno było oglądać towaru. Regulamin mówił o tym w paragrafie drugim, zaraz po godzinach otwarcia.

Wspomnienie z szuflady było ciepłe jak kamień po całym dniu słońca. Lena obejrzała je przy zgaszonym świetle: obcy pokój, żółta firanka, zapach pasty do podłóg. Ktoś wołał z kuchni.

Wołał ją. Po imieniu, którego nie używała od lat.`,
  },
  {
    id: "kp4",
    title: "Biedni budzą się od nowa",
    status: "draft",
    synopsis: "Dzielnica za torami: ludzie, którzy sprzedali wszystko i co rano poznają się na nowo.",
    text: `Za torami mieszkali ci, którzy sprzedali wszystko. Rano wychodzili przed domy i przedstawiali się sobie nawzajem, grzecznie, z lekkim ukłonem, jak goście na cudzym weselu.

Lena szła tam pierwszy raz. Niosła w kieszeni cudze wspomnienie i miała wrażenie, że wszyscy to słyszą.`,
  },
  {
    id: "kp5",
    title: "Księga główna",
    status: "draft",
    text: `W księdze głównej każda transakcja miała dwie strony: kto sprzedał i kto kupił. Przy wspomnieniu z żółtą firanką druga rubryka była pusta.

To znaczy — nie pusta. Wytarta.`,
  },
  { id: "kp6", title: "Żółta firanka", status: "idea", synopsis: "Lena odnajduje dom ze wspomnienia. Mieszka tam ktoś, kto pamięta ją lepiej niż ona siebie.", text: "" },
  { id: "kp7", title: "Kurs zamknięcia", status: "idea", text: "" },
];

const NOTATKA_POSTACIE = `## Lena

Kasjerka w kantorze, trzydzieści cztery lata. Nie pamięta niczego sprzed dziesiątego roku życia i uważa, że tak ma każdy.

## Witold

Sprzedał wszystkie wtorki. Mówi powoli, bo w zdaniach też brakuje mu słów.`;

const NOTATKA_ZASADY = `- Wspomnienia nie da się skopiować: sprzedane znika u sprzedającego.
- Kurs ustala się codziennie rano.
- Kupione wspomnienie pamięta się jak własne, ale „pod światło” widać, że jest cudze.`;

const ODLOZONE = `Tramwaj numer sześć jeździł tylko we wspomnieniach. Kto chciał nim pojechać, musiał najpierw kupić cudzą podróż.`;

/** Karty postaci i miejsc: notatki, których nazwy padają w rozdziałach, więc przy każdej widać, gdzie. */
const KARTY: { id: string; card: "character" | "place"; title: string; aliases?: string[]; synopsis: string; text: string }[] = [
  {
    id: "kp-lena",
    card: "character",
    title: "Lena",
    synopsis: "Kasjerka w kantorze. Nie pamięta niczego sprzed dziesiątego roku życia.",
    text: `Trzydzieści cztery lata, od dwunastu za ladą. Uważa, że każdy ma w pamięci taką samą dziurę jak ona.

- Zawsze pyta „Na pewno?”, bo tak każe regulamin.
- Imienia z dzieciństwa nie używa od lat.`,
  },
  {
    id: "kp-witold",
    card: "character",
    title: "Witold",
    aliases: ["pan Witold"],
    synopsis: "Stały klient: sprzedał wszystkie swoje wtorki i chce odkupić jeden.",
    text: `Mówi powoli, bo w zdaniach też brakuje mu słów. Do kantoru przychodzi w płaszczu zapiętym pod szyję, nawet latem.`,
  },
  {
    id: "kp-kantor",
    card: "place",
    title: "Kantor",
    synopsis: "Skup i sprzedaż wspomnień. Otwierany o siódmej, kurs dnia wisi na drzwiach.",
    text: `- Lada, księga główna, szuflada na towar.
- Regulamin wisi przy kasie: towaru nie wolno oglądać.`,
  },
  {
    id: "kp-za-torami",
    card: "place",
    title: "Za torami",
    synopsis: "Dzielnica tych, którzy sprzedali wszystko.",
    text: `Co rano mieszkańcy wychodzą przed domy i przedstawiają się sobie nawzajem. Nikt tu niczego nie zamyka na klucz: nie pamiętają, co mieliby stracić.`,
  },
];

/** Etykiety przykładowych tekstów: żeby przegląd etykiet w wyszukiwaniu i podpowiedzi w szczegółach miały co pokazać. */
const ETYKIETY: Record<string, string[]> = {
  latarnik: ["morze", "latarnia"],
  zegarmistrz: ["czas"],
  tesknota: ["latarnia", "do rozwinięcia"],
  dni: ["czas", "do rozwinięcia"],
  sen1: ["sen", "miasto"],
  sen2: ["sen", "dom"],
  sen3: ["sen", "dom"],
  sen4: ["sen"],
  sen5: ["sen", "czas"],
  pod1: ["morze", "latarnia"],
  pod3: ["morze"],
};

const DZIENNIK: { id: string; shelf: string; title: string; daysAgo?: number; yearsAgo?: number; time?: string; place?: string; text: string; /** Wpis przepisany ze zdjęcia kartki. */ sheet?: boolean }[] = [
  { id: "sen1", shelf: "Sennik", title: "Miasto bez godziny", daysAgo: 3, text: SEN_1 },
  { id: "sen2", shelf: "Sennik", title: "Dodatkowe piętro", daysAgo: 12, text: SEN_2 },
  { id: "sen3", shelf: "Sennik", title: "Rzeka pod podłogą", daysAgo: 41, text: `06:50\n\nPod deskami w kuchni płynęła rzeka. Wszyscy o niej wiedzieli i nikt nie uważał, że to dziwne. Mama podnosiła jedną deskę i łowiła łyżki.` },
  { id: "sen4", shelf: "Sennik", title: "Egzamin z ciszy", yearsAgo: 1, text: `08:05\n\nZdawałem egzamin z ciszy. Komisja siedziała za stołem i słuchała, czy milczę wystarczająco głośno.` },
  { id: "sen5", shelf: "Sennik", title: "Pociąg do środy", yearsAgo: 3, text: `05:30\n\nNa dworcu zapowiadali pociąg do środy. Peron był pełen ludzi z walizkami, w których tykały budziki.` },
  // Ten wpis powstał ze zdjęcia kartki: w tekście zostało miejsce, którego przepisujący nie był pewien.
  { id: "pod1", shelf: "Podróże", title: "Rozewie, latarnia", daysAgo: 6, time: "16:10", place: "Rozewie, pod latarnią", sheet: true, text: `Wiatr taki, że notes trzeba trzymać oburącz. Latarnik (prawdziwy!) powiedział, że mgła przychodzi tu „jak sąsiadka — bez pukania”.\n\nSchodów jest więcej [?], niż się wydaje z dołu.` },
  { id: "pod2", shelf: "Podróże", title: "Pociąg nocny", daysAgo: 7, time: "23:40", place: "pociąg nocny do Gdyni", text: `Przedział na sześć osób i jedna lampka. Pani naprzeciwko obiera jabłko tak, żeby skórka się nie urwała. Udaje jej się aż do Bydgoszczy.` },
  { id: "pod3", shelf: "Podróże", title: "Stary port", daysAgo: 220, place: "Hel, stary port", text: `Liny grubsze od ramienia, a węzły zawiązane tak, jakby ktoś chciał coś powiedzieć na zawsze.` },
  { id: "pod4", shelf: "Podróże", title: "Schronisko pod przełęczą", yearsAgo: 2, text: `Herbata z termosu smakuje tu jak nagroda. Na ścianie wisi mapa, na której ktoś ołówkiem dorysował ścieżkę „tylko dla upartych”.` },
  // Wpisy z miejscami, które się powtarzają (raz inną pisownią): żeby lista miejsc dziennika miała co liczyć.
  { id: "pod5", shelf: "Podróże", title: "Port o świcie", daysAgo: 219, time: "05:40", place: "Hel, stary port", text: `Kutry wychodzą, zanim zrobi się jasno. Na nabrzeżu zostaje zapach smoły i kot, który udaje, że na nikogo nie czeka.` },
  { id: "pod6", shelf: "Podróże", title: "Sieci", daysAgo: 218, time: "11:20", place: "hel, stary port", text: `Rybak naprawia sieć i liczy oczka półgłosem, jakby powtarzał coś, czego nie wolno pomylić.` },
  { id: "pod7", shelf: "Podróże", title: "Klif po deszczu", daysAgo: 133, time: "17:05", place: "Rozewie, pod latarnią", text: `Glina na ścieżce trzyma buty jak ktoś, kto nie chce się pożegnać. Z góry widać, gdzie kończy się piasek, a zaczyna cierpliwość.` },
  { id: "pod8", shelf: "Podróże", title: "Bulwar", daysAgo: 132, time: "20:15", place: "Gdynia, bulwar", text: `Ławki ustawione twarzą do wody, jakby wszyscy czekali na ten sam seans. Chłopiec karmi mewy okruchami i rachunkiem z kawiarni.` },
  // Wpis z obrazem: lista dziennika pokazuje przy nim małą ilustrację, a złożony dziennik niesie rysunek w sobie.
  {
    id: "pod9",
    shelf: "Podróże",
    title: "Szkic z falochronu",
    daysAgo: 2,
    time: "17:40",
    place: "Hel, falochron",
    text: `Rysowałem, dopóki było co widać: latarnię na cyplu, dwie łodzie i słońce, które siadało na wodzie szybciej, niż umiem prowadzić kreskę.\n\n![Szkic z notesu: latarnia na cyplu, dwie łodzie i słońce nisko nad wodą](skryba:obraz/${DEMO_SKETCH})\n\nNa papierze wszystko jest bliżej niż naprawdę.`,
  },
  { id: "cod1", shelf: "Codziennik", title: "", daysAgo: 0, time: "07:15", text: `Dwie strony przed śniadaniem. Rozdział czwarty wreszcie ruszył, kiedy przestałem tłumaczyć, a zacząłem pokazywać.` },
  { id: "cod2", shelf: "Codziennik", title: "Dzień bez pisania", daysAgo: 1, text: `Nic nie napisałem i nie mam z tego powodu wyrzutów. Za to długi spacer i jedno zdanie zapisane na paragonie.` },
  { id: "cod3", shelf: "Codziennik", title: "Wdzięczność", daysAgo: 30, text: `Za ciszę w czytelni. Za ołówek, który nie skrzypi. Za to, że ktoś oddał mój zgubiony notes.` },
];

/** Zmyślona kartka z notesu, z której „przepisano” wpis z Rozewia: jej zdjęcie pokazuje panel „Źródło”. */
const SHEET = { sha: "5ca1ab1e".padEnd(64, "0"), mime: "image/svg+xml", size: 2048, name: "kartka-rozewie.svg" };
const SHEET_LINES = ["Rozewie, 16:10", "", "Wiatr taki, że notes trzeba", "trzymać oburącz. Latarnik", "(prawdziwy!) powiedział, że mgła", "przychodzi tu „jak sąsiadka —", "bez pukania”.", "", "Schodów jest więcej, niż się", "wydaje z dołu."];

/**
 * Druga zmyślona kartka: ta czeka w Zebranych, przepisana, z miejscami do sprawdzenia. Kleks leży na słowie,
 * którego „przepisujący” nie odczytał, a nazwa w ostatnim wierszu jest na kartce napisana dobrze, w treści z błędem.
 */
const NOTE_SHEET = { sha: "5ca1ab1e".padEnd(63, "0").concat("1"), mime: "image/svg+xml", size: 2048, name: "kartka-hel.svg" };
const NOTE_LINES = ["Hel, 7:40", "", "Kuter wrócił przed świtem.", "Szyper mówi, że dorsza jest", "coraz mniej, a fok coraz", "więcej. Sieci suszą się na", "płocie jak pranie.", "", "Kupić świece i znaczki.", "Zapytać o rejs do Jastarni."];
const KARTKA = `Kuter wrócił przed świtem. Szyper [?] mówi, że dorsza jest coraz mniej, a fok coraz więcej. Sieci suszą się na płocie jak pranie.

Kupić [nieczytelne] i znaczki. Zapytać o rejs do Jastarnii [?].`;

/** Kartki rysowane w kodzie: wiersze odręcznego pisma i środek kleksa. */
const SHEETS: Record<string, { lines: string[]; blot: [number, number] }> = {
  [SHEET.sha]: { lines: SHEET_LINES, blot: [452, 640] },
  [NOTE_SHEET.sha]: { lines: NOTE_LINES, blot: [262, 640] },
};

/** Rysunek kartki: papier w linie, margines, odręczne pismo i kleks tam, gdzie przepisujący postawił znak zapytania. */
function sheetImage(lines: string[], [x, y]: [number, number]): string {
  const ruled = Array.from({ length: 17 }, (_, row) => `<line x1="0" y1="${168 + row * 62}" x2="900" y2="${168 + row * 62}" stroke="#c9d3e6" stroke-width="2"/>`).join("");
  const written = lines.map((line, row) => `<text x="92" y="${150 + row * 62}">${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200" width="900" height="1200"><rect width="900" height="1200" fill="#f6efdc"/>${ruled}<line x1="64" y1="0" x2="64" y2="1200" stroke="#d9a3a0" stroke-width="2"/><g font-family="'Segoe Script','Bradley Hand','Snell Roundhand','Comic Sans MS',cursive" font-size="40" fill="#2b3a67" transform="rotate(-1.1 450 600)">${written}</g><ellipse cx="${x}" cy="${y}" rx="58" ry="20" fill="#2b3a67" opacity="0.55" transform="rotate(-6 ${x} ${y})"/></svg>`;
}

/** Zmyślona okładka przykładowej książki; jej rysunek powstaje w przeglądarce dopiero, gdy ktoś chce go zobaczyć. */
const COVER = { sha: "c0ffee".padEnd(64, "0"), mime: "image/jpeg", size: 72_000, name: "kantor-pamieci.jpg", width: 1200, height: 1800 };

/**
 * Rysunek okładki: ściana skrytek kantoru, jedna otwarta, nad nią tytuł, pod nią autor. Oddaje adres
 * z danymi obrazu JPEG, żeby plik EPUB z wersji pokazowej miał prawdziwą okładkę; bez płótna (testy) nie ma obrazu.
 */
function coverImage(): string {
  if (typeof document === "undefined" || typeof CanvasRenderingContext2D === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = COVER.width;
  canvas.height = COVER.height;
  const pen = canvas.getContext("2d");
  if (!pen) return "";
  pen.fillStyle = "#22313a";
  pen.fillRect(0, 0, COVER.width, COVER.height);
  const [columns, rows, width, height, gap] = [6, 7, 132, 94, 22];
  const left = (COVER.width - columns * width - (columns - 1) * gap) / 2;
  const top = 640;
  pen.lineWidth = 3;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = left + column * (width + gap);
      const y = top + row * (height + gap);
      const open = row === 2 && column === 4;
      pen.fillStyle = open ? "#e2a44f" : "#2b3d47";
      pen.fillRect(x, y, width, height);
      pen.strokeStyle = open ? "#f3d9a4" : "#5f7a85";
      pen.strokeRect(x, y, width, height);
      pen.fillStyle = open ? "#22313a" : "#8fa5ad";
      pen.beginPath();
      pen.arc(x + width / 2, y + height / 2, 7, 0, Math.PI * 2);
      pen.fill();
    }
  }
  pen.textAlign = "center";
  pen.fillStyle = "#f3ead6";
  pen.font = "600 132px Georgia, 'Times New Roman', serif";
  pen.fillText("Kantor", COVER.width / 2, 300);
  pen.fillText("pamięci", COVER.width / 2, 450);
  pen.fillStyle = "#b9c7cc";
  pen.fillRect(COVER.width / 2 - 60, 520, 120, 3);
  pen.fillStyle = "#f3ead6";
  pen.font = "46px Georgia, 'Times New Roman', serif";
  pen.fillText("Autor Pokazowy", COVER.width / 2, 1650);
  return canvas.toDataURL("image/jpeg", 0.86);
}

/** Adres rysunku z pamięci; gdzie przeglądarka go nie da (albo nie umie), rysunek jedzie w samym adresie. */
function pictureUrl(image: Uint8Array): string {
  try {
    if (typeof URL.createObjectURL === "function") return URL.createObjectURL(new Blob([image as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  } catch {
    /* niżej */
  }
  return `data:image/png;base64,${base64(image)}`;
}

const ZAPISEK = `Zdanie na początek rozdziału: „Najtrudniej jest zgasić światło, które samemu się zapaliło.”`;

const ZAPISEK_DRUGI = "Sprawdzić, o której zapalano latarnię w grudniu. Latarnik mówił, że zimą dzień kończy się przed obiadem.";

const PRZEPISANE = `Schody w latarni skrzypią tylko wtedy, gdy ktoś schodzi. W górę idzie się po cichu.

Sprawdzić, czy to prawda [?] — zapytać w Rozewiu.`;

const PRZEPISANE_DALEJ = `Rano policzyłem stopnie jeszcze raz. Latarnik mówi, że jest ich sto siedemdziesiąt trzy, ale schodząc zawsze gubi jeden.`;

const TYPOS: Suggestion[] = [
  { original: "Mówił że mgła to morze które zapomniało gdzie", replacement: "Mówił, że mgła to morze, które zapomniało, gdzie", category: "interpunkcja", explanation: "Przed „że”, „które” i „gdzie” wprowadzającymi zdanie podrzędne stawiamy przecinek." },
  { original: "i wogóle nie wyglądała", replacement: "i w ogóle nie wyglądała", category: "ortografia", explanation: "„W ogóle” piszemy zawsze rozdzielnie." },
  { original: "— Napewno pan mnie", replacement: "— Na pewno pan mnie", category: "ortografia", explanation: "„Na pewno” piszemy rozdzielnie." },
  { original: "sześćdziesiąt lat i rzadnej wnuczki", replacement: "sześćdziesiąt lat i żadnej wnuczki", category: "ortografia", explanation: "„Żaden” piszemy przez „ż”; „rzadki” (nieczęsty) to inne słowo." },
];

/**
 * Korekta rozdziałów książki pokazowej: po jednej uwadze, do której korektor miałby prawo, żeby seria
 * po kilku rozdziałach miała co pokazać. Teksty rozdziałów zostają, jakie były.
 */
const BOOK_TYPOS: Suggestion[] = [
  { original: "trzy bochenki chleba, pierwszy śnieg", replacement: "trzy bochenki chleba; pierwszy śnieg", category: "interpunkcja", explanation: "Człony wyliczenia, które same mają myślnik, czytelniej rozdzielić średnikiem niż przecinkiem." },
  { original: "przedstawiali się sobie nawzajem", replacement: "przedstawiali się sobie", category: "styl", explanation: "„Sobie” i „nawzajem” mówią tu to samo; wystarczy jedno z nich." },
];

/** Uwagi o spójności rozdziałów książki pokazowej, czytanych razem z tym, co stoi przed nimi. */
const BOOK_FINDINGS: { when: string; finding: CoherenceResult["findings"][number] }[] = [
  {
    when: "Po imieniu, którego nie używała od lat",
    finding: {
      quote: "Po imieniu, którego nie używała od lat.",
      severity: "niejasność",
      issue: "W dwóch pierwszych rozdziałach narrator mówi o niej po prostu „Lena”. Nie wiadomo, czy to jest to imię, czy inne, starsze.",
      suggestion: "Jedno słowo w tym miejscu albo wcześniej, które rozstrzygnie, czy „Lena” jest imieniem prawdziwym, zostawi zagadkę tam, gdzie ma być.",
    },
  },
  {
    when: "druga rubryka była pusta",
    finding: {
      quote: "Przy wspomnieniu z żółtą firanką druga rubryka była pusta.",
      severity: "sprzeczność",
      issue: "W rozdziale pierwszym w szufladzie leży wspomnienie, „którego nikt nie sprzedał”. Tutaj ma ono wpis w księdze, czyli ktoś je sprzedał, a wytarty jest tylko kupiec.",
      suggestion: "Uzgodnić, czy wspomnienie przeszło przez kantor. Jeśli tak, pierwsze zdanie o nim może mówić, że nikt się do sprzedaży nie przyznał.",
    },
  },
];

/** Rozdział, przy którym pierwsza prośba do Claude w wersji pokazowej się nie udaje: widać wtedy, jak seria mówi o błędzie. */
const FLAKY_CHAPTER = "kp3";

/** Zdania do „Porannych stron”: wymyślone, układane losowo w codzienne wpisy. */
const PORANNE = [
  "Obudziłem się przed budzikiem i przez chwilę nie wiedziałem, który to dzień.",
  "Za oknem ktoś odśnieżał samochód kartą do bankomatu.",
  "Kawa wyszła za mocna, ale wypiłem ją do końca z czystego uporu.",
  "Wczorajszy rozdział wydaje mi się dziś lepszy, niż był wieczorem.",
  "Lena powinna mówić mniej, a patrzeć dłużej.",
  "Zapisuję to, żeby nie musieć o tym pamiętać.",
  "Sąsiad z góry znów przesuwa meble, jakby szukał w podłodze drzwi.",
  "Nie mam pomysłu na zakończenie i po raz pierwszy mnie to nie martwi.",
  "W tramwaju kobieta czytała na głos listę zakupów swojemu psu.",
  "Zdanie, które wczoraj wykreśliłem, wróciło do mnie pod prysznicem.",
  "Może kantor nie powinien mieć szyldu.",
  "Trzy strony dziennie to niewiele, dopóki nie trzeba ich napisać.",
  "Deszcz bębni o parapet w rytmie, którego nie umiem zapisać.",
  "Witold jest za miły; ktoś, kto sprzedał wszystkie wtorki, musi mieć w sobie złość.",
  "Zrobiłem listę rzeczy, których dziś nie zrobię, i od razu poczułem się lżej.",
  "Słowo „właściwie” pojawia się u mnie stanowczo za często.",
  "Na klatce schodowej pachniało pastą do podłóg i czyimś obiadem.",
  "Sen uciekł, zanim znalazłem długopis.",
  "Przeczytałem na głos pierwszy akapit i potknąłem się w trzech miejscach.",
  "Dobrze byłoby wiedzieć, ile kosztuje wspomnienie pierwszego śniegu.",
  "Telefon zostawiłem w drugim pokoju i świat się nie skończył.",
  "Piszę wolniej niż zwykle, za to prawie niczego nie skreślam.",
  "Stary zeszyt znalazł się w pudle z kablami.",
  "Dziś tylko notatki: nie każda strona musi być dobra.",
  "Bohaterka nie może wiedzieć tego, co wiem ja.",
  "Za torami powinno być ciszej niż w centrum, a nie głośniej.",
  "Wróciłem do sceny z szufladą i dopisałem jej zapach.",
  "Okno w kuchni zaparowało od czajnika i narysowałem na nim plan dzielnicy.",
  "Nie wiem jeszcze, kto opowiada tę historię, ale wiem, komu.",
  "Pół godziny pisania przed pracą jest warte więcej niż dwie godziny po niej.",
  "Zegar na wieży spóźnia się od lat i nikt go nie poprawia.",
  "Jutro spróbuję zacząć od dialogu.",
  "Odłożyłem fragment o tramwaju; jest ładny, ale niczego nie popycha.",
  "Sprawdzić, jak naprawdę wygląda wnętrze kantoru.",
  "Im krótsze zdanie, tym trudniej je obronić.",
  "Skończyłem stronę i dopiero wtedy zauważyłem, że zrobiło się jasno.",
];

/** Powtarzalny generator liczb z przedziału [0, 1): ta sama wersja pokazowa przy każdym otwarciu. */
function generator(seedValue: number): () => number {
  let state = seedValue;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Początek tekstu obejmujący podaną część słów — wcześniejsza wersja rozdziału. */
function opening(text: string, fraction: number): string {
  const words = text.split(/(\s+)/);
  return words.slice(0, Math.max(2, Math.round(words.length * fraction))).join("").trimEnd();
}

function seed(): AnyDraftEvent[] {
  let n = 0;
  const event = <T extends AnyDraftEvent["type"]>(
    at: string,
    device: string,
    type: T,
    payload: Extract<AnyDraftEvent, { type: T }>["payload"],
  ) => ({ id: `demo-${++n}`, at, device, type, payload }) as AnyDraftEvent;
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const DAY = 60 * 24;
  const pad = (value: number) => String(value).padStart(2, "0");
  /** Data lokalna sprzed tylu dni albo tego samego dnia sprzed tylu lat. */
  const dateOf = (daysAgo: number, yearsAgo = 0) => {
    const d = new Date(now - daysAgo * DAY * 60_000);
    return `${d.getFullYear() - yearsAgo}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const deadline = new Date(now + 21 * DAY * 60_000);

  const events: AnyDraftEvent[] = [
    event(ago(DAY * 60), "Mac", "shelf.set", {
      shelf: BOOK,
      kind: "book",
      author: "Autor Pokazowy",
      subtitle: "Opowieść o mieście, w którym płaci się wspomnieniami",
      description: "Przykładowa książka: konspekt, części, etapy pracy i notatki.",
      goal: { words: 1500, deadline: `${deadline.getFullYear()}-${pad(deadline.getMonth() + 1)}-${pad(deadline.getDate())}` },
    }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Sennik", kind: "journal", color: "plum", description: "Sny zapisywane zaraz po przebudzeniu." }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Podróże", kind: "journal", color: "teal" }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Codziennik", kind: "journal", color: "amber" }),
    event(ago(DAY * 95), "Mac", "shelf.set", { shelf: "Poranne strony", kind: "journal", color: "olive", description: "Trzy strony zaraz po przebudzeniu, bez poprawiania." }),
    // Niedziela jest dniem wolnym: w ustawieniach, w statystykach i raz w tygodniu na stronie Dziś widać, co to zmienia.
    event(ago(DAY * 60), "Mac", "prefs.set", { dailyGoal: 300, weeklyGoal: 1800, monthlyGoal: 6500, freeDays: [6], aiBudget: 1 }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Opowiadania", kind: "collection" }),
    event(ago(DAY * 60), "Mac", "shelf.set", { shelf: "Pomysły", kind: "collection", description: "Zalążki, do których warto wrócić." }),
    event(ago(DAY * 83), "Mac", "shelf.set", { shelf: "Życzenia", kind: "collection", description: "Gotowe życzenia na kartki, w zakładkach według okazji.", tabs: WISH_TABS }),
    ...WISHES.map((wish) => event(ago(DAY * wish.days), "Mac", "work.created", { workId: wish.id, revisionId: `${wish.id}-1`, title: wish.title, shelf: "Życzenia", date: null, text: wish.text, origin: "editor", status: "done", ...(wish.tab ? { tab: wish.tab } : {}) })),

    event(ago(DAY * 9), "Mac", "work.created", { workId: "latarnik", revisionId: "l1", title: "Latarnik", shelf: "Opowiadania", date: null, text: LATARNIK_1, origin: "editor", status: "revision" }),
    event(ago(DAY * 9 - 6), "Mac", "work.revised", { workId: "latarnik", revisionId: "l2", baseRevisionId: "l1", text: LATARNIK_2, origin: "editor" }),
    event(ago(DAY * 9 - 7), "Mac", "revision.labeled", { workId: "latarnik", revisionId: "l2", label: "pierwszy szkic" }),
    // Opowiadanie „na konkurs”: limit jednej strony znormalizowanej widać w stopce edytora.
    event(ago(DAY * 9 - 8), "Mac", "work.updated", { workId: "latarnik", limit: { count: 1, unit: "pages" } }),
    event(ago(60 * 26), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l3", baseRevisionId: "l2", text: LATARNIK_3.replace(" Postawił lampę na podłodze, usiadł na ostatnim, sto dwudziestym stopniu i postanowił, że tym razem nie zapyta o nic.", ""), origin: "editor", seconds: 560 }),
    event(ago(60 * 26 - 4), "iPhone", "work.revised", { workId: "latarnik", revisionId: "l4", baseRevisionId: "l3", text: LATARNIK_3, origin: "editor", seconds: 95 }),
    event(ago(DAY * 20), "Mac", "work.created", { workId: "zegarmistrz", revisionId: "z1", title: "Zegarmistrz", shelf: "Opowiadania", date: null, text: MALE, origin: "editor", status: "draft" }),
    event(ago(DAY * 12), "Mac", "work.created", { workId: "zimy", revisionId: "zi1", title: "Dwie zimy", shelf: "Opowiadania", date: null, text: DWIE_ZIMY, origin: "editor", status: "draft" }),
    event(ago(DAY * 12), "Mac", "work.created", { workId: "kartograf", revisionId: "kg1", title: "Kartograf", shelf: "Opowiadania", date: null, text: KARTOGRAF, origin: "editor", status: "draft" }),
    event(ago(DAY * 30), "Mac", "work.created", { workId: "tesknota", revisionId: "t1", title: "Latarnia tęsknoty", shelf: "Pomysły", date: null, text: POMYSL, origin: "editor", status: "idea" }),
    event(ago(DAY * 14), "iPhone", "work.created", { workId: "dni", revisionId: "d1", title: "Wypożyczalnia dni", shelf: "Pomysły", date: null, text: POMYSL_2, origin: "capture", note: "Z zapisku (tekst)", status: "idea" }),
  ];

  CHAPTERS.forEach((chapter, index) => {
    const at = ago(DAY * (40 - index * 5));
    // Rozdział rośnie przez trzy wieczory, żeby historia i statystyki miały co pokazać.
    events.push(
      event(at, "Mac", "work.created", {
        workId: chapter.id,
        revisionId: `${chapter.id}-0a`,
        title: chapter.title,
        shelf: BOOK,
        date: null,
        text: opening(chapter.text, 0.45),
        origin: "editor",
        ...(chapter.status ? { status: chapter.status } : {}),
      }),
      event(ago(DAY * (39 - index * 5) - 40), "Mac", "work.revised", { workId: chapter.id, revisionId: `${chapter.id}-0b`, baseRevisionId: `${chapter.id}-0a`, text: opening(chapter.text, 0.8), origin: "editor" }),
      event(ago(DAY * (38 - index * 5) - 75), "iPhone", "work.revised", { workId: chapter.id, revisionId: `${chapter.id}-1`, baseRevisionId: `${chapter.id}-0b`, text: chapter.text, origin: "editor" }),
    );
    if (chapter.synopsis) events.push(event(at, "Mac", "work.updated", { workId: chapter.id, synopsis: chapter.synopsis }));
  });
  // Szesnaście dni temu autor skrócił trzy rozdziały do zalążków i od tego czasu pisze je od nowa. Wykres postępu
  // ma dzięki temu dołek po skreśleniach i tempo z ostatnich dwóch tygodni, a treść rozdziałów jest ta sama co dotąd.
  const full = (id: string) => CHAPTERS.find((chapter) => chapter.id === id)?.text ?? "";
  const rewritten = (daysAgo: number, device: string, id: string, version: number, fraction: number) =>
    event(ago(DAY * daysAgo - version * 7), device, "work.revised", {
      workId: id,
      revisionId: `${id}-${version}`,
      baseRevisionId: `${id}-${version - 1}`,
      text: fraction === 1 ? full(id) : opening(full(id), fraction),
      origin: "editor",
    });
  events.push(
    rewritten(16, "Mac", "kp3", 2, 0.3),
    rewritten(16, "Mac", "kp4", 2, 0.3),
    rewritten(16, "Mac", "kp5", 2, 0.3),
    rewritten(11, "Mac", "kp3", 3, 1),
    rewritten(8, "iPhone", "kp4", 3, 0.7),
    rewritten(5, "Mac", "kp4", 4, 1),
    rewritten(3, "Mac", "kp5", 3, 1),
  );
  events.push(
    event(ago(DAY * 35), "Mac", "work.created", { workId: "kp-postacie", revisionId: "kpn1", title: "Postacie", shelf: BOOK, date: null, text: NOTATKA_POSTACIE, origin: "editor", role: "note" }),
    event(ago(DAY * 34), "Mac", "work.created", { workId: "kp-zasady", revisionId: "kpn2", title: "Zasady świata", shelf: BOOK, date: null, text: NOTATKA_ZASADY, origin: "editor", role: "note" }),
    event(ago(DAY * 18), "Mac", "work.created", { workId: "kp-tramwaj", revisionId: "kpc1", title: "Tramwaj numer sześć", shelf: BOOK, date: null, text: ODLOZONE, origin: "editor", role: "cut" }),
    ...KARTY.flatMap((karta, index) => [
      event(ago(DAY * 33 - index * 7), "Mac", "work.created", {
        workId: karta.id,
        revisionId: `${karta.id}-1`,
        title: karta.title,
        shelf: BOOK,
        date: null,
        text: karta.text,
        origin: "editor",
        role: "note",
        card: karta.card,
        ...(karta.aliases ? { aliases: karta.aliases } : {}),
      }),
      event(ago(DAY * 33 - index * 7 - 2), "Mac", "work.updated", { workId: karta.id, synopsis: karta.synopsis }),
    ]),
    // Migawka sprzed trzech tygodni: cztery pierwsze rozdziały, czwarty jeszcze nieskończony. Od tamtej pory
    // doszły trzy rozdziały i nagłówki części, więc okno migawek ma co pokazać w „Co się zmieniło”.
    event(ago(DAY * 23 + 12 * 60), "Mac", "snapshot.taken", {
      snapshotId: "kp-m1",
      shelf: BOOK,
      name: "wysłane pierwszym czytelnikom",
      author: "Autor Pokazowy",
      subtitle: "Opowieść o mieście, w którym płaci się wspomnieniami",
      items: CHAPTERS.slice(0, 4).map((chapter, index) => {
        const text = index === 3 ? opening(chapter.text, 0.8) : chapter.text;
        return { work: chapter.id, revision: `${chapter.id}-${index === 3 ? "0b" : "1"}`, title: chapter.title, words: countWords(text), digest: textDigest(text) };
      }),
    }),
    event(ago(DAY * 17), "Mac", "shelf.set", {
      shelf: BOOK,
      outline: [
        { part: "Część pierwsza: Kantor", id: "p1" },
        { work: "kp1" },
        { work: "kp2" },
        { work: "kp3" },
        { part: "Część druga: Za torami", id: "p2" },
        { work: "kp4" },
        { work: "kp5" },
        { work: "kp6" },
        { work: "kp7" },
      ],
    }),
    // Cele rozdziałów: jeden osiągnięty, jeden w drodze i jeden przy rozdziale, który jest dopiero pomysłem.
    // Ustawione, gdy wszystkie rozdziały już istnieją: zmiana szczegółów tekstu, którego jeszcze nie ma, przepada.
    event(ago(DAY * 9 - 5), "Mac", "work.updated", { workId: "kp1", goal: 80 }),
    event(ago(DAY * 9 - 6), "Mac", "work.updated", { workId: "kp4", goal: 250 }),
    event(ago(DAY * 9 - 7), "Mac", "work.updated", { workId: "kp6", goal: 300 }),
    // Strony dodatkowe książki: w złożonym pliku stają przed tekstem (dedykacja, motto) i po nim.
    event(ago(DAY * 16), "Mac", "shelf.set", {
      shelf: BOOK,
      dedication: "Tym, którzy pamiętają za nas",
      motto: "Kto sprzedaje wspomnienie, kupuje sobie trochę miejsca.\nNie wiadomo tylko, na co.",
      mottoSource: "napis nad drzwiami kantoru",
      afterword:
        "Pierwsze zdanie tej opowieści zapisałem na odwrocie biletu tramwajowego i przez pół roku nie wiedziałem, co z nim zrobić.\n\nDziękuję wszystkim, którzy czytali kolejne wersje i mówili, czego w nich brakuje.",
      aboutAuthor: "Autor Pokazowy jest postacią przykładową: istnieje po to, żeby było widać, gdzie w złożonej książce staje nota o autorze.",
      // Okładka do pliku EPUB: w wersji pokazowej narysowana na miejscu (`coverImage`).
      cover: COVER,
    }),
    // Oś czasu: spotkanie z Witoldem dzieje się tydzień przed otwarciem książki, a opowiada je rozdział drugi.
    // Ostatni rozdział czeka poza osią, a „Księga główna” nie ma jeszcze swojego „kiedy”.
    event(ago(DAY * 16), "Mac", "shelf.set", {
      shelf: BOOK,
      timeline: [
        { work: "kp2", when: "wtorek, tydzień wcześniej" },
        { work: "kp1", when: "poniedziałek, siódma rano" },
        { work: "kp3", when: "ten sam poniedziałek, po zamknięciu" },
        { work: "kp4", when: "wtorek rano" },
        { work: "kp5" },
        { work: "kp6", when: "środa" },
      ],
    }),
  );

  for (const entry of DZIENNIK) {
    const date = dateOf(entry.daysAgo ?? 0, entry.yearsAgo ?? 0);
    const at = entry.yearsAgo ? `${date}T08:30:00.000Z` : ago((entry.daysAgo ?? 0) * DAY + 90);
    const captureId = `c-${entry.id}`;
    if (entry.sheet) {
      events.push(event(at, "iPhone", "capture.added", { captureId, kind: "photo", text: "", blobs: [SHEET] }), event(at, "serwer", "capture.transcribed", { captureId, text: entry.text, engine: "przykład" }));
    }
    events.push(
      event(at, "iPhone", "work.created", {
        workId: entry.id,
        revisionId: `${entry.id}-1`,
        title: entry.title,
        shelf: entry.shelf,
        date,
        text: entry.text,
        origin: entry.sheet ? "capture" : "editor",
        ...(entry.sheet ? { note: "Z zapisku (zdjęcie)" } : {}),
        ...(entry.time ? { time: entry.time } : {}),
        ...(entry.place ? { place: entry.place } : {}),
      }),
    );
    if (entry.sheet) events.push(event(at, "iPhone", "capture.filed", { captureId, workId: entry.id }));
  }

  // „Poranne strony”: prawie codzienny wpis z ostatnich trzech miesięcy.
  // Czas pisania „jest mierzony” dopiero od kilku tygodni, jak po prawdziwej aktualizacji: starsze wpisy go nie mają.
  const TIMED_DAYS = 24;
  const random = generator(20261221);
  for (let daysAgo = 88; daysAgo >= 0; daysAgo--) {
    const skipped = random() < (daysAgo > 60 ? 0.45 : 0.2) && daysAgo > 3;
    const target = 110 + Math.round(random() * 290);
    const morning = new Date(now - daysAgo * DAY * 60_000);
    morning.setHours(6, 20 + Math.round(random() * 130), 0, 0);
    const dictated = random() < 0.15;
    const onPhone = dictated || random() < 0.55;
    const sentences: string[] = [];
    for (let count = 0; count < target; ) {
      const sentence = PORANNE[Math.floor(random() * PORANNE.length)] ?? "";
      sentences.push(sentence);
      count += sentence.split(" ").length;
    }
    if (skipped) continue;
    const at = new Date(Math.min(morning.getTime(), now - 20 * 60_000)).toISOString();
    const text = sentences.join(" ");
    const device = onPhone ? "iPhone" : "Mac";
    const page = { workId: `ps-${daysAgo}`, revisionId: `ps-${daysAgo}-1`, title: "", shelf: "Poranne strony", date: dateOf(daysAgo) };
    if (!dictated && daysAgo <= TIMED_DAYS) {
      // Wpis pisany w edytorze: powstaje pusty, a jego treść przychodzi wersją, która niesie czas pisania.
      // Tempo zależy od dnia, nie od losowania, żeby reszta przykładu została taka sama.
      const seconds = Math.round((text.split(" ").length / (700 + ((daysAgo * 37) % 9) * 60)) * 3600);
      events.push(
        event(new Date(Date.parse(at) - seconds * 1000).toISOString(), device, "work.created", { ...page, text: "", origin: "editor" }),
        event(at, device, "work.revised", { workId: page.workId, revisionId: `ps-${daysAgo}-2`, baseRevisionId: page.revisionId, text, origin: "editor", seconds }),
      );
      continue;
    }
    events.push(event(at, device, "work.created", { ...page, text, origin: dictated ? "capture" : "editor", ...(dictated ? { note: "Z zapisku (nagranie)" } : {}) }));
  }

  // Przykładowe zużycie Claude z ostatniego miesiąca.
  for (let i = 0; i < 26; i++) {
    const [kind, cost] = AI_KINDS[Math.floor(random() * AI_KINDS.length)] ?? ["korekta", 0.03];
    const scale = 0.6 + random() * 0.9;
    const price = Math.round(cost * scale * 10_000) / 10_000;
    // Co piąta prośba poszła przez subskrypcję: bez kosztu, z równowartością według cennika API.
    const viaPlan = i % 5 === 4;
    events.push(
      event(ago(Math.round(random() * 29 * DAY) + 30), "serwer", "ai.used", {
        kind,
        model: "claude-opus-5-6",
        inputTokens: Math.round(cost * scale * 90_000),
        outputTokens: Math.round(cost * scale * 14_000),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: viaPlan ? 0 : price,
        ...(viaPlan ? { worthUsd: price } : {}),
      }),
    );
  }

  events.push(event(ago(50), "iPhone", "capture.added", { captureId: "c1", kind: "text", text: ZAPISEK, blobs: [] }));
  // Drugi, starszy zapisek, żeby w Zebranych było co zaznaczyć i połączyć.
  events.push(event(ago(DAY + 95), "iPhone", "capture.added", { captureId: "c2", kind: "text", text: ZAPISEK_DRUGI, blobs: [] }));
  // Kartka z notesu, która czeka w Zebranych już przepisana: z miejscami do sprawdzenia i z propozycją dziennika.
  events.push(
    event(ago(26), "iPhone", "capture.added", { captureId: "c3", kind: "photo", text: "", blobs: [NOTE_SHEET] }),
    event(ago(25), "serwer", "capture.transcribed", { captureId: "c3", text: KARTKA, engine: "przykład" }),
    event(ago(25), "serwer", "capture.suggested", { captureId: "c3", shelf: "Podróże", title: "", date: dateOf(3), time: "07:40", reason: "Notatka z drogi, jak inne wpisy w Podróżach." }),
  );
  // Etykieta dochodzi minutę po powstaniu tekstu, więc kolejność ostatnio zmienianych tekstów zostaje ta sama.
  for (const [workId, tags] of Object.entries(ETYKIETY)) {
    const made = events.find((found) => found.type === "work.created" && found.payload.workId === workId);
    if (made) events.push(event(new Date(Date.parse(made.at) + 60_000).toISOString(), made.device, "work.updated", { workId, tags }));
  }
  // Dziennik zdarzeń jest uporządkowany w czasie, tak jak na prawdziwym serwerze.
  // Szablony wpisu: dopisane na końcu, żeby wcześniejsze zdarzenia zachowały swoje numery.
  events.push(
    event(ago(DAY * 94), "Mac", "shelf.set", {
      shelf: "Poranne strony",
      templates: [
        { id: "tpl-strony", name: "Trzy strony", text: "## Co mam w głowie\n\n\n## Czego się dziś obawiam\n\n\n## Jedna rzecz, którą chcę zrobić\n\n" },
        { id: "tpl-noc", name: "Po złej nocy", text: "## Jak spałem\n\n\n## Czego dziś nie muszę\n\n" },
      ],
    }),
    event(ago(DAY * 59), "Mac", "shelf.set", {
      shelf: "Podróże",
      templates: [{ id: "tpl-droga", name: "Dzień w drodze", text: "## Skąd i dokąd\n\n\n## Co widziałem\n\n\n## Co zabieram ze sobą\n\n" }],
    }),
    // Pytania na dziś: jeden dziennik je ma, pozostałe pokazują, jak wygląda dziennik bez pytań.
    event(ago(DAY * 58), "Mac", "shelf.set", {
      shelf: "Codziennik",
      questions: [
        { id: "pyt-zdanie", text: "Jakie zdanie usłyszane dziś warto zapisać?" },
        { id: "pyt-trudne", text: "Co dziś było trudniejsze, niż się zapowiadało?" },
        { id: "pyt-scena", text: "Która scena nie daje mi spokoju?" },
        { id: "pyt-mysli", text: "Dokąd dziś uciekały myśli?" },
        { id: "pyt-jutro", text: "Co odłożyć, żeby jutro pisać lżej?" },
      ],
    }),
  );
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Przykładowy koszt jednego zapytania każdego rodzaju, w dolarach. */
const AI_KINDS: [string, number][] = [["korekta", 0.034], ["słownik", 0.006], ["spójność", 0.052], ["pytanie", 0.021], ["biblioteka", 0.038], ["zdjęcie", 0.043], ["dyktowanie", 0.012]];

/** Zmyślona rozmowa o opowiadaniu „Latarnik”: odpowiedź na pierwsze pytanie i na dopytanie. */
const ASK_LATARNIK = [
  `Tekst jej nie przedstawia i wygląda to na zamierzone. Wiadomo tyle, że siedzi przy soczewce, zanim latarnik wejdzie na górę, i że mówi: „Byłam tu wczoraj. I jutro też będę”. Nie jest rodziną: latarnik nie ma wnuczki.

Czego chce, nie pada wprost. Jej słowa są zapowiedzią powrotu, nie prośbą. Scenę rozstrzyga latarnik, kiedy postanawia, „że tym razem nie zapyta o nic”.`,
  `Trzymając się tego, co padło wyżej: słowa „tym razem” zdradzają, że to nie jest ich pierwsze spotkanie, choć wcześniej nic na to nie wskazuje. Czytelnik dowiaduje się o tym dopiero w ostatnim zdaniu.

Możliwe kierunki, bez pisania za Ciebie:

- zostawić tak, jak jest, i przyjąć, że zakończenie ma zaskoczyć;
- dać jeden sygnał wcześniej, na przykład przy liczeniu stopni;
- pokazać, o co latarnik pytał poprzednim razem.`,
];
const ASK_NOTE = "*Wersja pokazowa: ta odpowiedź jest przygotowana z góry i nie zależy od pytania.*";

/** Zmyślone propozycje opisu dla dwóch tekstów pokazowych; pozostałe dostają propozycję złożoną z samego tekstu. */
const DESCRIBE_LATARNIK = {
  title: "Sto dwadzieścia trzy stopnie",
  synopsis:
    "Latarnik z Rozewia wchodzi wieczorem na wieżę, licząc stopnie, choć zna je na pamięć. Na górze zastaje dziewczynkę w żółtym płaszczu, która mówi, że była tu wczoraj i przyjdzie jutro. Latarnik siada na ostatnim stopniu i postanawia tym razem o nic nie pytać.",
  tags: ["morze", "latarnia", "mgła", "samotność"],
};
const DESCRIBE_SYNOPSIS = "To przykładowe streszczenie wersji pokazowej. W prawdziwej aplikacji Claude czyta tekst i pisze dwa albo trzy zdania o tym, co w nim jest.";
const DESCRIBE_KURS = {
  title: "Kurs dnia",
  synopsis: "Lena otwiera kantor o siódmej i wywiesza kurs dnia: wspomnienia wymienia się tu na chleb i mleko. Najlepiej trzymają cenę wspomnienia z dzieciństwa, bo ludzie oddają je niechętnie.",
  tags: ["czas", "miasto", "pamięć", "handel"],
};

export function createDemoBackend(): Backend {
  let library: Library = emptyLibrary();
  const log: StoredEvent[] = [];
  const listeners = new Set<(message: ServerMessage) => void>();
  const blobs = new Map<string, string>();

  const append = (event: AnyDraftEvent): void => {
    const stored = { ...event, seq: log.length + 1 } as StoredEvent;
    log.push(stored);
    library = apply(library, stored);
    for (const listener of listeners) listener({ t: "event", event: stored });
  };
  const emit = <T extends AnyDraftEvent["type"]>(type: T, payload: Extract<AnyDraftEvent, { type: T }>["payload"]) =>
    append({ id: newId(), at: new Date().toISOString(), device: "serwer", type, payload } as AnyDraftEvent);
  /** Udaje serwer: przepisany zapisek i propozycja, dokąd go odłożyć (ze zdjęcia także data i godzina z kartki). */
  const transcribed = (captureId: string, photo: boolean, text = PRZEPISANE, daysAgo = 2) => {
    // Jak prawdziwy serwer: dopisek autora zostaje nad przepisaną treścią.
    emit("capture.transcribed", { captureId, text: joinTranscript(entryOf(library.captures, captureId)?.text ?? "", text), engine: "przykład" });
    const written = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    const capture = entryOf(library.captures, captureId);
    const recorded = capture?.recorded;
    // Jak prawdziwy serwer: nagranie podyktowane do tekstu nie dostaje propozycji zbioru ani tytułu,
    // tylko datę i godzinę z pliku nagrania, gdy plik je niesie.
    if (capture?.into !== undefined) {
      if (recorded) emit("capture.suggested", { captureId, shelf: null, title: "", date: recorded.date, time: recorded.time, reason: "" });
      return;
    }
    emit("capture.suggested", {
      captureId,
      shelf: "Pomysły",
      title: text === PRZEPISANE ? "Schody w latarni" : "Latarnik liczy stopnie",
      date: photo ? `${written.getFullYear()}-${String(written.getMonth() + 1).padStart(2, "0")}-${String(written.getDate()).padStart(2, "0")}` : (recorded?.date ?? null),
      time: photo ? (text === PRZEPISANE ? "21:40" : "06:30") : (recorded?.time ?? null),
      reason: "Luźna obserwacja do sprawdzenia, jak inne zapiski, które odkładasz do Pomysłów.",
    });
  };

  /** Jak prawdziwy serwer: każde zapytanie do Claude zostawia w dzienniku swój koszt, więc statystyki i próg wydatków żyją. */
  const used = (kind: string) => {
    const cost = AI_KINDS.find(([name]) => name === kind)?.[1] ?? 0.03;
    emit("ai.used", { kind, model: "claude-opus-5-6", inputTokens: Math.round(cost * 90_000), outputTokens: Math.round(cost * 14_000), cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: cost });
  };

  for (const event of seed()) append(event);

  // Wersja pokazowa nie ma serwera, ale słucha przeglądarki: gdy ta traci sieć, „serwer” milknie, zmiany czekają
  // w kolejce, a historia wersji pokazuje tylko to, co jest na urządzeniu. Tak da się tu obejrzeć pracę bez sieci.
  const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;
  const needServer = () => {
    if (offline()) throw new BackendError("Brak połączenia z serwerem.", 0);
  };
  /** Pierwsza prośba o jeden z rozdziałów książki kończy się tak, jak czasem kończy się prawdziwa; druga już nie. */
  const stumbled = new Set<string>();
  const stumble = (workId: string, tool: string) => {
    if (workId !== FLAKY_CHAPTER || stumbled.has(tool)) return;
    stumbled.add(tool);
    throw new BackendError("Odpowiedź nie zmieściła się w limicie. Zaznacz krótszy fragment albo wybierz płytsze rozumowanie i spróbuj ponownie.", 422);
  };

  // Połączenia z dostawcami na niby, w pamięci karty: Claude na kluczu ze zmiennych serwera, GPT na kluczu wpisanym
  // w aplikacji, oba narzędzia subskrypcji zainstalowane i niezalogowane. Dzięki temu widać każdy stan grupy
  // „Dostawcy”, a „Zaloguj” przy ChatGPT po chwili udaje dokończone logowanie.
  const linked: Record<AiProvider, { key: "app" | "env" | null; hint?: string; signedIn: boolean; prefer?: AiChannel; login?: AiLogin }> = {
    anthropic: { key: "env", signedIn: false },
    openai: { key: "app", hint: "k3Yd", signedIn: false },
  };
  let loginTimer: ReturnType<typeof setTimeout> | undefined;
  const channelOf = (provider: AiProvider): AiChannel | null => {
    const state = linked[provider];
    if (state.key && state.signedIn) return state.prefer === "subscription" ? "subscription" : "key";
    return state.key ? "key" : state.signedIn ? "subscription" : null;
  };
  const providersReport = (): AiProvidersReport => ({
    providers: AI_PROVIDERS.map((provider): AiProviderStatus => {
      const state = linked[provider];
      return {
        provider,
        key: { source: state.key, ...(state.key === "app" && state.hint ? { hint: state.hint } : {}) },
        subscription: {
          installed: true,
          version: provider === "anthropic" ? "2.1.352" : "0.180.0",
          signedIn: state.signedIn,
          ...(state.signedIn ? { account: "autorka@example.org", plan: provider === "anthropic" ? "max" : "plus" } : {}),
          canSignIn: provider === "openai",
          ...(provider === "anthropic" ? { commands: { signIn: "sudo -H -u skryba env CLAUDE_CONFIG_DIR=/var/lib/skryba/ai/claude claude auth login", signOut: "sudo -H -u skryba env CLAUDE_CONFIG_DIR=/var/lib/skryba/ai/claude claude auth logout", as: "skryba" } } : {}),
          ...(state.login ? { login: state.login } : {}),
          ...(state.signedIn ? { limits: demoLimits() } : {}),
        },
        channel: channelOf(provider),
        ...(state.prefer ? { prefer: state.prefer } : {}),
      };
    }),
  });
  /** Limit planu na niby: okno pięciu godzin i tydzień, liczone od chwili patrzenia, żeby zawsze były przed odnowieniem. */
  const demoLimits = (): AiLimits => {
    const from = Date.now();
    return {
      at: new Date(from).toISOString(),
      windows: [
        { minutes: 300, used: 37, resetsAt: new Date(from + 140 * 60_000).toISOString() },
        { minutes: 7 * 24 * 60, used: 81, resetsAt: new Date(from + 3 * 24 * 60 * 60_000 + 95 * 60_000).toISOString() },
      ],
    };
  };
  const connectedProviders = () => AI_PROVIDERS.filter((provider) => channelOf(provider) !== null);

  // Kopie na niby, w pamięci karty: kopia w Gicie włączona i wysyłana, ostatnia z dzisiejszej nocy, a obok kopia
  // zapasowa serwera, też nocna. „Zrób kopię teraz” liczy teksty zmienione tutaj od poprzedniej. Niczego nie wysyła:
  // adres i klucz są zmyślone, a klucz jest tylko napisem.
  const lastNight = (minute: number): string => {
    const night = new Date();
    night.setHours(3, minute, 0, 0);
    if (night.getTime() > Date.now()) night.setDate(night.getDate() - 1);
    return night.toISOString();
  };
  const dayOf = (iso: string): string => {
    const date = new Date(iso);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const DEMO_KEYS = ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPokazowyKluczSkrybyKtoryNigdzieNieDziala0001 skryba-kopia", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDrugiPokazowyKluczSkrybyTezNigdzieNieDziala2 skryba-kopia"];
  const copyAt = lastNight(4);
  const copied: { schedule: GitCopySchedule; remote: string | null; push: boolean; key: number | null; running: boolean; last: { at: string; ok: boolean; message: string }; commit: { id: string; at: string; subject: string }; commits: number; unsent: number; sentAt: string; mark: number | null; history: "full" | "partial"; rebuild: boolean } = {
    schedule: "daily",
    remote: "git@git.example.org:autorka/kopia-skryby.git",
    push: true,
    key: 0,
    running: false,
    last: { at: copyAt, ok: true, message: `W kopii jest 46 tekstów.\nZapisano w historii repozytorium 1 wpis (4f1c2ab); ostatni: Kopia biblioteki Skryby z ${dayOf(copyAt)}: 3 zmienione pliki.\nWysłano repozytorium na serwer (git push).` },
    commit: { id: "4f1c2ab09d3e", at: copyAt, subject: `Kopia biblioteki Skryby z ${dayOf(copyAt)}: 3 zmienione pliki` },
    commits: 212,
    unsent: 0,
    sentAt: copyAt,
    // Od którego zdarzenia liczą się zmiany do następnej kopii: od pierwszego spojrzenia na kopie, nie od początku biblioteki.
    mark: null,
    // Kopia pokazowa jest „sprzed historii wersji”, żeby odbudowę historii dało się obejrzeć.
    history: "partial",
    rebuild: false,
  };
  const backupAt = lastNight(13);
  let backupMark: number | null = null;
  const nextCopy = (): string | null => {
    if (copied.schedule === "off") return null;
    const at = new Date(copied.last.at);
    if (copied.schedule === "hourly") return new Date(Math.max(at.getTime() + 3_600_000, Date.now())).toISOString();
    const night = new Date(at);
    night.setHours(3, 0, 0, 0);
    if (night.getTime() <= at.getTime()) night.setDate(night.getDate() + 1);
    return new Date(Math.max(night.getTime(), Date.now())).toISOString();
  };
  const copiesReport = (): CopiesReport => {
    backupMark ??= log.length;
    copied.mark ??= log.length;
    const next = nextCopy();
    return {
      git: {
        schedule: copied.schedule,
        remote: copied.remote,
        push: copied.push && copied.remote !== null,
        publicKey: copied.key === null ? null : (DEMO_KEYS[copied.key % DEMO_KEYS.length] ?? null),
        hostKeys: copied.remote ? ["git.example.org · ED25519 · SHA256:PrzykladowyOdciskKluczaSerweraRepozytorium0abc"] : [],
        running: copied.running,
        last: copied.last,
        commit: copied.commit,
        commits: copied.commits,
        history: copied.history,
        unsent: copied.remote === null ? null : copied.unsent,
        sentAt: copied.sentAt,
        ...(next ? { next } : {}),
      },
      backups: [{ name: "Dysk w chmurze", at: backupAt, seq: 18_400 + backupMark, bytes: 812 * 1024 * 1024, attachments: 323, kept: 14, everyHours: 24, behind: log.length - backupMark }],
    };
  };
  const finishCopy = () => {
    const at = new Date().toISOString();
    // Każdy tekst zmieniony od poprzedniej kopii to (co najmniej) jeden wpis: tu po jednym.
    const touched = [...new Set(log.slice(copied.mark ?? log.length).flatMap((event) => (event.type.startsWith("work.") && "workId" in event.payload ? [event.payload.workId] : [])))];
    const changed = touched.length;
    const texts = Object.values(library.works).filter((work) => !work.trashed).length;
    const lines: string[] = [];
    const id = newId().replace(/[^0-9a-f]/gi, "").padEnd(12, "0").slice(0, 12).toLowerCase();
    const entries = (n: number) => `${n} ${n === 1 ? "wpis" : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? "wpisy" : "wpisów"}`;
    // Po odbudowie ostatnim wpisem jest ostatnia zmiana w bibliotece, także gdy od poprzedniej kopii nic nie przybyło.
    const latest = copied.rebuild ? Object.values(library.works).reduce<(typeof library.works)[string] | undefined>((best, work) => (!best || work.updatedAt > best.updatedAt ? work : best), undefined) : undefined;
    const newest = library.works[touched[touched.length - 1] ?? ""] ?? latest;
    const subject = newest ? `${newest.shelf} / ${[newest.date, newest.title].filter(Boolean).join(" ") || "bez tytułu"}: pisanie` : copied.commit.subject;
    const rebuilt = copied.rebuild;
    if (rebuilt) {
      // Historia od początku biblioteki: wpis na każdą wersję każdego tekstu.
      const versions = Object.values(library.works).reduce((sum, work) => sum + work.revisionCount, 0);
      copied.commits = versions;
      copied.unsent = versions;
      copied.history = "full";
      copied.rebuild = false;
      copied.commit = { id, at, subject };
      lines.push(`Historia repozytorium odbudowana od początku biblioteki: ${entries(versions)}.`);
    }
    lines.push(`W kopii jest ${texts} tekstów.`);
    if (changed > 0 && !rebuilt) {
      copied.commit = { id, at, subject };
      copied.commits += changed;
      copied.unsent += changed;
      lines.push(`Zapisano w historii repozytorium ${entries(changed)} (${id.slice(0, 7)}); ostatni: ${subject}.`);
    } else lines.push("Bez zmian od poprzedniej kopii: historia repozytorium nie dostała nowego wpisu.");
    if (copied.push && copied.remote !== null) {
      copied.unsent = 0;
      copied.sentAt = at;
      lines.push(rebuilt ? "Wysłano repozytorium na serwer z odbudowaną historią." : "Wysłano repozytorium na serwer (git push).");
    }
    copied.last = { at, ok: true, message: lines.join("\n") };
    copied.mark = log.length;
    copied.running = false;
  };

  return {
    demo: true,
    info: async () => {
      const providers = connectedProviders();
      return {
        user: "wersja pokazowa",
        ai: {
          available: providers.length > 0,
          model: AI_PROVIDER_META[providers[0] ?? "anthropic"].defaultModel,
          providers,
          channels: Object.fromEntries(providers.map((provider) => [provider, channelOf(provider)])),
          note: "Autor pisze po polsku: prozę, krótkie formy, szkice pomysłów i dziennik. Zdarzają mu się błędy ortograficzne i interpunkcyjne i chce je poprawiać.",
        },
        transcription: { available: true, engine: "przykładowe" },
      };
    },

    async aiProviders() {
      needServer();
      await delay(200);
      return providersReport();
    },
    async changeAiProvider(provider, change) {
      needServer();
      await delay(300);
      const state = linked[provider];
      if (typeof change.apiKey === "string") {
        const key = change.apiKey.trim();
        if (key.length < 8 || /\s/.test(key)) throw new BackendError("To nie wygląda na klucz API: ma być jednym wierszem bez odstępów.", 400);
        // Wersja pokazowa niczego nie wysyła i klucza nie trzyma: zostaje po nim końcówka, jak w odpowiedzi serwera.
        state.key = "app";
        state.hint = key.slice(-4);
      } else if (change.apiKey === null) {
        state.key = provider === "anthropic" ? "env" : null;
        delete state.hint;
      }
      if (change.prefer === null) delete state.prefer;
      else if (change.prefer) state.prefer = change.prefer;
      return providersReport();
    },
    async aiLogin(provider, step) {
      needServer();
      await delay(300);
      if (provider !== "openai") throw new BackendError("Tego logowania nie prowadzi się z aplikacji.", 400);
      const state = linked.openai;
      clearTimeout(loginTimer);
      const finish = () => {
        delete state.login;
        state.signedIn = true;
      };
      if ("callback" in step) finish();
      else {
        state.login = step.method === "code" ? { phase: "waiting", method: "code", url: "https://auth.openai.com/codex/device", code: "PRÓB-2026" } : { phase: "waiting", method: "browser", url: "https://auth.openai.com/oauth/authorize" };
        // Nikt tu się naprawdę nie loguje: po chwili wersja pokazowa udaje, że autor wpisał kod na stronie OpenAI.
        if (step.method === "code") loginTimer = setTimeout(finish, 6000);
      }
      return providersReport();
    },
    async cancelAiLogin() {
      clearTimeout(loginTimer);
      delete linked.openai.login;
      return providersReport();
    },
    async aiLogout(provider) {
      needServer();
      await delay(300);
      clearTimeout(loginTimer);
      linked[provider].signedIn = false;
      delete linked[provider].login;
      return providersReport();
    },
    snapshot: async () => ({ library, seq: log.length }),

    async postEvents(events) {
      needServer();
      await delay(120);
      const accepted: string[] = [];
      const rejected: { id: string; reason: string }[] = [];
      for (const event of events) {
        if (log.some((e) => e.id === event.id)) {
          accepted.push(event.id);
          continue;
        }
        const reason = validate(library, event, true);
        if (reason) {
          rejected.push({ id: event.id, reason });
          continue;
        }
        append(event);
        accepted.push(event.id);
        if (event.type === "capture.added" && event.payload.kind !== "text") {
          const { captureId, blobs, split } = event.payload;
          emit("capture.processing", { captureId });
          setTimeout(() => {
            transcribed(captureId, event.payload.kind === "photo");
            // Seria z prośbą o podział: druga połowa kartek udaje wpis z następnego dnia.
            if (split && blobs.length > 1) {
              const second = newId();
              emit("capture.added", { captureId: second, kind: "photo", text: "", blobs: blobs.slice(Math.ceil(blobs.length / 2)), from: captureId });
              transcribed(second, true, PRZEPISANE_DALEJ, 1);
            }
          }, 2500);
        }
      }
      return { accepted, rejected, seq: log.length };
    },

    connect(after, onMessage, onStatus) {
      const open = () =>
        queueMicrotask(() => {
          if (offline()) return onStatus("offline");
          // Także to, co „serwer” dopisał, gdy przeglądarka była bez sieci.
          const start = after();
          for (const event of log) if (event.seq > start) onMessage({ t: "event", event });
          listeners.add(onMessage);
          onStatus("online");
          onMessage({ t: "hello", seq: log.length });
        });
      const close = () => {
        listeners.delete(onMessage);
        onStatus("offline");
      };
      open();
      globalThis.addEventListener?.("online", open);
      globalThis.addEventListener?.("offline", close);
      return () => {
        listeners.delete(onMessage);
        globalThis.removeEventListener?.("online", open);
        globalThis.removeEventListener?.("offline", close);
      };
    },

    async revisions(workId) {
      needServer();
      const labels = new Map<string, string | null>();
      for (const e of log) if (e.type === "revision.labeled" && e.payload.workId === workId) labels.set(e.payload.revisionId, e.payload.label);
      const list: RevisionMeta[] = [];
      for (const e of log) {
        if ((e.type !== "work.created" && e.type !== "work.revised") || e.payload.workId !== workId) continue;
        const label = labels.get(e.payload.revisionId);
        list.push({
          id: e.payload.revisionId,
          seq: e.seq,
          at: e.at,
          device: e.device,
          origin: e.payload.origin,
          ...(e.payload.note ? { note: e.payload.note } : {}),
          ...(label ? { label } : {}),
          words: countWords(e.payload.text),
          chars: e.payload.text.length,
        });
      }
      return list.sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
    },

    async revisionText(workId, revisionId) {
      needServer();
      for (const e of log) {
        if ((e.type === "work.created" || e.type === "work.revised") && e.payload.workId === workId && e.payload.revisionId === revisionId) {
          return e.payload.text;
        }
      }
      throw new Error("Nie ma takiej wersji.");
    },

    // Serwer na niby: wersja pokazowa nie ma żadnego, więc pokazuje taki, jaki zwykle stoi za Skrybą.
    async serverStatus() {
      needServer();
      await delay(200);
      const providers = connectedProviders();
      return {
        version: __PROJECT__.version,
        startedAt: new Date(Date.now() - 9 * 24 * 3_600_000 - 5 * 3_600_000).toISOString(),
        runtime: "24.11.1",
        seq: 18_400 + log.length,
        devices: 1,
        auth: "cloudflare-access",
        hosts: [],
        dataDir: "/var/lib/skryba",
        account: "skryba",
        model: { id: AI_PROVIDER_META[providers[0] ?? "anthropic"].defaultModel, set: false },
        transcription: true,
      };
    },

    async copies() {
      needServer();
      await delay(200);
      return copiesReport();
    },
    async changeGitCopy(change) {
      needServer();
      await delay(250);
      if (copied.running) throw new BackendError("Kopia właśnie trwa. Zmień ustawienia, gdy się skończy.", 409);
      if (change.schedule) copied.schedule = change.schedule;
      if (change.remote !== undefined) {
        const address = (change.remote ?? "").trim();
        if (address === "") {
          copied.remote = null;
          copied.push = false;
        } else if (/^https?:\/\//i.test(address)) {
          throw new BackendError("Podaj adres SSH repozytorium, na przykład git@github.com:ty/kopia-skryby.git. Adres https wymagałby hasła, a serwer łączy się tylko kluczem.", 400);
        } else if (!/^(ssh:\/\/)?[a-z_][a-z0-9_.-]*@[a-z0-9][a-z0-9.-]*[:/][a-z0-9_.~/:-]+$/i.test(address)) {
          throw new BackendError("To nie wygląda na adres SSH repozytorium. Ma postać git@serwer:ścieżka/repozytorium.git albo ssh://git@serwer/ścieżka.", 400);
        } else {
          if (copied.remote !== address) copied.unsent = copied.commits;
          copied.remote = address;
        }
      }
      if (change.push !== undefined) {
        if (change.push && copied.remote === null) throw new BackendError("Najpierw podaj adres repozytorium, do którego kopia ma wychodzić.", 409);
        if (change.push && copied.key === null) throw new BackendError("Najpierw utwórz klucz i dodaj go w ustawieniach repozytorium.", 409);
        copied.push = change.push;
      }
      return copiesReport();
    },
    async runGitCopy(options) {
      needServer();
      if (copied.running) throw new BackendError("Kopia właśnie trwa.", 409);
      copied.running = true;
      copied.rebuild = options?.rebuild === true;
      setTimeout(finishCopy, 1800);
      await delay(150);
      return copiesReport();
    },
    async newGitCopyKey() {
      needServer();
      await delay(300);
      copied.key = (copied.key ?? -1) + 1;
      return copiesReport();
    },

    // Zmyślona biblioteka po kilku latach pisania: wersja pokazowa nie ma dysku, a bez liczb nie byłoby czego pokazać.
    // Zdarzeń i wersji przybywa razem z tym, co oglądający tu napisze.
    async storage() {
      needServer();
      await delay(250);
      const MB = 1024 * 1024;
      const revisions = log.filter((e) => e.type === "work.created" || e.type === "work.revised").length;
      return {
        log: { bytes: Math.round(86.4 * MB), events: 18_400 + log.length, revisions: 15_200 + revisions },
        attachments: [
          { kind: "photo", state: "waiting", files: 6, bytes: Math.round(14.2 * MB) },
          { kind: "photo", state: "filed", files: 212, bytes: 698 * MB },
          { kind: "photo", state: "discarded", files: 17, bytes: 36 * MB },
          { kind: "photo", state: "text", files: 48, bytes: 131 * MB },
          { kind: "photo", state: "loose", files: 3, bytes: Math.round(5.1 * MB) },
          { kind: "recording", state: "waiting", files: 2, bytes: Math.round(9.6 * MB) },
          { kind: "recording", state: "filed", files: 31, bytes: 284 * MB },
          { kind: "recording", state: "discarded", files: 4, bytes: 22 * MB },
        ],
        files: { missing: 0, stray: { files: 0, bytes: 0 } },
        disk: { free: Math.round(21.4 * 1024 * MB), total: 40 * 1024 * MB },
      };
    },

    async uploadBlob(blob, name) {
      const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      blobs.set(sha, URL.createObjectURL(blob));
      return { sha, mime: blob.type, size: blob.size, name };
    },
    blobUrl: (sha) => {
      // Zdjęcie przykładowej kartki powstaje dopiero, gdy ktoś chce je zobaczyć.
      const sheet = SHEETS[sha];
      if (sheet && !blobs.has(sha)) {
        const image = sheetImage(sheet.lines, sheet.blot);
        // Adres `blob:` da się otworzyć w nowej karcie, adresu `data:` przeglądarka tam nie wpuści. Gdzie takiego
        // adresu nie ma albo nie da się go zrobić (jsdom), kartka idzie wprost w adresie.
        let address = `data:${SHEET.mime},${encodeURIComponent(image)}`;
        try {
          if (typeof URL.createObjectURL === "function") address = URL.createObjectURL(new Blob([image], { type: SHEET.mime }));
        } catch {
          // zostaje adres `data:`
        }
        blobs.set(sha, address);
      }
      if (sha === COVER.sha && !blobs.has(sha)) {
        const image = coverImage();
        if (image) blobs.set(sha, image);
      }
      // Rysunki wstawione do przykładowych tekstów też.
      if (!blobs.has(sha)) {
        const image = demoImage(sha);
        if (image) blobs.set(sha, pictureUrl(image));
      }
      return blobs.get(sha) ?? "";
    },
    async processCapture(captureId) {
      emit("capture.processing", { captureId });
      setTimeout(() => transcribed(captureId, entryOf(library.captures, captureId)?.kind === "photo"), 2000);
    },

    async proofread(workId, text) {
      needServer();
      await delay(1400);
      needServer();
      used("korekta");
      stumble(workId, "proofread");
      const inBook = entryOf(library.works, workId)?.shelf === BOOK;
      const suggestions = (inBook ? BOOK_TYPOS : TYPOS).filter((s) => text.includes(s.original));
      return {
        suggestions,
        summary:
          suggestions.length > 0
            ? inBook
              ? "Jedna rzecz do rozważenia; reszta rozdziału jest czysta. To przykładowa odpowiedź wersji pokazowej."
              : "Powtarzają się dwie rzeczy: brak przecinka przed „że” i „które” oraz pisownia łączna wyrażeń, które piszemy rozdzielnie."
            : inBook
              ? "Nie znalazłem błędów. To przykładowa odpowiedź wersji pokazowej; prawdziwy Claude sprawdzi każdy tekst."
              : "W wersji pokazowej korekta zna tylko błędy z opowiadania „Latarnik”. Prawdziwy Claude sprawdzi każdy tekst.",
      };
    },

    async define(word) {
      await delay(900);
      used("słownik");
      return {
        lemma: word.toLowerCase(),
        partOfSpeech: "przykład",
        definitions: [
          "To przykładowa odpowiedź wersji pokazowej. W prawdziwej aplikacji Claude podaje znaczenia słowa, zaczynając od tego, które pasuje do Twojego zdania.",
        ],
        synonyms: ["przykład", "wzór", "próbka"],
        examples: ["W prawdziwej aplikacji znajdziesz tu jedno–dwa zdania z użyciem słowa."],
        spellingNote: "",
        fitsContext: "Tutaj Claude ocenia, czy słowo pasuje do zdania, w którym je zaznaczono.",
      };
    },

    async coherence(workId, text, _focus, _withShelf, preceding) {
      needServer();
      await delay(1800);
      needServer();
      used("spójność");
      stumble(workId, "coherence");
      // Rozdział książki oceniany w serii: jak prawdziwy serwer, odpowiedź mówi, co poszło jako tło.
      const book = preceding ? precedingChapters(library, workId) : null;
      if (book) {
        const found = BOOK_FINDINGS.filter((entry) => text.includes(entry.when)).map((entry) => entry.finding);
        return {
          summary:
            found.length > 0
              ? "Rozdział trzyma się poprzednich poza jednym miejscem. To przykładowa odpowiedź wersji pokazowej."
              : "Rozdział zgadza się z tym, co stoi przed nim. To przykładowa odpowiedź wersji pokazowej.",
          findings: found,
          context: summarizeContext(book),
        };
      }
      const findings = [];
      if (text.includes("sto dwadzieścia trzy") && text.includes("sto dwudziestym stopniu")) {
        findings.push({
          quote: "usiadł na ostatnim, sto dwudziestym stopniu",
          severity: "sprzeczność" as const,
          issue: "Wcześniej schody mają sto dwadzieścia trzy stopnie, a tutaj ostatni jest sto dwudziesty.",
          suggestion: "Ujednolić liczbę stopni albo pokazać, że latarnik się pomylił — wtedy pomyłka może coś znaczyć.",
        });
      }
      if (text.includes("Byłam tu wczoraj")) {
        findings.push({
          quote: "Byłam tu wczoraj. I jutro też będę.",
          severity: "niejasność" as const,
          issue: "Nie wiadomo, czy latarnik widzi dziewczynkę pierwszy raz. „Tym razem nie zapyta” sugeruje, że nie, ale wcześniej nic na to nie wskazuje.",
          suggestion: "Jedno zdanie wcześniej, które zdradzi, że to się już zdarzało, przygotuje zakończenie.",
        });
      }
      return {
        summary:
          findings.length > 0
            ? "Scena trzyma nastrój i ma mocne zakończenie. Dwie rzeczy mogą zatrzymać czytelnika."
            : "To przykładowa odpowiedź wersji pokazowej; uwagi są przygotowane dla opowiadania „Latarnik”.",
        findings,
      };
    },

    async ask(_workId, text, _question, history = []) {
      await delay(1200);
      used("pytanie");
      const earlier = history.length;
      // Rozmowa przygotowana dla opowiadania „Latarnik”: pierwsza odpowiedź i jedno dopytanie.
      const prepared = text.includes("Latarnik z Rozewia") ? ASK_LATARNIK[earlier] : undefined;
      if (prepared) return { answer: `${prepared}\n\n${ASK_NOTE}`, earlier };
      return {
        answer:
          earlier === 0
            ? "To przykładowa odpowiedź wersji pokazowej. W prawdziwej aplikacji Claude odpowiada na pytanie o Twój tekst, cytując jego fragmenty."
            : `To przykładowa odpowiedź na dopytanie. W prawdziwej aplikacji Claude dostaje razem z nim obecny tekst i wcześniejszą część tej rozmowy (tutaj: ${earlier === 1 ? "jedno pytanie z odpowiedzią" : `pytania z odpowiedziami: ${earlier}`}), więc można pytać krótko, na przykład „a w drugim akapicie?”.`,
        earlier,
      };
    },

    // Porządkuje to ten sam kod co na serwerze: etykiety biblioteki w jej pisowni, bez tych, które tekst już ma.
    async describe(workId, text) {
      await delay(1200);
      used("opis");
      const work = entryOf(library.works, workId);
      const known = knownTags(Object.values(library.works));
      const own = work?.tags ?? [];
      if (text.includes("Latarnik z Rozewia")) return cleanProposal(DESCRIBE_LATARNIK, known, own);
      if (text.includes("Kantor otwierano o siódmej")) return cleanProposal(DESCRIBE_KURS, known, own);
      // Tytuł z pierwszych słów tekstu i dwie najczęstsze etykiety biblioteki, których ten tekst nie ma.
      const opening = (text.split(/[.!?…\n]/).find((sentence) => sentence.trim()) ?? "").trim().split(/\s+/).slice(0, 5).join(" ");
      const proposal = cleanProposal({ title: opening, synopsis: DESCRIBE_SYNOPSIS, tags: known }, known, own);
      return { ...proposal, tags: proposal.tags.slice(0, 2) };
    },

    // Fragmenty dobiera ten sam kod co na serwerze; zmyślona jest tylko odpowiedź.
    async askLibrary(question, shelves, history = []) {
      await delay(1500);
      const index = new SearchIndex();
      index.sync(library);
      const earlier = history.length;
      // Jak na serwerze: przy dopytaniu wracają też fragmenty spod miejsc, na które wskazała poprzednia odpowiedź.
      const passages = findPassages(index, library, [question], { shelves, limit: 4, carry: history.at(-1)?.sources ?? [] });
      used("biblioteka");
      if (passages.length === 0) {
        return { answer: "W bibliotece nie ma fragmentów, które pasowałyby do tego pytania. Spróbuj użyć słów, które mogły paść w tekście.", sources: [], queries: [], earlier };
      }
      return {
        answer:
          earlier === 0
            ? "To przykładowa odpowiedź wersji pokazowej. W prawdziwej aplikacji Claude sam dobiera słowa do szukania, czyta znalezione fragmenty i odpowiada na ich podstawie, wskazując teksty. Poniżej są fragmenty, które znalazła tutaj wyszukiwarka."
            : "To przykładowa odpowiedź na dopytanie. W prawdziwej aplikacji Claude dostaje wtedy także wcześniejsze pytania i odpowiedzi z tej rozmowy, na nowo dobiera słowa do szukania i odpowiada z tego, co znalazła wyszukiwarka.\n\nPoniżej są fragmenty, na które wskazała poprzednia odpowiedź, i te, które wyszukiwarka znalazła do nowego pytania.",
        earlier,
        sources: passages.map((passage) => {
          const quote = (passage.text.split(/(?<=[.!?…])\s+|\n+/).find((sentence) => sentence.trim().length > 20) ?? "").trim().slice(0, 200);
          const offset = quote ? passage.text.indexOf(quote) : -1;
          return { workId: passage.workId, title: passage.title, shelf: passage.shelf, date: passage.date, quote: offset < 0 ? "" : quote, at: passage.from + Math.max(0, offset) };
        }),
        queries: [],
      };
    },
  };
}
