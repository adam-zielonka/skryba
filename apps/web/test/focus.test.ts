import { afterEach, expect, test } from "vitest";
import { returnFocus } from "../src/lib/focus.ts";

afterEach(() => {
  document.body.replaceChildren();
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  visit("#/");
});

/** Zmiana adresu razem ze zdarzeniem, po którym aplikacja zmienia widok. */
function visit(hash: string): void {
  location.hash = hash;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Otwarte okno z fokusem w swoim polu, jak po otwarciu skrótem. */
function openWindow(role = "dialog"): { frame: HTMLElement; field: HTMLInputElement } {
  const frame = add("div", document.body, { role, "data-state": "open", tabindex: "-1" });
  const field = add("input", frame);
  field.focus();
  return { frame, field };
}

/** Rozwinięte menu albo lista wyboru: Radix daje fokus samej warstwie, nie przyciskowi, który ją otworzył. */
function openLayer(role: "menu" | "listbox"): HTMLElement {
  const layer = add("div", document.body, { role, "data-state": "open", tabindex: "-1" });
  layer.focus();
  return layer;
}

/** Zdarzenie, jakie okno wysyła przy zamknięciu: `preventDefault` znaczy „fokus już oddany”. */
const closing = () => new Event("zamknięcie", { cancelable: true });

/** Okno otwarte i zamknięte bez niczego więcej; odpowiada, czy oddało komuś fokus. */
function openAndClose(): boolean {
  const passing = openWindow();
  passing.frame.remove();
  expect(document.activeElement).toBe(document.body);
  const event = closing();
  returnFocus(event);
  return event.defaultPrevented;
}

function add<K extends keyof HTMLElementTagNameMap>(tag: K, parent: ParentNode = document.body, attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  parent.append(element);
  return element;
}

test("fokus wraca do miejsca, z którego przeszedł prosto do okna", () => {
  const place = add("button");
  place.focus();
  for (const role of ["dialog", "alertdialog"]) {
    const passing = openWindow(role);
    expect(document.activeElement).toBe(passing.field);
    passing.frame.remove();
    expect(document.activeElement).toBe(document.body);
    const event = closing();
    returnFocus(event);
    expect(document.activeElement, role).toBe(place);
    expect(event.defaultPrevented, role).toBe(true);
  }
  // nowe miejsce poza oknem zastępuje poprzednie
  const next = add("input");
  next.focus();
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(next);
});

test("miejsce, z którego autor sam wyszedł, nie jest już miejscem powrotu", () => {
  const place = add("div", document.body, { tabindex: "0" });
  place.focus();
  // naciśnięcie czegoś, co fokusu nie bierze (w Safari także zwykłego przycisku): tekst traci fokus, zanim okno się otworzy
  place.blur();
  expect(openAndClose()).toBe(false);
  expect(document.activeElement).toBe(document.body);

  // ruch fokusu między polami okna otwartego ze strony niczego nie zmienia: do tekstu autor nie wrócił
  const form = openWindow();
  const second = add("input", form.frame);
  second.focus();
  form.field.focus();
  form.frame.remove();
  const after = closing();
  returnFocus(after);
  expect(document.activeElement).toBe(document.body);
  expect(after.defaultPrevented).toBe(false);

  // autor wraca do miejsca: znów jest jego
  place.focus();
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(place);

  // i zostaje jego także wtedy, gdy przebudowa widoku zabrała mu fokus bez słowa: autor nigdzie nie wyszedł
  place.blur();
  place.focus();
  document.body.append(place);
  expect(document.activeElement).toBe(document.body);
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(place);

  // przejście w inne miejsce widoku, które potem znika, nie przywraca poprzedniego
  const other = add("button");
  other.focus();
  const passing = openWindow();
  other.remove();
  passing.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(document.body);
  expect(event.defaultPrevented).toBe(false);
});

test("fokus nie wraca pod rozwinięte menu ani listę wyboru", () => {
  for (const role of ["menu", "listbox"] as const) {
    const place = add("div", document.body, { tabindex: "0" });
    place.focus();
    // menu rozwinięte wskaźnikiem: fokus idzie z tekstu prosto do menu, przycisk go nie dostaje
    const layer = openLayer(role);
    expect(document.activeElement).toBe(layer);
    // nad menu otwiera się i zamyka okno (szybkie przejście)
    expect(openAndClose(), role).toBe(true);
    expect(document.activeElement, role).toBe(layer);

    // autor przeszedł strzałką na pozycję: po następnym oknie wraca na nią, nie na początek menu
    const item = add("div", layer, { tabindex: "-1" });
    item.focus();
    expect(openAndClose(), role).toBe(true);
    expect(document.activeElement, role).toBe(item);

    // menu znika samo, a fokus zostaje na stronie: następne okno nie zaprowadzi autora z powrotem do tekstu
    layer.remove();
    expect(document.activeElement).toBe(document.body);
    expect(openAndClose(), role).toBe(false);
    expect(document.activeElement, role).toBe(document.body);
    place.remove();
  }
});

test("menu zamknięte zwyczajnie oddaje fokus przyciskowi i to on jest miejscem powrotu", () => {
  const trigger = add("button");
  trigger.focus();
  const layer = openLayer("menu");
  // Radix po zamknięciu menu sam wraca do przycisku
  layer.remove();
  trigger.focus();
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(trigger);
});

test("lista bez znacznika stanu i zamykające się menu nie są otwartą warstwą", () => {
  const place = add("button");
  place.focus();
  const lower = openWindow();
  // wyniki szybkiego przejścia to lista wyboru bez stanu; menu z animacją wyjścia stoi jeszcze chwilę w dokumencie
  add("div", lower.frame, { role: "listbox", tabindex: "-1" });
  add("div", document.body, { role: "listbox", tabindex: "-1" });
  add("div", document.body, { role: "menu", "data-state": "closed", tabindex: "-1" });
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(lower.field);
});

test("okno bez znacznika stanu liczy się jak otwarte: fokus nie wraca pod nie", () => {
  const place = add("button");
  place.focus();
  // okno zbudowane inaczej niż przez Radiksa nie mówi, czy jest otwarte: lepiej nie oddać fokusu, niż oddać go pod okno
  const bare = add("div", document.body, { role: "dialog", tabindex: "-1" });
  const field = add("input", bare);
  field.focus();
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(field);
});

test("fokus, który ma już nowe miejsce, zostaje tam, gdzie jest", () => {
  const place = add("button");
  place.focus();
  // drugie okno otworzyło się, zanim pierwsze skończyło się zamykać
  const second = add("div", document.body, { role: "dialog" });
  const field = add("input", second);
  field.focus();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(field);
  expect(event.defaultPrevented).toBe(false);
});

test("miejsce, które zniknęło razem z widokiem, nie jest już miejscem powrotu", () => {
  const place = add("button");
  place.focus();
  const window = add("div", document.body, { role: "dialog" });
  add("input", window).focus();
  place.remove();
  window.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(document.body);
  expect(event.defaultPrevented).toBe(false);
});

test("gdy pod zamkniętym oknem zostaje inne, fokus wraca do niego, a nie do widoku pod spodem", () => {
  const place = add("button");
  place.focus();
  const lower = openWindow();
  // nad pierwszym oknem otwiera się drugie (szybkie przejście nad wyszukiwaniem albo nad nowym zapiskiem)
  const upper = openWindow();
  upper.frame.remove();
  expect(document.activeElement).toBe(document.body);
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(lower.field);
  expect(event.defaultPrevented).toBe(true);

  // miejsce w oknie zniknęło: fokus bierze samo okno, nigdy widok pod nim
  const again = openWindow();
  lower.field.remove();
  again.frame.remove();
  const second = closing();
  returnFocus(second);
  expect(document.activeElement).toBe(lower.frame);
  expect(second.defaultPrevented).toBe(true);

  // pole, które React przeniósł poza okno, też nie jest już miejscem w oknie
  const moved = add("input", lower.frame);
  moved.focus();
  const third = openWindow();
  document.body.prepend(moved);
  third.frame.remove();
  expect(document.activeElement).toBe(document.body);
  returnFocus(closing());
  expect(document.activeElement).toBe(lower.frame);

  // okno, które samo właśnie się zamyka, niczego nie zatrzymuje: pod nim jest już tylko widok
  lower.frame.setAttribute("data-state", "closed");
  lower.frame.blur();
  expect(document.activeElement).toBe(document.body);
  const last = closing();
  returnFocus(last);
  expect(document.activeElement).toBe(place);
  expect(last.defaultPrevented).toBe(true);
});

test("z kilku otwartych okien fokus bierze to na wierzchu, także pytanie o potwierdzenie", () => {
  const place = add("button");
  place.focus();
  const lower = openWindow();
  const question = openWindow("alertdialog");
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(question.field);

  // pytanie znika: zostaje okno pod nim
  question.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(lower.field);
  expect(event.defaultPrevented).toBe(true);

  // lista wyboru rozwinięta w oknie leży nad nim
  const list = openLayer("listbox");
  expect(openAndClose()).toBe(true);
  expect(document.activeElement).toBe(list);
});

test("niewidoczny strażnik fokusu na brzegu strony nie jest miejscem autora", () => {
  const place = add("button");
  place.focus();
  const passing = openWindow();
  // Radix stawia strażników, dopóki okno jest otwarte; fokus bywa na nich przez chwilę i wraca do okna
  const guard = add("span", document.body, { "data-radix-focus-guard": "", tabindex: "0" });
  guard.focus();
  expect(document.activeElement).toBe(guard);
  passing.field.focus();
  guard.remove();
  passing.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(place);
  expect(event.defaultPrevented).toBe(true);
});

test("miejsce jest ważne tylko w widoku, w którym autor je zostawił", () => {
  visit("#/z/Sennik");
  const place = add("a", document.body, { href: "#/" });
  place.focus();
  // szybkie przejście zaprowadziło autora do tekstu: odnośnik z poprzedniego widoku nie jest już miejscem powrotu
  const palette = openWindow();
  visit("#/w/abc");
  palette.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(document.body);
  expect(event.defaultPrevented).toBe(false);

  // inny tekst to inny widok, także gdy przycisk z belki edytora przetrwał zmianę; tak samo inny zbiór
  for (const [from, to] of [
    ["#/w/abc", "#/w/def"],
    ["#/z/Sennik", "#/z/Listy"],
  ] as const) {
    visit(from);
    const tool = add("button");
    tool.focus();
    const again = openWindow();
    visit(to);
    again.frame.remove();
    const second = closing();
    returnFocus(second);
    expect(document.activeElement, to).toBe(document.body);
    expect(second.defaultPrevented, to).toBe(false);
  }
});

test("po odmowie fokus zostaje na stronie także przy następnym oknie", () => {
  visit("#/z/Sennik");
  const place = add("a", document.body, { href: "#/" });
  place.focus();
  const palette = openWindow();
  visit("#/w/abc");
  palette.frame.remove();
  returnFocus(closing());
  expect(document.activeElement).toBe(document.body);

  // autor wraca do zbioru i otwiera okno ze strony, nie z dawnego odnośnika: zamknięcie przywraca to, co było
  visit("#/z/Sennik");
  expect(openAndClose()).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

test("odnośnik, który został z fokusem przy zmianie widoku, jest miejscem w nowym widoku", () => {
  visit("#/z/Sennik");
  // pasek boczny stoi w obu widokach; fokus trafia na odnośnik, zanim adres się zmieni
  const link = add("a", document.body, { href: "#/dziennik" });
  link.focus();
  visit("#/dziennik");
  const palette = openWindow();
  palette.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(link);
  expect(event.defaultPrevented).toBe(true);
});

test("adres okna nad widokiem i zapytanie w adresie tekstu nie zmieniają widoku", () => {
  visit("#/w/abc");
  const place = add("div", document.body, { tabindex: "0" });
  place.focus();
  // wyszukiwanie otwarte nad tekstem ma własny adres; wynik prowadzi do tego samego tekstu
  visit("#/szukaj/burza");
  const search = openWindow();
  visit("#/w/abc?szukaj=burza&m=12");
  search.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(place);
  expect(event.defaultPrevented).toBe(true);
});

test("miejsce zajęte, gdy adres wskazuje okno, należy do widoku pod tym oknem", () => {
  visit("#/w/abc");
  // adres ustawień albo wyszukiwania stoi w pasku, a autor naciska coś w widoku pod spodem (komunikat u dołu ekranu)
  visit("#/ustawienia");
  const place = add("button");
  place.focus();
  const passing = openWindow();
  visit("#/w/abc");
  passing.frame.remove();
  const event = closing();
  returnFocus(event);
  expect(document.activeElement).toBe(place);
  expect(event.defaultPrevented).toBe(true);
});

test("zasłonięte miejsce nie dostaje fokusu", () => {
  const place = add("div", document.body, { tabindex: "0" });
  const inside = add("span", place);
  const panel = add("aside");
  const backdrop = add("div", document.body, { "data-state": "closed" });
  const fading = add("div", backdrop);
  const box = (left: number, top: number, right: number, bottom: number) => () =>
    ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) }) satisfies DOMRect;
  const asked: [number, number][] = [];
  let above: Element[] = [];
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: (x: number, y: number) => {
      asked.push([x, y]);
      return above;
    },
  });
  /** Autor jest w miejscu, okno otwiera się i zamyka: czy fokus wrócił? */
  const returns = () => {
    place.focus();
    const back = openAndClose();
    expect(document.activeElement).toBe(back ? place : document.body);
    return back;
  };

  // tekst wystaje poza lewy brzeg ekranu: liczy się środek tego, co widać
  place.getBoundingClientRect = box(-100, 100, 300, 200);
  above = [panel, place, document.body, document.documentElement];
  expect(returns()).toBe(false);
  expect(asked.at(-1)).toEqual([150, 150]);
  // tak samo przy prawym i dolnym brzegu oraz przy górnym
  place.getBoundingClientRect = box(window.innerWidth - 100, window.innerHeight - 60, window.innerWidth + 300, window.innerHeight + 400);
  expect(returns()).toBe(false);
  expect(asked.at(-1)).toEqual([window.innerWidth - 50, window.innerHeight - 30]);
  place.getBoundingClientRect = box(100, -300, 300, 100);
  expect(returns()).toBe(false);
  expect(asked.at(-1)).toEqual([200, 50]);

  // na wierzchu samo miejsce albo jego wnętrze: nic go nie zasłania
  above = [place, document.body, document.documentElement];
  expect(returns()).toBe(true);
  above = [inside, place, document.body, document.documentElement];
  expect(returns()).toBe(true);
  // znikające tło zamykanego okna jeszcze stoi w dokumencie, ale niczego już nie zasłania
  above = [fading, backdrop, place, document.body, document.documentElement];
  expect(returns()).toBe(true);
  // miejsce, które nie łapie wskaźnika, pokazuje pod punktem tylko swoich przodków
  above = [document.body, document.documentElement];
  expect(returns()).toBe(true);
  above = [];
  expect(returns()).toBe(true);

  // miejsce przewinięte poza ekran: nie ma czego sprawdzać
  place.getBoundingClientRect = box(100, window.innerHeight + 50, 300, window.innerHeight + 150);
  above = [panel];
  const before = asked.length;
  expect(returns()).toBe(true);
  expect(asked.length).toBe(before);
});
