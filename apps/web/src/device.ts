const KEY = "skryba.device";

function guess(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return "Przeglądarka";
}

/** Nazwa urządzenia widoczna w historii zmian przy każdej wersji. */
export function deviceName(): string {
  try {
    return localStorage.getItem(KEY) || guess();
  } catch {
    return guess();
  }
}

export function setDeviceName(name: string): void {
  const trimmed = name.trim().slice(0, 40);
  if (trimmed) localStorage.setItem(KEY, trimmed);
  else localStorage.removeItem(KEY);
}
