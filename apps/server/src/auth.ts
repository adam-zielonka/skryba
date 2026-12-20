import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Config } from "./config.ts";

export type Verifier = (headers: Headers) => Promise<string | null>;

/**
 * Zwraca funkcję, która z nagłówków żądania odczytuje zalogowanego użytkownika.
 * W produkcji sprawdza podpisany token Cloudflare Access; samo istnienie
 * nagłówka nie wystarcza, bo origin mógłby zostać wywołany z pominięciem tunelu.
 */
export function createVerifier(auth: Config["auth"]): Verifier {
  if (auth.mode === "off") return async () => "lokalnie";
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", auth.issuer));
  return async (headers) => {
    const token = headers.get("cf-access-jwt-assertion") ?? cookie(headers.get("cookie"), "CF_Authorization");
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: auth.issuer, audience: auth.audience });
      const email = typeof payload.email === "string" ? payload.email : null;
      if (!email) return null;
      if (auth.ownerEmail && email.toLowerCase() !== auth.ownerEmail.toLowerCase()) return null;
      return email;
    } catch {
      return null;
    }
  };
}

function cookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}
