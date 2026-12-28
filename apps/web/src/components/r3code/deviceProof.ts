import { translatableMessage } from "@t3tools/client-runtime/errors";
import { DpopProof } from "@t3tools/client-runtime/relay";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { msg } from "gt-react";
import type { NativeClient } from "./runtime";

type Proof = NonNullable<NativeClient["proof"]>;

// CryptoKit supplies a raw P-256 point (x || y) or signature (r || s).
function decodePair(value: string) {
  const bytes = Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
  if (bytes.length !== 64) throw new Error("Invalid P-256 response");
  return bytes;
}

function proofError(cause: unknown) {
  return new DpopProof.DpopProofError({
    ...translatableMessage(msg("Could not sign DPoP proof.")),
    cause,
  });
}

export function deviceProof(proof: Proof, operation: "existing" | "create") {
  return Effect.tryPromise({
    try: async (): Promise<DpopProof.DpopProofKey | null> => {
      const result = await proof(operation);
      if (operation === "existing" && result === "") return null;
      const point = decodePair(result);
      return {
        publicJwk: {
          kty: "EC",
          crv: "P-256",
          x: Base64Url.encode(point.subarray(0, 32)),
          y: Base64Url.encode(point.subarray(32)),
        },
        sign: (input) =>
          Effect.tryPromise({
            try: async () => decodePair(await proof(`sign:${new TextDecoder().decode(input)}`)),
            catch: proofError,
          }),
      };
    },
    catch: proofError,
  });
}
