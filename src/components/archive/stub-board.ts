/*
  The board's pages joined to the Worker's own routes and a stand-in Google
  (~/test/fake-google), for tests of what a save leaves in the Sheet, whoever
  else is saving. A test that uses it mocks what the Worker is given:

    vi.mock("~/lib/log", () => ({ record: async () => {} }));
    vi.mock("~/lib/admin", async () => ({
      adminAccess: (await import("./stub-board")).adminAccess,
    }));
*/

import type { Edit } from "~/lib/credits/edits";
import type { Rows } from "~/lib/services/google/sheets";
import { fakeGoogle, madeKey } from "~/test/fake-google";
import { env } from "~/test/workers";
import { stubArchive, type StubPost } from "./stub-archive";

/** whether the board's session still stands */
export const session = { ended: false };

export const adminAccess = () =>
  Promise.resolve(
    session.ended
      ? { allowed: false, denial: "signed-out", who: null }
      : {
          allowed: true,
          who: {
            session: { discordUserId: "42" },
            profile: { displayName: "Riley Real" },
          },
        },
  );

export async function stubBoard({
  posts = [],
  tabs,
}: {
  posts?: StubPost[];
  tabs: Record<string, Rows>;
}) {
  session.ended = false;
  env.GOOGLE_SERVICE_ACCOUNT_KEY ??= await madeKey();
  env.GOOGLE_SHEET_ID = "invented";
  const { POST } = await import("~/server/api/sheet");
  const { GET } = await import("~/server/api/archive.json");

  const google = fakeGoogle({
    Overrides: [],
    Labels: [],
    Ignored: [],
    Views: [],
    ...tabs,
  });
  const post = (body: string) =>
    POST(
      new Request("https://hareware.test/api/sheet", { method: "POST", body }),
    );
  const sent: Edit[] = [];
  /** runs once the Worker has answered the page: a hold, or an answer or an
      error the page gets in its place */
  const net: { save?: () => unknown; read?: () => unknown } = {};
  const through = async (answer: Response, hook?: () => unknown) => {
    const instead = await hook?.();
    if (instead instanceof Error) throw instead;
    return instead instanceof Response ? instead : answer;
  };

  stubArchive({
    posts,
    worker: async (url, init) => {
      if (url.includes("googleapis.com")) return google.answer(url, init);
      if (url !== "/api/sheet")
        return through(
          await GET(new Request("https://hareware.test/api/archive.json")),
          net.read,
        );
      sent.push(JSON.parse(init!.body as string) as Edit);
      const { body, signal } = init!;
      return Promise.race([
        through(await post(body as string), net.save),
        new Promise<never>((_, giveUp) => {
          signal?.addEventListener("abort", () =>
            giveUp(signal.reason as Error),
          );
        }),
      ]);
    },
  });
  return {
    google,
    sent,
    net,
    /** a tab's rows, less its headings */
    rows: (title: string) => google.shown(title).slice(1),
    /** someone else's save, from another laptop */
    elsewhere: (edit: Edit) => post(JSON.stringify(edit)),
  };
}
