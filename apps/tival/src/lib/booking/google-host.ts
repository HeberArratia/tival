import {
  getDriveConnectionForWorkspace,
  getWorkspaceBySlug,
  persistDriveTokens,
} from "@/lib/integrations/connections";
import { resolveDriveAccessToken } from "@/lib/integrations/google-drive/client";
import { defaultWorkspaceSlug } from "@/lib/workspace/registry";

export type GoogleHostContext = {
  workspaceId: string;
  workspaceSlug: string;
  connectionId: string;
  accessToken: string;
  accountEmail: string | null;
};

export async function resolveGoogleHostForBooking(input?: {
  workspaceSlug?: string;
}): Promise<
  | { ok: true; host: GoogleHostContext }
  | { ok: false; error: string }
> {
  const slug = input?.workspaceSlug?.trim() || defaultWorkspaceSlug();
  const ws = await getWorkspaceBySlug(slug);
  if (!ws) {
    return { ok: false, error: `Workspace no encontrado: ${slug}` };
  }

  const drive = await getDriveConnectionForWorkspace(ws.id);
  if (!drive?.tokens?.refreshToken) {
    return {
      ok: false,
      error:
        "Google Calendar no conectado en este workspace. Conectá en /integraciones (Drive+Calendar).",
    };
  }

  const resolved = await resolveDriveAccessToken(drive.tokens);
  if (
    resolved.tokens.accessToken !== drive.tokens.accessToken ||
    resolved.tokens.expiresAt !== drive.tokens.expiresAt
  ) {
    await persistDriveTokens({
      connectionId: drive.connectionId,
      tokens: resolved.tokens,
    });
  }

  return {
    ok: true,
    host: {
      workspaceId: ws.id,
      workspaceSlug: slug,
      connectionId: drive.connectionId,
      accessToken: resolved.accessToken,
      accountEmail: resolved.tokens.accountEmail ?? null,
    },
  };
}
