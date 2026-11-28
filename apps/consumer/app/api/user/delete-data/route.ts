/**
 * DELETE /api/user/delete-data. Reauthenticate before the shared transactional erase.
 * Defaults to wiping data and keeping the login. deleteAccount also removes the login.
 */
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { checkAuthRateLimits, getClientIp, reauthRateLimits } from "@/lib/auth-rate-limit";
import { effectiveAuth as auth } from "@/lib/effective-auth";
import { settingsRefusal } from "@/lib/settings-guard";
import { deletionProofError } from "@/lib/deletion-confirmation";
import { databaseErrorCode, eraseUserData, getOne } from "@crucible/core";

export async function DELETE(req: Request) {
  const session = await auth();
  { const refused = settingsRefusal(session, "private", "write"); if (refused) return refused; }
  const userId = session?.user?.id;

  if (!userId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  if (body?.expectedUserId !== undefined && body.expectedUserId !== userId) {
    return NextResponse.json({ error: "The signed-in account changed. Reload Settings before deleting anything." }, { status: 409 });
  }
  if (body?.confirm !== true) {
    return NextResponse.json(
      { error: "Set confirm: true to acknowledge this permanently deletes your data." },
      { status: 400 }
    );
  }

  // Password re-check is rate limited (F7): it was a free password oracle
  // for anyone holding a session.
  const reauthLimit = await checkAuthRateLimits(reauthRateLimits(getClientIp(req), userId));
  if (!reauthLimit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait a few minutes and try again." },
      { status: 429 }
    );
  }

  const account = await getOne<{ password_hash: string | null }>(
    "SELECT password_hash FROM users WHERE id = $1",
    [userId]
  );
  if (!account) {
    return NextResponse.json({ error: "Sign in again before deleting data." }, { status: 401 });
  }
  // Password accounts prove the password; no-password accounts type "DELETE".
  const proofError = await deletionProofError(account.password_hash, body, (password, hash) => bcrypt.compare(password, hash));
  if (proofError) {
    return NextResponse.json(proofError, { status: 400 });
  }

  try {
    const deleteAccount = body?.deleteAccount === true;
    await eraseUserData(userId, deleteAccount ? "account" : "data");
    return NextResponse.json({ success: true, accountDeleted: deleteAccount });
  } catch (error) {
    console.error("Account data erasure transaction failed", databaseErrorCode(error));
    return NextResponse.json({ error: "Deletion did not finish. Please try again." }, { status: 500 });
  }
}
