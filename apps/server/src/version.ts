import pkg from "../package.json" with { type: "json" };

/** Numer wydania serwera: ten sam co w `package.json`, wbudowany przy budowaniu. */
export const VERSION: string = pkg.version;
