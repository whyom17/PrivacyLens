/// <reference types="vite/client" />
/// <reference types="chrome" />

/** Firefox native promise API. Absent in Chrome. */
declare const browser: typeof chrome | undefined;
