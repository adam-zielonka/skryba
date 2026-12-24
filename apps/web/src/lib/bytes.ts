const UNITS = ["B", "kB", "MB", "GB", "TB"] as const;
const whole = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 0 });
const tenths = new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Wielkość pliku albo bazy po polsku: „512 B”, „1,5 kB”, „340 MB”, „2,1 GB”. Jednostki rosną co 1024, jak
 * w komunikatach o nagraniach i w narzędziach serwera (`du -h`). Między liczbą a jednostką stoi twarda spacja,
 * żeby wiersz na wąskim ekranie ich nie rozdzielił.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1) return "0\u00a0B";
  let value = bytes;
  let unit = 0;
  for (;;) {
    while (value >= 1024 && unit < UNITS.length - 1) {
      value /= 1024;
      unit += 1;
    }
    // Bajty są całe; mała liczba większej jednostki dostaje jedno miejsce po przecinku, a gigabajty także dalej,
    // bo tam jedna dziesiąta to już sto megabajtów.
    const fine = unit > 0 && (value < 10 || (unit >= 3 && value < 100));
    const rounded = fine ? Math.round(value * 10) / 10 : Math.round(value);
    // 1023,97 kB zaokrągla się do 1024 kB, a to już megabajt.
    if (rounded >= 1024 && unit < UNITS.length - 1) {
      value = rounded;
      continue;
    }
    const digits = fine && rounded < (unit >= 3 ? 100 : 10) ? tenths.format(rounded) : whole.format(rounded);
    return `${digits}\u00a0${UNITS[unit]}`;
  }
}
