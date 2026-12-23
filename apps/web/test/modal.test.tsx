import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { Modal } from "../src/components/ui.tsx";
import { isBusy } from "../src/lib/busy.ts";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">Inny przycisk</button>
      <button type="button" onClick={() => setOpen(true)}>
        Otwórz okno
      </button>
      {open && (
        <Modal title="Okno próbne" onClose={() => setOpen(false)}>
          <input aria-label="Pole w oknie" />
        </Modal>
      )}
      <div data-notice>
        <button type="button">Działanie z komunikatu</button>
      </div>
    </>
  );
}

const tick = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

test("okno po zamknięciu oddaje fokus przyciskowi, który je otworzył", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Harness />));
  const opener = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Otwórz okno")) as HTMLButtonElement;

  opener.focus();
  await act(async () => opener.click());
  await tick();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.activeElement).not.toBe(opener);

  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await tick();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("okno zamknięte, gdy nad widokiem zostało rozwinięte menu, oddaje fokus menu, a nie przyciskowi pod nim", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Harness />));
  const opener = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Otwórz okno")) as HTMLButtonElement;
  opener.focus();
  await act(async () => opener.click());
  await tick();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();

  // menu rozwinięte, kiedy okno było otwarte, zostaje na ekranie po jego zamknięciu
  const layer = document.createElement("div");
  layer.setAttribute("role", "menu");
  layer.setAttribute("data-state", "open");
  layer.tabIndex = -1;
  document.body.append(layer);
  try {
    await act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(layer);
  } finally {
    layer.remove();
  }
});

test("naciśnięcie komunikatu nie zamyka okna ani tego, co autor w nim wpisał; naciśnięcie obok — zamyka", async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Harness />));
  const button = (label: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(label)) as HTMLButtonElement;
  expect(isBusy()).toBe(false);
  await act(async () => button("Otwórz okno").click());
  await tick();
  // otwarte okno to coś w toku: aplikacja nie przeładuje się pod nim sama
  expect(isBusy()).toBe(true);
  const press = (target: Element) =>
    act(async () => {
      target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      if (target instanceof HTMLElement) target.focus();
      target.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
      // okno rozstrzyga naciśnięcie obok dopiero przy kliknięciu, które po nim następuje
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });

  await press(button("Działanie z komunikatu"));
  await tick();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="Pole w oknie"]')).not.toBeNull();

  await press(button("Inny przycisk"));
  await tick();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(isBusy()).toBe(false);
});
