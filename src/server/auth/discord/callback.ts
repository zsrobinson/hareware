import { authNotConfiguredResponse, getAuthConfig } from "~/lib/auth-config";
import { completeDiscordSignIn, createDiscordOAuth } from "~/lib/auth";

export const GET = async (request: Request): Promise<Response> => {
  const config = getAuthConfig();
  return config
    ? completeDiscordSignIn(request, config, createDiscordOAuth(fetch))
    : authNotConfiguredResponse();
};
