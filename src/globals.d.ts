/**
 * The shared engine's `envelope.ts` names the global WebCrypto in a function this SDK never calls
 * (the native side seals and opens nothing in JavaScript). React Native's lib has no DOM, so say
 * just enough for it to compile.
 */
declare const crypto: {
  subtle: {
    importKey(...args: unknown[]): Promise<unknown>;
    decrypt(...args: unknown[]): Promise<ArrayBuffer>;
  };
};
