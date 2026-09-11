/**
 * Signature digests.
 *
 * Tool-call signatures embed the full serialized arguments, which can be
 * megabytes for a `write` call. The detector only needs equality, so history
 * keeps a fixed-size digest instead of the raw string.
 */

import { createHash } from "node:crypto";

/** Digests shorter than this are kept verbatim: hashing would cost more than storing. */
const VERBATIM_LIMIT = 256;

const DIGEST_PREFIX = "sha256:";

/**
 * Collapse a signature to a fixed-size, collision-resistant digest.
 *
 * Short signatures are returned unchanged so the common case allocates nothing
 * and stays exactly comparable.
 */
export function digestSignature(signature: string): string {
	if (signature.length <= VERBATIM_LIMIT) return signature;
	const hash = createHash("sha256").update(signature).digest("hex");
	return `${DIGEST_PREFIX}${hash}`;
}
