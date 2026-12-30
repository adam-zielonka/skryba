import type { BackupStatus, GitCopySchedule, GitCopyStatus } from "@skryba/core";
import { formatBytes } from "./bytes.ts";
import { plural, pluralForm } from "./history.ts";
import { momentLabel } from "./limits.ts";

/**
 * Stan kopii biblioteki słowami dla autora. Serwer podaje fakty (`CopiesReport`): kiedy powstała kopia, czy się
 * udała, ile wpisów czeka na wysłanie. Tu powstają z nich zdania Ustawień, liczone w czasie urządzenia.
 */

export const SCHEDULE_LABEL: Record<GitCopySchedule, string> = { off: "Tylko na żądanie", hourly: "Co godzinę", daily: "Raz na dobę, nocą" };

const HOUR_MS = 3_600_000;
const count = new Intl.NumberFormat("pl-PL");

/** `ok`: jest i świeża; `late`: dawno nie powstała; `failed`: ostatnia próba się nie udała; `none`: nie ma żadnej udanej. */
export type BackupLevel = "ok" | "late" | "failed" | "none";

/**
 * W jakim stanie jest kopia zapasowa. Nieudana próba liczy się tylko, gdy jest nowsza niż ostatnia udana kopia:
 * po niej program zrobił już dobrą. Spóźniona to taka, której nie ma od dwóch okresów, w których miała powstać
 * (jedna opuszczona noc to jeszcze nie alarm, a zegar kopii bywa przesunięty o kilkanaście minut).
 */
export function backupLevel(backup: BackupStatus, now: Date): BackupLevel {
  const at = backup.at ? Date.parse(backup.at) : null;
  if (backup.failed && (at === null || Date.parse(backup.failed.at) > at)) return "failed";
  if (at === null) return "none";
  if (backup.everyHours && now.getTime() - at > 2 * backup.everyHours * HOUR_MS) return "late";
  return "ok";
}

export const BACKUP_LEVEL_LABEL: Record<BackupLevel, string> = { ok: "Aktualna", late: "Spóźniona", failed: "Nieudana", none: "Brak kopii" };

/** Odstęp słowami: „co godzinę”, „co 6 godzin”, „co dobę”, „co 2 dni”. */
function everyLabel(hours: number): string {
  if (hours === 24) return "co dobę";
  if (hours % 24 === 0) return `co ${plural(hours / 24, "dzień", "dni", "dni")}`;
  if (hours === 1) return "co godzinę";
  return `co ${plural(Math.round(hours), "godzinę", "godziny", "godzin")}`;
}

/** Co wiadomo o udanej kopii zapasowej: kiedy powstała, ile zajmuje i ile zmian w bibliotece jest od niej nowszych. */
export function backupSummary(backup: BackupStatus, now: Date): string {
  if (!backup.at) return "Serwer nie zna żadnej udanej kopii z tego miejsca.";
  const parts = [`Ostatnia udana: ${momentLabel(backup.at, now)}.`];
  const size = [backup.bytes !== undefined ? formatBytes(backup.bytes) : "", backup.attachments !== undefined ? plural(backup.attachments, "załącznik", "załączniki", "załączników") : ""].filter(Boolean);
  if (size.length > 0) parts.push(`${size.join(", ")}.`);
  if (backup.behind === 0) parts.push("Ma wszystko, co jest dziś w dzienniku zdarzeń.");
  else if (backup.behind !== undefined) {
    parts.push(`Od tej kopii w dzienniku ${pluralForm(backup.behind, "przybyło", "przybyły", "przybyło")} ${count.format(backup.behind)} ${pluralForm(backup.behind, "zdarzenie", "zdarzenia", "zdarzeń")}.`);
  }
  if (backup.kept) parts.push(`Program trzyma ${plural(backup.kept, "ostatnią kopię", "ostatnie kopie", "ostatnich kopii")}.`);
  return parts.join(" ");
}

/** Co jest nie tak z kopią zapasową; puste, gdy nic. */
export function backupWarning(backup: BackupStatus, now: Date): string {
  const level = backupLevel(backup, now);
  if (level === "failed" && backup.failed) {
    const reason = backup.failed.reason ? `: ${backup.failed.reason.replace(/[.\s]+$/, "")}` : "";
    return `Ostatnia próba, ${momentLabel(backup.failed.at, now)}, się nie udała${reason}.`;
  }
  if (level === "late" && backup.everyHours) return `Kopia się spóźnia: miała powstawać ${everyLabel(backup.everyHours)}.`;
  return "";
}

/**
 * Opis wpisu bez stałego początku: z „Kopia biblioteki Skryby z 2026-11-03: 3 zmienione pliki” zostaje liczba plików.
 * Wpis jednej wersji tekstu („Teczka / Latarnia: pisanie”) nie ma takiego początku i zostaje cały.
 */
export const copySubject = (subject: string): string => subject.replace(/^Kopia biblioteki Skryby z \d{4}-\d\d-\d\d: /, "");

/** Co wiadomo o ostatniej kopii w repozytorium. */
export function gitCopySummary(status: GitCopyStatus, now: Date): string {
  if (!status.commit) return "Jeszcze żadnej. Pierwsza zapisze wszystkie teksty.";
  const parts = [`Ostatni wpis: ${momentLabel(status.commit.at, now)}, ${copySubject(status.commit.subject)}.`, `W historii repozytorium ${pluralForm(status.commits, "jest", "są", "jest")} ${plural(status.commits, "wpis", "wpisy", "wpisów")}${status.history === "full" ? ", od początku biblioteki" : ""}.`];
  // Kopia, która nie znalazła zmian, nie zostawia wpisu: bez tego zdania wyglądałaby, jakby jej nie było.
  if (status.last?.ok && Date.parse(status.last.at) - Date.parse(status.commit.at) > 60_000) parts.push(`Sprawdzona ${momentLabel(status.last.at, now)}: bez zmian.`);
  return parts.join(" ");
}

/** Co się dzieje z wysyłką poza serwer. */
export function gitPushSummary(status: GitCopyStatus, now: Date): string {
  if (status.remote === null) return "Bez adresu repozytorium kopia zostaje na tym serwerze, obok biblioteki: awaria jego dysku zabrałaby obie.";
  if (!status.push) return "Wysyłka jest wyłączona: kopia zostaje na tym serwerze, obok biblioteki.";
  if (!status.commit) return "Pierwsza kopia wyjdzie razem z pierwszym wpisem.";
  if (status.unsent) return `${plural(status.unsent, "wpis czeka", "wpisy czekają", "wpisów czeka")} na wysłanie; ${pluralForm(status.unsent, "wyjdzie", "wyjdą", "wyjdzie")} przy następnej kopii.`;
  return `Wszystko wysłane${status.sentAt ? `, ostatnio ${momentLabel(status.sentAt, now)}` : ""}.`;
}

/** Jak długo serwer działa: „niecałą godzinę”, „5 godzin”, „9 dni”. */
export function uptimeLabel(startedAt: string, now: Date): string {
  const hours = Math.floor((now.getTime() - Date.parse(startedAt)) / HOUR_MS);
  if (!Number.isFinite(hours) || hours < 1) return "niecałą godzinę";
  if (hours < 48) return plural(hours, "godzinę", "godziny", "godzin");
  return plural(Math.floor(hours / 24), "dzień", "dni", "dni");
}
