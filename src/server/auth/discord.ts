import { authNotConfiguredResponse, getAuthConfig } from "~/lib/auth-config";
import { beginDiscordSignIn } from "~/lib/auth";

export const GET = async (request: Request): Promise<Response> => {
  const config = getAuthConfig();
  return config
    ? beginDiscordSignIn(request, config)
    : authNotConfiguredResponse();
};
