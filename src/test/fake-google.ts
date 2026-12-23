/*
  A stand-in for Google Sheets, for tests that drive the real client
  (~/lib/services/google/sheets), so that what a save does to a tab is seen
  where it lands. It copies what Google's pages say of the calls HareWare
  makes (developers.google.com/workspace/sheets/api/guides/values):

    - a read leaves out empty trailing rows and columns;
    - an empty string clears a cell, and a cell left out is skipped;
    - data written to one cell "can extend any number of rows or columns",
      while data for a whole tab must fit in it, and a tab starts with 1,000
      rows. That the first adds rows is taken from that sentence: it was not
      tried on Google.

  Each call lands whole, in the order it arrives. `before` and `after` run on
  either side of that, and may hold a call, or answer in Google's place: from
  `after`, that is a write that landed and whose answer was lost.
*/

import type { Rows } from "~/lib/services/google/sheets";

type Op = "get" | "put" | "add" | "tabs";
type Hook = (op: Op, nth: number) => unknown;

export function fakeGoogle(tabs: Record<string, Rows>, tabRows = 1000) {
  const sizes = new Map<string, number>();
  const log: string[] = [];
  const hooks: { before?: Hook; after?: Hook } = {};

  const shown = (title: string): Rows => {
    const trimmed = tabs[title]!.map((row) =>
      row.slice(0, row.findLastIndex((cell) => cell !== "") + 1),
    );
    return trimmed.slice(0, trimmed.findLastIndex((row) => row.length > 0) + 1);
  };
  const refuse = (message: string) =>
    Response.json({ error: { code: 400, message } }, { status: 400 });

  /** what a call does, and what it is called in `log` */
  function read(url: URL, init?: RequestInit): [Op, string, () => Response] {
    const path = decodeURIComponent(url.pathname);
    const body = init?.body
      ? (JSON.parse(init.body as string) as Record<string, never>)
      : undefined;
    const titleOf = (range: string) =>
      /^'(.+?)'(!A1)?$/.exec(range)![1]!.replaceAll("''", "'");

    if (path.endsWith("/values:batchGet")) {
      const titles = url.searchParams.getAll("ranges").map(titleOf);
      return [
        "get",
        titles.join("+"),
        () =>
          titles.every((title) => title in tabs)
            ? Response.json({
                valueRanges: titles.map((title) => {
                  const values = shown(title);
                  return {
                    range: `'${title}'!A1:Z${tabRows}`,
                    ...(values.length > 0 ? { values } : {}),
                  };
                }),
              })
            : refuse("Unable to parse range"),
      ];
    }
    if (path.endsWith(":batchUpdate")) {
      const { requests } = body as unknown as {
        requests: { addSheet: { properties: { title: string } } }[];
      };
      const { title } = requests[0]!.addSheet.properties;
      return [
        "add",
        title,
        () => {
          tabs[title] = [];
          return Response.json({});
        },
      ];
    }
    if (init?.method === "PUT") {
      const range = path.slice(path.indexOf("/values/") + "/values/".length);
      const title = titleOf(range);
      const { values } = body as unknown as { values: Rows };
      return [
        "put",
        title,
        () => {
          const size = sizes.get(title) ?? tabRows;
          if (values.length > size && !range.endsWith("!A1"))
            return refuse(`tried writing to row [${size + 1}]`);
          sizes.set(title, Math.max(size, values.length));
          const tab = tabs[title]!;
          values.forEach((row, i) => {
            const at = (tab[i] ??= []);
            row.forEach((cell, j) => (at[j] = cell));
          });
          return Response.json({ updatedRows: values.length });
        },
      ];
    }
    return [
      "tabs",
      "",
      () =>
        Response.json({
          sheets: Object.keys(tabs).map((title) => ({ properties: { title } })),
        }),
    ];
  }

  const seen: Record<string, number> = {};
  /** answers what the client sends to googleapis.com */
  async function answer(input: string, init?: RequestInit): Promise<Response> {
    const url = new URL(input);
    if (url.hostname === "oauth2.googleapis.com") {
      log.push("token");
      return Response.json({ access_token: "ya29.invented", expires_in: 3599 });
    }
    const [op, title, land] = read(url, init);
    const nth = (seen[op] = (seen[op] ?? 0) + 1);
    const instead = await hooks.before?.(op, nth);
    if (instead instanceof Response) return instead;
    log.push(`${op} ${title}`.trim());
    const done = land();
    const lost = await hooks.after?.(op, nth);
    return lost instanceof Response ? lost : done;
  }

  return { answer, shown, log, hooks };
}

/** a service account key made for the test: Google never sees it */
export async function madeKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return JSON.stringify({
    client_email: "probe@invented.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`,
  });
}

/** something held until it is let go */
export function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}
