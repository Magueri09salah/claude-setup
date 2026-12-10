import crypto from "node:crypto";

/**
 * The Sign in with Apple key, as written in .env (APPLE_PRIVATE_KEY).
 *
 * Apple hands it out once as a .p8 file — a PEM block. The key lives in .env
 * like every other secret, so it is pasted as text: the BEGIN/END lines are
 * optional, and so are spaces and line breaks (a key pasted on one line or
 * split over several reads the same).
 *
 * Throws when the text is not a P-256 private key. env.ts calls this at boot,
 * so a bad paste stops the server with a message instead of failing silently
 * at the one moment the key is used: an account deletion.
 */
export function parseApplePrivateKey(text: string): crypto.KeyObject {
  const body = text
    .replace(/-----(BEGIN|END)[^-]*-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) {
    throw new Error("not base64");
  }
  const key = crypto.createPrivateKey({
    key: Buffer.from(body, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (
    key.asymmetricKeyType !== "ec" ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new Error("not a P-256 key");
  }
  return key;
}
