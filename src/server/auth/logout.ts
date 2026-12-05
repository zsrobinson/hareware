import { completeDiscordSignOut } from "~/lib/auth";

export const POST = (request: Request): Promise<Response> =>
  completeDiscordSignOut(request);
