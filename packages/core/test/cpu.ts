/**
 * Czas procesora zużyty przez działanie, w milisekundach. Testy, które pilnują, żeby czytanie długiego
 * albo dziwnego tekstu było liniowe, mierzą nim, a nie zegarem: na zajętej maszynie zegar liczy też czekanie
 * na procesor, więc poprawny kod przekraczał limit, gdy obok szły inne zadania.
 */
export function cpuMs(run: () => void): number {
  const before = process.cpuUsage();
  run();
  const used = process.cpuUsage(before);
  return (used.user + used.system) / 1000;
}

/** Czas procesora zużyty dotąd przez ten proces, w milisekundach: różnica dwóch odczytów to koszt tego, co między nimi. */
export function cpuNow(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
