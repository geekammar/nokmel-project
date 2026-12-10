import "server-only";

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { invitationRecipientProofs } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError, equalToken, hashToken } from "../identity";

const MAX_FAILED_ATTEMPTS = 5;
type Recipient = { id: string; email: string };

function proofHash(invitation: Recipient, code: string): string {
  return hashToken(JSON.stringify(["invitation.verify_recipient", invitation.id, invitation.email, code]));
}

// A separate 128-bit secret is suitable for hashed storage and manual copy/paste.
export async function createRecipientProof(tx: Transaction, invitation: Recipient): Promise<string> {
  const code = randomBytes(16).toString("hex");
  await tx.insert(invitationRecipientProofs).values({
    invitationId: invitation.id,
    codeHash: proofHash(invitation, code),
  });
  return code;
}

// The caller holds the invitation lock for the lifetime of the transaction.
export async function checkRecipientProof(tx: Transaction, invitation: Recipient, submitted: unknown) {
  const [proof] = await tx.select().from(invitationRecipientProofs)
    .where(eq(invitationRecipientProofs.invitationId, invitation.id));
  if (!proof || proof.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    throw new AppError("invitation_proof_unavailable", 410);
  }
  const code = typeof submitted === "string" ? submitted.trim().toLowerCase() : "";
  return {
    valid: /^[a-f0-9]{32}$/.test(code) && equalToken(proof.codeHash, proofHash(invitation, code)),
    recordFailure: async () => {
      await tx.update(invitationRecipientProofs).set({ failedAttempts: proof.failedAttempts + 1 })
        .where(eq(invitationRecipientProofs.invitationId, invitation.id));
    },
  };
}
